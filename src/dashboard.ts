import { ensureDirectory, save, Shift } from "./runtime.js";
import { randomUUID } from "node:crypto";
import { marked } from "marked";
import DOMPurify from "isomorphic-dompurify";
import { discoverCodexModels } from "./codex-metadata.js";
import { providerTask } from "./providers.js";
import { addWorkspace, listWorkspaces, removeWorkspace, saveWorkspace } from "./workspaces.js";
import { detectProviders, loadSettings, saveSettings, type RoleProfiles } from "./settings.js";
import { launchWorkspace, resumeWorkspaceRun, stopWorkspaceRun } from "./launcher.js";
import { createServer } from "node:http";
import { readFile, readdir, realpath, rm, stat } from "node:fs/promises";
import { join, resolve, relative } from "node:path";

import { stateDirectory } from "./workspaces.js";
import { authorizedDirectory } from "./security-paths.js";

const root = resolve(process.env.NIGHT_SHIFT_RUNS ?? join(stateDirectory(), "runs"));
const web = resolve("web");
const port = Number(process.env.PORT ?? 4173);
const resuming = new Set<string>();
const agendaPending = new Set<string>();

type JsonRecord = Record<string, unknown>;

async function readJson<T = JsonRecord>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
}

async function readJsonl<T = JsonRecord>(path: string, limit: number): Promise<T[]> {
  const raw = await readFile(path, "utf8").catch(() => "");
  if (!raw.trim()) return [];
  return raw
    .trim()
    .split("\n")
    .filter(Boolean)
    .flatMap(line => {
      try {
        return [JSON.parse(line) as T];
      } catch {
        return [];
      }
    })
    .slice(-limit);
}

async function exists(path: string): Promise<boolean> {
  return !!(await stat(path).catch(() => null));
}

async function markdownArtifacts(dir: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (base: string, depth: number) => {
    if (depth > 3 || files.length >= 100) return;
    for (const entry of await readdir(base, { withFileTypes: true }).catch(() => [])) {
      if (["worktree", "node_modules", ".git"].includes(entry.name)) continue;
      const path = join(base, entry.name);
      if (entry.isDirectory()) await visit(path, depth + 1);
      else if (entry.isFile() && /\.md$/i.test(entry.name)) files.push(relative(dir, path));
    }
  };
  await visit(dir, 0);
  return files.sort();
}

function safeId(value: string): boolean {
  return /^[\w.-]+$/.test(value) && !value.includes("..");
}

