import { createServer } from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

const root = resolve(process.env.NIGHT_SHIFT_RUNS ?? "runs");
const web = resolve("web");
const port = Number(process.env.PORT ?? 4173);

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
  const status = hasReport || phase === "finished" ? "complete" : hasIncomplete || phase === "interrupted" || phase === "degraded" ? "interrupted" : "running";

  return {
    id,
    mode: String(saved?.config?.mode ?? "auto"),
    workspace: String(state?.workspace ?? saved?.config?.workspace ?? ""),
    provider: String(state?.provider ?? saved?.config?.provider ?? ""),
    agenda: String(saved?.config?.agenda ?? saved?.config?.question ?? ""),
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

async function loadAgentWindow(runId: string, agentId: string) {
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
      id: "orchestrator",
      role: "orchestrator",
      title: "Orchestrator (Lead)",
      state: state?.phase ?? "running",
      goal: typeof lastPlan?.data?.notes === "string" ? lastPlan.data.notes : "Coordinating planning ticks, swarm capacity, and integration.",
      log: orchEvents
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
    id: agentId,
    role: String(taskBoard?.kind ?? taskState?.role ?? "worker"),
    title: String(taskBoard?.title ?? agentId),
    state: String(taskState?.state ?? taskBoard?.state ?? "pending"),
    goal: String(taskBoard?.goal ?? ""),
    commit: taskState?.commit ?? null,
    log: logText,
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

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;

  try {
    if (path === "/api/runs") {
      sendJson(res, 200, await listRuns());
      return;
    }

    const agentMatch = path.match(/^\/api\/runs\/([\w.-]+)\/agent\/([\w.-]+)$/);
    if (agentMatch) {
      const data = await loadAgentWindow(agentMatch[1], agentMatch[2]);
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
  } catch {
    res.writeHead(500);
    res.end("Dashboard unavailable");
  }
}).listen(port, "127.0.0.1", () => console.log(`Night Shift dashboard: http://127.0.0.1:${port}`));