async function loadRun(id: string) {
  if (!safeId(id)) return null;
  const dir = join(root, id);
  if (!(await stat(dir).catch(() => null))?.isDirectory()) return null;

  const [saved, state, board, events, journal, hasReport, hasIncomplete] = await Promise.all([
    readJson<{ config?: JsonRecord; deadline?: number }>(join(dir, "run.json")),
    readJson<{
      phase?: string;
      workspace?: string;
      provider?: string;
      limit?: number;
      ceiling?: number;
      tasks?: Array<{ id: string; role: string; state: string; commit?: string }>;
      updatedAt?: string;
    }>(join(dir, "state.json")),
    readJson<Array<JsonRecord & { id: string; kind?: string; title?: string; goal?: string; why?: string; state?: string; mayEdit?: boolean; attempt?: number }>>(
      join(dir, "tasks.json")
    ),
    readJsonl<JsonRecord & { t?: number; seq?: number; type?: string; task?: string; worker?: string; data?: JsonRecord }>(
      join(dir, "events.jsonl"),
      250
    ),
    readJsonl<JsonRecord & { at?: string; event?: string; detail?: unknown }>(
      join(dir, "shift.jsonl"),
      200
    ),
    exists(join(dir, "morning.md")),
    exists(join(dir, "incomplete.md"))
  ]);

  if (!saved?.config && !state) return null;

  const stateTaskMap = new Map((state?.tasks ?? []).map(t => [t.id, t]));
  const boardTaskMap = new Map((board ?? []).map(t => [t.id, t]));
  const taskIds = new Set<string>([...stateTaskMap.keys(), ...boardTaskMap.keys()]);

  const tasks = await Promise.all(
    [...taskIds].map(async taskId => {
      const b = boardTaskMap.get(taskId);
      const s = stateTaskMap.get(taskId);
      const logPath = join(dir, "agents", taskId, "agent.log");
      const hasLog = await exists(logPath);
      const logStat = hasLog ? await stat(logPath).catch(() => null) : null;
      return {
        id: taskId,
        role: String(b?.kind ?? s?.role ?? "worker"),
        title: String(b?.title ?? taskId),
        goal: String(b?.goal ?? ""),
        why: String(b?.why ?? ""),
        state: String(s?.state ?? b?.state ?? "pending"),
        commit: s?.commit ?? undefined,
        mayEdit: Boolean(b?.mayEdit),
        attempt: Number(b?.attempt ?? 1),
        hasLog,
        logUpdatedAt: logStat?.mtime.toISOString() ?? null
      };
    })
  );

  const lastPlan = [...events].reverse().find(e => e.type === "planner.plan");
  const lastSwarm = [...events].reverse().find(e => e.type === "swarm.limit");
  const lastEventAt = events.at(-1)?.t ? new Date(Number(events.at(-1)?.t)).toISOString() : null;
  const lastJournalAt = journal.at(-1)?.at ? String(journal.at(-1)?.at) : null;
  const updated = state?.updatedAt ?? lastEventAt ?? lastJournalAt ?? null;
  const phase = state?.phase ?? (hasReport ? "finished" : hasIncomplete ? "interrupted" : "running");
  const heartbeat = await readJson<{ at: number }>(join(dir, "heartbeat.json"));
  const stale = heartbeat && Date.now() - heartbeat.at > 15000;
  const manualStop = await readJson<{ at: number }>(join(dir, "manual-stop.json"));
  const processInfo = await readJson<{ pid: number; at?: number }>(join(dir, "process.json"));
  const processArgs = processInfo?.pid ?
    (await readFile(`/proc/${processInfo.pid}/cmdline`, "utf8").catch(() => "")).split("\0") : [];
  const supervisorAlive = processArgs.includes("_run") && processArgs.includes(await realpath(dir));
  const supervisorStarting = Boolean(processInfo?.at && Date.now() - processInfo.at < 10_000 && processArgs[0]);
  const status = phase === "planning_failed" ? "failed" : hasReport || phase === "finished" ? "complete" :
    manualStop ? supervisorAlive ? "stopping" : "stopped" :
    resuming.has(id) || supervisorStarting && !supervisorAlive ? "resuming" :
    hasIncomplete || phase === "interrupted" || phase === "degraded" || stale || !supervisorAlive ? "interrupted" : "running";

  const workspaceRecord = saved?.config?.workspace as JsonRecord | undefined;
  return {
    id,
    directory: await realpath(dir),
    workspaceId: workspaceRecord?.id ?? null,
    mode: String(saved?.config?.mode ?? "auto"),
    workspace: String(state?.workspace ?? workspaceRecord?.name ?? ""),
    provider: String(state?.provider ?? saved?.config?.provider ?? ""),
    agenda: String(workspaceRecord?.agenda ?? saved?.config?.agenda ?? saved?.config?.question ?? ""),
    deadline: saved?.deadline ?? null,
    phase,
    status,
    limit: state?.limit ?? (typeof lastSwarm?.data?.limit === "number" ? lastSwarm.data.limit : null),
    ceiling: state?.ceiling ?? (typeof lastSwarm?.data?.ceiling === "number" ? lastSwarm.data.ceiling : null),
    planNotes: typeof lastPlan?.data?.notes === "string" ? lastPlan.data.notes : null,
    tasks,
    events,
    journal,
    hasReport,
    hasIncomplete,
    markdownFiles: await markdownArtifacts(dir),
    updated
  };
}

async function listRuns() {
  const names = await readdir(root).catch(() => []);
  const result = await Promise.all(names.map(loadRun));
  return result
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .sort((a, b) => String(b.updated ?? "").localeCompare(String(a.updated ?? "")));
}

async function loadAgentWindow(runId: string, agentId: string, requested?: string | null) {
  if (!safeId(runId) || !safeId(agentId)) return null;
  const dir = join(root, runId);
  if (!(await stat(dir).catch(() => null))?.isDirectory()) return null;

  const [events, journal, board, state] = await Promise.all([
    readJsonl<JsonRecord & { t?: number; seq?: number; type?: string; task?: string; worker?: string; data?: JsonRecord }>(
      join(dir, "events.jsonl"),
      500
    ),
    readJsonl<JsonRecord & { at?: string; event?: string; detail?: unknown }>(
      join(dir, "shift.jsonl"),
      300
    ),
    readJson<Array<JsonRecord & { id: string; kind?: string; title?: string; goal?: string; why?: string; state?: string }>>(
      join(dir, "tasks.json")
    ),
    readJson<{ tasks?: Array<{ id: string; role: string; state: string; commit?: string }>; phase?: string }>(
      join(dir, "state.json")
    )
  ]);

  const invocations = [...journal].reverse().filter(entry => {
    if (entry.event !== "provider-started") return false;
    const detail = entry.detail as JsonRecord | undefined;
    const id = String(detail?.id ?? "");
    return agentId === "orchestrator" ? /:lead(?:-retry)?$/.test(id) : id === `task-${agentId}` || id === `review-${agentId}`;
  }).map(entry => entry.detail as JsonRecord);
  const invocation = invocations.find(item => item.id === requested) ??
    invocations.find(item => String(item.id).startsWith("task-")) ?? invocations[0];
  const invocationDir = invocation ? join(dir, "workers", String(invocation.id).replace(/[^a-zA-Z0-9_-]/g, "_")) : null;
  const prompt = invocationDir ? await readFile(join(invocationDir, "prompt.txt"), "utf8").catch(() => null) : null;
  const runner = invocation?.provider ?? null;
  const transcript = invocationDir ? await readFile(join(invocationDir, "stdout.log"), "utf8").catch(() => null) : null;
  const finished = [...journal].reverse().find(entry =>
    entry.event === "provider-finished" && (entry.detail as JsonRecord | undefined)?.id === invocation?.id)?.detail as JsonRecord | undefined;
  const observedModel = finished?.observedModel ?? (runner === "codex" ? transcript?.match(/^model: ([^\r\n]+)$/m)?.[1] :
    null);

  if (agentId === "orchestrator") {
    const orchEvents = events.filter(
      e =>
        !e.task &&
        !e.worker ||
        ["planner.plan", "planner.skipped", "swarm.limit", "run.started", "run.finished", "provider.error", "integrate.result"].includes(String(e.type ?? ""))
    );
    const orchJournal = journal.filter(j => {
      const d = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? "");
      return /tick:|init:|review-|literature-search|source-status|integrate-|planner/i.test(d);
    });
    const lastPlan = [...events].reverse().find(e => e.type === "planner.plan");
    return {
      id: "orchestrator", runner, prompt, invocation, observedModel, invocations,
      role: "orchestrator",
      title: "Orchestrator (Lead)",
      state: state?.phase ?? "running",
      goal: typeof lastPlan?.data?.notes === "string" ? lastPlan.data.notes : "Coordinating planning ticks, swarm capacity, and integration.",
      log: transcript ?? orchEvents
        .slice(-100)
        .map(e => `[${e.t ? new Date(Number(e.t)).toLocaleTimeString() : "--:--:--"}] ${e.type}: ${JSON.stringify(e.data ?? {})}`)
        .join("\n"),
      logSource: "events.jsonl",
      events: orchEvents.slice(-120),
      journal: orchJournal.slice(-80)
    };
  }

  const logPath = join(dir, "agents", agentId, "agent.log");
  const logText = await readFile(logPath, "utf8").catch(() => null);
  const taskBoard = (board ?? []).find(t => t.id === agentId);
  const taskState = (state?.tasks ?? []).find(t => t.id === agentId);
  const agentEvents = events.filter(e => e.task === agentId || e.worker === agentId);
  const agentJournal = journal.filter(j => {
    const d = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? "");
    return d.includes(agentId);
  });

  return {
    id: agentId, runner, prompt, invocation, observedModel, invocations,
    role: String(taskBoard?.kind ?? taskState?.role ?? "worker"),
    title: String(taskBoard?.title ?? agentId),
    state: String(taskState?.state === "pending" && agentEvents.some(event => event.type === "worker.started") ? "running" : taskState?.state ?? taskBoard?.state ?? "pending"),
    goal: String(taskBoard?.goal ?? ""),
    commit: taskState?.commit ?? null,
    log: requested && transcript ? transcript : logText,
    logSource: logText !== null ? `agents/${agentId}/agent.log` : null,
    events: agentEvents.slice(-120),
    journal: agentJournal.slice(-80)
  };
}

async function fingerprint(): Promise<string> {
  const names = await readdir(root).catch(() => []);
  const parts: string[] = [];
  for (const name of names.sort()) {
    if (!safeId(name)) continue;
    const dir = join(root, name);
    for (const rel of ["state.json", "tasks.json", "events.jsonl", "shift.jsonl", "morning.md", "incomplete.md"]) {
      const s = await stat(join(dir, rel)).catch(() => null);
      if (s) parts.push(`${name}/${rel}:${s.mtimeMs}:${s.size}`);
    }
    const agentsDir = join(dir, "agents");
    const agents = await readdir(agentsDir).catch(() => []);
    for (const a of agents.sort()) {
      const s = await stat(join(agentsDir, a, "agent.log")).catch(() => null);
      if (s) parts.push(`${name}/agents/${a}:${s.mtimeMs}:${s.size}`);
    }
  }
  return parts.join("|");
}

function sendJson(res: import("node:http").ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(payload));
}

const launching = new Set<string>();
const recentLaunches = new Map<string, { id: string; at: number }>();

createServer(async (req, res) => {
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;

  try {
    const host = req.headers.host;
    if (!host || !["127.0.0.1", "localhost"].includes(new URL(`http://${host}`).hostname)) {
      sendJson(res, 403, { error: "Local dashboard host required" });
      return;
    }
    if (path === "/api/workspaces" && req.method === "GET") {
      sendJson(res, 200, { workspaces: await listWorkspaces(), settings: await loadSettings(), providers: await detectProviders() });
      return;
    }
    const agendaHistory = path.match(/^\/api\/workspaces\/([a-f0-9]{64})\/agenda$/);
    if (agendaHistory && req.method === "GET") {
      sendJson(res, 200, await readJson(join(stateDirectory(), "workspaces", agendaHistory[1] + ".agenda.json")) ??
        { messages: [], choices: [], agenda: null });
      return;
    }
    if (path === "/api/codex-models" && req.method === "GET") {
      sendJson(res, 200, await discoverCodexModels());
      return;
    }
    if (path === "/api/directories" && req.method === "GET") {
      const { dir, parent } = await authorizedDirectory(url.searchParams.get("path"));
      const entries = await readdir(dir, { withFileTypes: true });
      const safe = (await Promise.all(entries.filter(entry => entry.isDirectory() && !entry.name.startsWith("."))
        .map(async entry => authorizedDirectory(join(dir, entry.name)).then(result => result.dir, () => null)))).filter(Boolean);
      sendJson(res, 200, { dir, parent, entries: safe.sort() });
      return;
    }
    if (["/api/agenda", "/api/workspaces", "/api/workspaces/remove", "/api/start", "/api/stop", "/api/resume", "/api/settings", "/api/agent-route"].includes(path) && req.method === "POST") {
      if (!["127.0.0.1", "localhost"].includes(new URL(`http://${req.headers.host}`).hostname) ||
          req.headers.origin !== `http://${req.headers.host}` || req.headers["content-type"] !== "application/json") {
        sendJson(res, 403, { error: "Use the local dashboard to change settings" });
        return;
      }
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 65_536) throw new Error("Request too large");
      }
      const body = JSON.parse(raw);
      if (path === "/api/workspaces/remove") {
        await removeWorkspace(body.id);
        sendJson(res, 200, { ok: true });
        return;
      }
      if (path === "/api/stop") {
        if (typeof body.id !== "string" || !/^[a-f0-9-]{36}$/.test(body.id)) throw new Error("Invalid run ID");
        await stopWorkspaceRun(join(root, body.id));
        await save(join(root, body.id, "manual-stop.json"), { at: Date.now() });
        sendJson(res, 200, { ok: true });
        return;
      }
      if (path === "/api/resume") {
        if (typeof body.id !== "string" || !/^[a-f0-9-]{36}$/.test(body.id)) throw new Error("Invalid run ID");
        const dir = join(root, body.id);
        const run = await loadRun(body.id);
        if (!run || !["interrupted", "stopped"].includes(run.status)) throw new Error("Run cannot be resumed");
        if (resuming.has(body.id)) throw new Error("Resume already in progress");
        resuming.add(body.id);
        try {
          await resumeWorkspaceRun(dir);
          await rm(join(dir, "manual-stop.json"), { force: true });
          sendJson(res, 200, { ok: true });
        } finally { resuming.delete(body.id); }
        return;
      }
      if (path === "/api/workspaces" && typeof body.path === "string") {
        await authorizedDirectory(body.path);
        sendJson(res, 201, await addWorkspace(body.path));
        return;
      }
      const settings = await loadSettings() ?? { provider: "codex" as const, hours: 1, concurrency: 2 };
      const profiles: RoleProfiles = {};
      for (const role of ["planner", "worker", "reviewer"] as const) {
        const route = body.profiles?.[role];
        if (!route) continue;
        if (!["codex", "claude", "ollama"].includes(route.provider) ||
            (route.effort && (route.provider !== "codex" || !/^[a-zA-Z0-9_-]{1,40}$/.test(route.effort))) ||
            (route.permission && (route.provider !== "codex" || !["full", "restricted"].includes(route.permission)))) throw new Error("Invalid agent route");
        for (const value of [route.model]) {
          if (value !== undefined && (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_./:@+-]{0,127}$/.test(value))) throw new Error("Invalid profile or model name");
        }
        profiles[role] = { provider: route.provider, model: route.model, effort: route.effort, permission: route.permission };
      }
      if (path === "/api/agent-route") {
        if (!/^[a-f0-9-]{36}$/.test(body.run) || !/^[a-f0-9]{12}$/.test(body.task) || !profiles.worker) throw new Error("Select a queued task and worker route");
        const dir = join(root, body.run);
        const [board, state, events] = await Promise.all([
          readJson<Array<{ id: string; state: string }>>(join(dir, "tasks.json")),
          readJson<{ phase: string }>(join(dir, "state.json")),
          readJsonl<{ task?: string; type?: string }>(join(dir, "events.jsonl"), 500)
        ]);
        if (!["planning", "working"].includes(state?.phase ?? "") ||
            !board?.some(task => task.id === body.task && task.state === "ready") ||
            events.some(event => event.task === body.task && event.type === "worker.started")) {
          sendJson(res, 409, { error: "This task has already started or is no longer queued" });
          return;
        }
        const route = profiles.worker;
        if (route.provider === "ollama") throw new Error("Ollama cannot execute editing tasks");
        const agentDir = join(dir, "agents", body.task);
        await ensureDirectory(agentDir);
        await save(join(agentDir, "route.json"), route);
        sendJson(res, 200, { ok: true });
        return;
      }
      if (path === "/api/settings") {
        if (!Number.isFinite(body.hours) || body.hours <= 0 || body.hours > 72 ||
            !Number.isInteger(body.concurrency) || body.concurrency < 1 || body.concurrency > 8) throw new Error("Invalid duration or concurrency");
        await saveSettings({ ...settings, profiles, hours: body.hours, concurrency: body.concurrency });
        sendJson(res, 200, { ok: true });
        return;
      }
      const workspace = (await listWorkspaces()).find(item => item.id === body.id);
      if (!workspace) throw new Error("Workspace not found");
      if (path === "/api/agenda") {
        if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 20 ||
          !body.messages.every((message: { role?: string; text?: string }) => message &&
            ["user", "assistant"].includes(message.role ?? "") && typeof message.text === "string" && message.text.length <= 4000)) {
          throw new Error("Invalid agenda conversation");
        }
        if (agendaPending.has(workspace.id)) {
          sendJson(res, 409, { error: "Planner reply is already in progress" });
          return;
        }
        const historyPath = join(stateDirectory(), "workspaces", workspace.id + ".agenda.json");
        const history = await readJson<{ messages: Array<{ role: string; text: string }>; choices: string[] }>(historyPath);
        const previous = history?.messages ?? [];
        const messages = body.messages as Array<{ role: string; text: string }>;
        if (JSON.stringify(messages.slice(0, -1)) !== JSON.stringify(previous.slice(-18)) ||
            messages.at(-1)?.role !== "user") throw new Error("Planner history changed. Reload the workspace and retry.");
        agendaPending.add(workspace.id);
        await save(historyPath, { messages, choices: [], agenda: null });
        try {
        const route = profiles.planner ?? workspace.profiles?.planner ?? settings.profiles?.planner;
        if (route && route.provider !== "codex") throw new Error("Agenda chat currently requires a Codex planner");
        const dir = join(stateDirectory(), "agenda", randomUUID());
        await ensureDirectory(dir);
        const shift = new Shift(dir, "", Date.now() + 90_000);
        const reply = await providerTask(shift, "codex", workspace.repo, "agenda", [
          "Help the user prepare a Night Shift agenda. Gather scope, preferences, requirements and success criteria.",
          "Ask one clarifying question per turn. Offer distinct choices when helpful and allow free text.",
          "Return only JSON with message (string), choices (array of up to four strings), and agenda (string or null).",
          "Set agenda only when requirements are clear. Do not edit files or run project commands.",
          JSON.stringify(messages)
        ].join("\n"), "read-only", route);
        const parsed = JSON.parse(reply.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/g, ""));
        if (typeof parsed.message !== "string" || !Array.isArray(parsed.choices) ||
          !parsed.choices.every((choice: unknown) => typeof choice === "string") ||
          !(parsed.agenda === null || typeof parsed.agenda === "string")) throw new Error("Invalid planner reply. Try sending the message again.");
        await save(historyPath, { messages: [...messages, { role: "assistant", text: parsed.message }],
          choices: parsed.choices, agenda: parsed.agenda });
        sendJson(res, 200, parsed);
        } catch (error) {
          await save(historyPath, history ?? { messages: [], choices: [], agenda: null });
          throw error;
        } finally { agendaPending.delete(workspace.id); }
        return;
      }
      if (typeof body.agenda !== "string" || !body.agenda.trim() || !["auto", "dev", "research"].includes(body.mode) ||
          !Number.isFinite(body.hours) || body.hours <= 0 || body.hours > 72 ||
          !Number.isInteger(body.concurrency) || body.concurrency < 1 || body.concurrency > 8 ||
          (body.outputDirectory !== undefined && (typeof body.outputDirectory !== "string" ||
            !/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[a-zA-Z0-9._/-]+$/.test(body.outputDirectory))) ||
          (body.sonarProject !== undefined && (typeof body.sonarProject !== "string" || body.sonarProject.length > 200)) ||
          (body.debug !== undefined && typeof body.debug !== "boolean") ||
          !Array.isArray(body.allowlist) || !body.allowlist.every((argv: unknown) =>
            Array.isArray(argv) && argv.length > 0 && argv.every(arg => typeof arg === "string" && arg.length > 0))) {
        throw new Error("Invalid agenda, mode, duration, concurrency or approved commands");
      }
      if (launching.has(workspace.id)) {
        sendJson(res, 409, { error: "Launch already in progress" });
        return;
      }
      launching.add(workspace.id);
      try {
        Object.assign(workspace, { agenda: body.agenda, mode: body.mode, hours: body.hours,
          concurrency: body.concurrency, allowlist: body.allowlist, profiles,
          outputDirectory: body.outputDirectory || ".night_shift",
          sonarProject: body.sonarProject || undefined, debug: body.debug ?? false });
        if (path === "/api/workspaces") {
          await saveWorkspace(workspace);
          sendJson(res, 200, workspace);
        } else {
          const recent = recentLaunches.get(workspace.id);
          if (recent && Date.now() - recent.at < 3000) {
            sendJson(res, 200, { id: recent.id });
            return;
          }
          const run = await launchWorkspace(workspace, settings, root);
          const id = run.split("/").at(-1)!;
          recentLaunches.set(workspace.id, { id, at: Date.now() });
          sendJson(res, 201, { id });
        }
      } finally { launching.delete(workspace.id); }
      return;
    }
    if (path === "/api/runs") {
      sendJson(res, 200, await listRuns());
      return;
    }
    const artifact = path.match(/^\/api\/runs\/([a-f0-9-]{36})\/output\/(.+)$/);
    if (artifact && req.method === "GET") {
      const dir = join(root, artifact[1]);
      const requested = decodeURIComponent(artifact[2]);
      const available = [...await markdownArtifacts(dir), "report.json", "events.jsonl", "shift.jsonl", "state.json", "tasks.json"];
      if (!available.includes(requested)) { sendJson(res, 404, { error: "Output not found" }); return; }
      const content = await readFile(join(dir, requested), "utf8");
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" });
      res.end(content);
      return;
    }
    const markdown = path.match(/^\/api\/runs\/([a-f0-9-]{36})\/markdown\/(.+)$/);
    if (markdown) {
      const dir = join(root, markdown[1]);
      const requested = decodeURIComponent(markdown[2]);
      if (!(await markdownArtifacts(dir)).includes(requested)) { sendJson(res, 404, { error: "Markdown artifact not found" }); return; }
      const content = await readFile(join(dir, requested), "utf8");
      sendJson(res, 200, { html: DOMPurify.sanitize(await marked.parse(content)) });
      return;
    }

    const agentMatch = path.match(/^\/api\/runs\/([\w.-]+)\/agent\/([\w.-]+)$/);
    if (agentMatch) {
      const data = await loadAgentWindow(agentMatch[1], agentMatch[2], url.searchParams.get("invocation"));
      if (!data) {
        sendJson(res, 404, { error: "Agent window not found" });
        return;
      }
      sendJson(res, 200, data);
      return;
    }

    if (path === "/api/stream") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive"
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
      let lastFp = await fingerprint();
      const timer = setInterval(async () => {
        try {
          const nextFp = await fingerprint();
          if (nextFp !== lastFp) {
            lastFp = nextFp;
            res.write(`event: update\ndata: ${JSON.stringify({ at: Date.now() })}\n\n`);
          } else {
            res.write(`: heartbeat\n\n`);
          }
        } catch {
          // keep stream alive on transient fs errors
        }
      }, 1500);
      req.on("close", () => clearInterval(timer));
      return;
    }

    const file = path === "/" ? "index.html" : path.slice(1);
    if (!["index.html", "app.js", "style.css"].includes(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const body = await readFile(join(web, file));
    res.writeHead(200, {
      "Content-Type": file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "text/html",
      "Cache-Control": "no-store"
    });
    res.end(body);
  } catch (error) {
    if (!res.headersSent) sendJson(res, 400, { error: String(error) });
    else res.end();
  }
}).listen(port, "127.0.0.1", () => console.log(`Night Shift dashboard: http://127.0.0.1:${port}`));
