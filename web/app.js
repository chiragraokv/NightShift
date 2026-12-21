const $ = id => document.getElementById(id);

let selectedWorkspace = null;
let selectedRunId = null;
let invocationKey = "";
let selectedInvocation = "";
let selectedWindow = "orchestrator";
let runsCache = [];
let eventSource = null;
let pollTimer = null;

function short(s, n = 96) {
  const text = typeof s === "string" ? s : JSON.stringify(s ?? "");
  return text.length > n ? `${text.slice(0, n - 1)}…` : text;
}

function renderFeed(lines) {
  $("feed").replaceChildren(...lines.map(line => {
    const row = document.createElement("div"); row.className = "feed-line";
    for (const [className, value] of [["feed-time", line.at], ["feed-agent", line.tag], ["feed-message", line.msg]]) {
      const span = document.createElement("span");
      span.className = className;
      span.textContent = String(value);
      row.append(span);
    }
    return row;
  }));
}

function time(s) {
  if (!s) return "--:--:--";
  const d = typeof s === "number" ? new Date(s) : new Date(s);
  return Number.isNaN(d.getTime())
    ? "--:--:--"
    : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function stateClass(state) {
  const s = String(state ?? "").toLowerCase();
  if (["running", "verifying", "pending", "resuming", "working"].includes(s)) return "running";
  if (["failed", "planning_failed", "conflict", "blocked", "credits"].includes(s)) return "failed";
  if (["verified", "integrated", "completed", "complete", "finished"].includes(s)) return "verified";
  return "idle";
}

function formatRole(role) {
  if (!role) return "WORKER";
  return String(role).replaceAll(".", " / ").replaceAll("-", " ").toUpperCase();
}

function renderPipeline(run) {
  const events = run?.events ?? [];
  const phase = String(run?.phase ?? "").toLowerCase();
  const hasPlan = events.some(e => e.type === "planner.plan");
  const hasWorkers = (run?.tasks ?? []).length > 0;
  const hasReview = events.some(e => e.type === "integrate.result") || (run?.tasks ?? []).some(t => ["verified", "integrated", "blocked"].includes(t.state));
  const finished = Boolean(run?.hasReport) || phase === "finished" || events.some(e => e.type === "run.finished");

  const steps = [
    ["01 PLAN", "Lead orchestrator scopes tasks", hasPlan || phase === "planning", phase === "planning"],
    ["02 BUILD", "Spawned swarm executes in worktrees", hasWorkers && phase !== "planning", phase === "working" && !hasReview],
    ["03 REVIEW", "Verify, review diffs & integrate", hasReview && finished, phase === "working" && hasReview && !finished],
    ["04 SHIP", "Generate morning.md & report.json", finished, false]
  ];

  $("pipeline").replaceChildren(...steps.map(([label, desc, done, active]) => {
    const stage = document.createElement("div");
    stage.className = `stage ${done ? "done" : active ? "active" : ""}`;
    const title = document.createElement("strong");
    title.textContent = label;
    const detail = document.createElement("span");
    detail.textContent = desc;
    stage.append(title, detail);
    return stage;
  }));
}

function renderRun(run) {
  const tasks = (run?.tasks ?? []).filter(t => t.state !== "abandoned");
  const activeCount = tasks.filter(t => ["running", "verifying", "pending", "ready"].includes(t.state)).length;
  const completedCount = tasks.filter(t => ["verified", "integrated", "completed"].includes(t.state)).length;

  if (selectedWindow !== "orchestrator" && !tasks.some(t => t.id === selectedWindow)) {
    selectedWindow = "orchestrator";
  }

  $("shift-status").textContent = run ? String(run.status ?? run.phase).toUpperCase() : "IDLE";
  $("run-meta").textContent = run ? `${run.id.slice(0, 8)} / ${String(run.mode).toUpperCase()}` : "No run selected";
  $("mode").textContent = run ? `${String(run.mode).toUpperCase()}${run.provider ? ` · ${run.provider.toUpperCase()}` : ""}` : "—";
  $("workspace-label").textContent = run?.workspace || "Current workflow";
  $("active-count").textContent = String(activeCount).padStart(2, "0");
  $("swarm-cap").textContent = run?.limit != null && run?.ceiling != null
    ? `Limit ${run.limit} / ceiling ${run.ceiling}`
    : `${tasks.length} spawned by orchestrator`;
  $("completed-count").textContent = String(completedCount).padStart(2, "0");
  $("deadline").textContent = run?.deadline
    ? new Date(run.deadline).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "—";
  $("phase-label").textContent = run?.phase ? `Phase: ${run.phase}` : "Local time";

  $("swarm-note").textContent = `${tasks.length} ${tasks.length === 1 ? "WINDOW" : "WINDOWS"}`;
  $("objective").textContent = run?.agenda || "No shift found. Start a Night Shift run to see its plan here.";
  $("plan-notes").textContent = run?.planNotes || "Waiting for planner.plan event from orchestrator.";
  $("orch-indicator").textContent = run ? `● ${String(run.phase ?? run.status).toUpperCase()}` : "● IDLE";
  $("orchestrator-card").classList.toggle("selected", selectedWindow === "orchestrator");

  renderPipeline(run);

  if (!tasks.length) {
    const empty = document.createElement("div");
    empty.className = "agent-empty";
    empty.textContent = "No swarm windows active yet. Windows appear as the orchestrator assigns tasks.";
    $("agent-grid").replaceChildren(empty);
  } else {
    $("agent-grid").replaceChildren(...tasks.map((task, idx) => {
      const cls = stateClass(task.state);
      const card = document.createElement("article");
      card.className = `agent-card ${cls} ${selectedWindow === task.id ? "selected" : ""}`;
      card.dataset.window = task.id;
      card.setAttribute("role", "button");
      card.tabIndex = 0;
      card.setAttribute("aria-label", `Open output for ${task.title || task.id}`);
      const head = document.createElement("div"); head.className = "agent-head";
      const role = document.createElement("span"); role.className = "agent-role";
      role.textContent = `${String(idx + 1).padStart(2, "0")} / ${formatRole(task.role)}`;
      const state = document.createElement("span"); state.className = `agent-state ${cls}`;
      state.textContent = `● ${String(task.state).toUpperCase()}`;
      head.append(role, state);
      const title = document.createElement("h3"); title.textContent = task.title || task.id;
      const goal = document.createElement("div"); goal.className = "agent-task";
      goal.textContent = short(task.goal || task.why || `Task ${task.id}`, 130);
      const foot = document.createElement("div"); foot.className = "agent-foot";
      const commit = document.createElement("span"); commit.textContent = task.commit ? String(task.commit).slice(0, 8) : task.id;
      const updated = document.createElement("span"); updated.textContent = task.hasLog ? "LOG READY" : time(task.logUpdatedAt || run?.updated);
      foot.append(commit, updated);
      card.append(head, title, goal, foot);
      return card;
    }));

    document.querySelectorAll("[data-window]").forEach(el => {
      const open = () => {
        selectedWindow = el.getAttribute("data-window") || "orchestrator";
        renderRun(run);
        loadAgentOutput();
        $("activity").scrollIntoView({ behavior: "smooth", block: "nearest" });
      };
      el.addEventListener("click", open);
      el.addEventListener("keydown", e => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      });
    });
  }

  const tabs = [
    { id: "orchestrator", label: "ORCHESTRATOR" },
    ...tasks.map(t => ({ id: t.id, label: `${t.role}: ${t.title || t.id}` }))
  ];
  $("window-tabs").replaceChildren(...tabs.map(tab => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `window-tab ${selectedWindow === tab.id ? "active" : ""}`;
    button.dataset.tab = tab.id;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", String(selectedWindow === tab.id));
    button.textContent = short(tab.label, 34);
    return button;
  }));

  document.querySelectorAll("[data-tab]").forEach(btn => {
    btn.addEventListener("click", () => {
      selectedWindow = btn.getAttribute("data-tab") || "orchestrator";
      renderRun(run);
      loadAgentOutput();
    });
  });
}

async function loadAgentOutput() {
  if (!selectedRunId) {
    $("agent-output-title").textContent = "Orchestrator output";
    $("agent-output-source").textContent = "● IDLE";
    $("agent-output-meta").textContent = "Select or start a Night Shift run to inspect live agent windows.";
    $("agent-output-log").textContent = "";
    renderFeed([{ at: "--:--:--", tag: "system", msg: "Waiting for a run. Start Night Shift to see live events." }]);
    return;
  }

  const target = selectedWindow || "orchestrator";
  const key = `${selectedRunId}/${target}`;
  if (key !== invocationKey) {
    invocationKey = key;
    selectedInvocation = "";
  }
  $("agent-output-title").textContent = `${target} output`;

  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(selectedRunId)}/agent/${encodeURIComponent(target)}?invocation=${encodeURIComponent(selectedInvocation)}`, {
      cache: "no-store"
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    const queued = target !== "orchestrator" && ["ready", "pending"].includes(data.state) && !data.runner && workspaceCatalog;
    $("queued-agent-settings").hidden = !queued;
    if (queued && $("queued-agent-profiles").dataset.key !== key) {
      $("queued-agent-profiles").dataset.key = key;
      profileFields($("queued-agent-profiles"), {}, ["worker"]);
    }
    $("agent-invocation").replaceChildren(new Option("Latest primary call", ""),
      ...(data.invocations ?? []).map(item => new Option(`${item.id} · ${item.provider}`, String(item.id))));
    $("agent-invocation").value = selectedInvocation;
    if (data.runner) $("agent-output-title").textContent = `${target} / ${data.runner}`;
    $("agent-output-source").textContent = data.logSource ? `● ${data.logSource}` : "● NO LOG YET";
    const meta = [
      data.observedModel && ["OBSERVED MODEL", data.observedModel],
      data.invocation?.model && ["REQUESTED MODEL", data.invocation.model],
      ["ROLE", formatRole(data.role)], ["STATE", String(data.state ?? "unknown").toUpperCase()],
      data.commit && ["COMMIT", String(data.commit).slice(0, 10)], ["GOAL", short(data.goal || "—", 120)]
    ].filter(Boolean).map(([label, value]) => {
      const span = document.createElement("span");
      span.append(`${label}: `);
      const strong = document.createElement("strong");
      strong.textContent = String(value);
      span.append(strong);
      return span;
    });
    $("agent-output-meta").replaceChildren(...meta);

    $("agent-output-log").textContent = data.prompt ? `Instructions sent:\n${data.prompt}\n\nOutput:\n${data.log ?? ""}` : data.log
      ? data.log
      : target === "orchestrator"
        ? "No orchestrator events recorded yet."
        : "The runner is active. Progress appears in the activity feed and the final response appears here.";

    const lines = [
      ...(data.events ?? []).map(e => ({
        at: e.t,
        tag: e.type || "event",
        msg: JSON.stringify(e.data ?? {})
      })),
      ...(data.journal ?? []).map(j => ({
        at: j.at,
        tag: j.event || "step",
        msg: typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? {})
      }))
    ]
      .sort((a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime())
      .slice(0, 60);

    renderFeed(lines.length ? lines.map(line => ({ at: time(line.at), tag: line.tag, msg: short(line.msg, 200) })) :
      [{ at: "--:--:--", tag: target, msg: "No events recorded for this window yet." }]);
  } catch {
    $("agent-output-source").textContent = "● UNAVAILABLE";
    $("agent-output-log").textContent = "";
    renderFeed([{ at: "--:--:--", tag: "error", msg: `Could not load output for ${target}.` }]);
  }
}

async function refresh() {
  try {
    const res = await fetch("/api/runs", { cache: "no-store" });
    if (!res.ok) throw new Error();
    runsCache = (await res.json()).filter(run => !selectedWorkspace || (run.workspaceId ? run.workspaceId === selectedWorkspace.id : run.workspace === selectedWorkspace.name));
    const ids = runsCache.map(r => r.id);
    if (!ids.includes(selectedRunId)) {
      selectedRunId = ids[0] || null;
      selectedWindow = "orchestrator";
    }

    $("run-select").replaceChildren(...(runsCache.length
      ? runsCache.map(r => new Option(`${r.directory?.split("/").at(-1)?.split("_")[0] || r.id.slice(0, 8)} · ${r.mode} · ${r.phase || r.status}`, r.id))
      : [new Option("No runs found", "")]));
    $("run-select").value = selectedRunId || "";

    const activeRun = runsCache.find(r => r.id === selectedRunId) || null;
    $("stop-shift").disabled = activeRun?.status !== "running";
    $("start-shift").textContent = ["stopped", "interrupted"].includes(activeRun?.status) ? "Resume" : "Start";
    $("start-shift").disabled = ["running", "stopping", "resuming"].includes(activeRun?.status) || !selectedWorkspace;
    const output = $("run-output");
    const previousOutput = output.value;
    const files = activeRun ? [
      ...(activeRun.markdownFiles ?? []),
      ...(activeRun.hasReport ? ["report.json"] : []),
      "events.jsonl", "shift.jsonl", "state.json", "tasks.json"
    ] : [];
    output.replaceChildren(...files.map(file => new Option(file, file)));
    if (files.includes(previousOutput)) output.value = previousOutput;
    updateRunOutput();
    renderSelectedOutput();
    renderRun(activeRun);
    await loadAgentOutput();
  } catch {
    $("connection").textContent = "DISCONNECTED";
  }
}

function connectStream() {
  if (typeof EventSource === "undefined") {
    $("connection").textContent = "POLLING";
    $("feed-mode").textContent = "POLLING / 3 SEC";
    pollTimer = setInterval(refresh, 3000);
    return;
  }

  eventSource = new EventSource("/api/stream");
  eventSource.addEventListener("connected", () => {
    $("connection").textContent = "SSE LIVE";
    $("feed-mode").textContent = "SSE LIVE";
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  });
  eventSource.addEventListener("update", () => {
    refresh();
  });
  eventSource.onerror = () => {
    $("connection").textContent = "POLLING";
    $("feed-mode").textContent = "RECONNECTING / 3 SEC";
    if (!pollTimer) pollTimer = setInterval(refresh, 3000);
  };
}

$("run-select").addEventListener("change", e => {
  selectedRunId = e.target.value || null;
  selectedWindow = "orchestrator";
  refresh();
});

$("orchestrator-card").addEventListener("click", () => {
  selectedWindow = "orchestrator";
  renderRun(runsCache.find(r => r.id === selectedRunId) || null);
  loadAgentOutput();
});

$("orchestrator-card").addEventListener("keydown", e => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    selectedWindow = "orchestrator";
    renderRun(runsCache.find(r => r.id === selectedRunId) || null);
    loadAgentOutput();
  }
});

refresh();
connectStream();

let workspaceCatalog;
const agendaChats = new Map();
let codexModels;
const roles = ["planner", "worker", "reviewer"];

async function workspaceApi(path, payload) {
  const response = await fetch(path, payload === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(JSON.parse(text).error ?? text);
  return JSON.parse(text);
}

function profileFields(container, profiles, displayedRoles = roles) {
  container.replaceChildren(...displayedRoles.map(role => {
    const group = document.createElement("fieldset"); group.dataset.role = role;
    const legend = document.createElement("legend"); legend.textContent = role; group.append(legend);
    const label = (name, field) => {
      const wrapper = document.createElement("label"); wrapper.append(`${name} `, field); group.append(wrapper);
    };
    const provider = document.createElement("select"); provider.name = "provider";
    provider.replaceChildren(new Option("Inherit", ""), ...workspaceCatalog.providers.map(item =>
      new Option(`${item.provider}${item.available ? "" : " (unavailable)"}`, item.provider)));
    label("Coding agent", provider);
    const modelProvider = document.createElement("span"); modelProvider.className = "model-provider-name";
    label("Model provider", modelProvider);
    const model = document.createElement("input"); model.name = "model"; model.setAttribute("list", `models-${container.id}-${role}`);
    label("Model", model);
    const list = document.createElement("datalist"); list.id = `models-${container.id}-${role}`; group.append(list);
    const effort = document.createElement("select"); effort.name = "effort";
    effort.replaceChildren(...[["Runner default", ""], ["low", "low"], ["medium", "medium"], ["high", "high"]].map(([text, value]) => new Option(text, value)));
    label("Effort", effort);
    const permission = document.createElement("select"); permission.name = "permission";
    permission.replaceChildren(...[["Runtime default", ""], ["Restricted/Sandboxed", "restricted"], ["Full Access", "full"]].map(([text, value]) => new Option(text, value)));
    label("Permissions", permission);
    return group;
  }));
  for (const group of container.querySelectorAll("fieldset")) {
    const fields = Object.fromEntries([...group.querySelectorAll("input,select")].map(field => [field.name, field]));
    const route = profiles?.[group.dataset.role];
    if (route?.effort && ![...fields.effort.options].some(option => option.value === route.effort)) {
      fields.effort.add(new Option(route.effort, route.effort));
    }
    for (const [key, field] of Object.entries(fields)) field.value = route?.[key] ?? "";
    const update = async () => {
      fields.effort.closest("label").hidden = fields.provider.value !== "codex";
      fields.permission.closest("label").hidden = fields.provider.value !== "codex" || group.dataset.role !== "worker";
      group.querySelector(".model-provider-name").textContent =
        fields.provider.value === "codex" ? "OpenAI" :
        fields.provider.value === "claude" ? "Anthropic" :
        fields.provider.value === "ollama" ? "Ollama" : "Inherited";
      let models = workspaceCatalog.providers.find(item => item.provider === fields.provider.value)?.models ?? [];
      if (fields.provider.value === "codex") {
        codexModels ??= workspaceApi("/api/codex-models").catch(() => { codexModels = undefined; return []; });
        const catalog = await codexModels;
        if (fields.provider.value !== "codex") return;
        models = catalog.map(item => item.model);
        const levels = catalog.find(item => item.model === fields.model.value)?.supportedReasoningEfforts ?? [];
        const previous = fields.effort.value;
        fields.effort.replaceChildren(new Option("Runner default", ""), ...levels.map(item => new Option(item.reasoningEffort, item.reasoningEffort)));
        if (levels.some(item => item.reasoningEffort === previous)) fields.effort.value = previous;
      } else {
        const previous = fields.effort.value;
        fields.effort.replaceChildren(new Option("Runner default", ""));
        if (previous) fields.effort.value = "";
      }
      group.querySelector("datalist").replaceChildren(...models.map(model => new Option(model, model)));
    };
    fields.provider.addEventListener("change", update);
    fields.model.addEventListener("change", update);
    update();
  }
}

function readProfiles(container) {
  return Object.fromEntries([...container.querySelectorAll("fieldset")].flatMap(group => {
    const route = Object.fromEntries([...group.querySelectorAll("input,select")]
      .filter(field => field.value && !field.closest("label").hidden).map(field => [field.name, field.value]));
    return route.provider ? [[group.dataset.role, route]] : [];
  }));
}

async function chooseWorkspace(workspace) {
  selectedWorkspace = workspace;
  selectedRunId = null;
  selectedWindow = "orchestrator";
  $("workspace-controls").open = true;
  const form = $("workspace-form");
  const settings = workspaceCatalog.settings ?? {};
  form.elements.agenda.value = workspace.agenda ?? "";
  form.elements.mode.value = workspace.mode ?? "auto";
  form.elements.hours.value = workspace.hours ?? settings.hours ?? 1;
  form.elements.concurrency.value = workspace.concurrency ?? settings.concurrency ?? 2;
  form.elements.outputDirectory.value = workspace.outputDirectory ?? ".night_shift";
  form.elements.sonarProject.value = workspace.sonarProject ?? "";
  form.elements.debug.checked = workspace.debug ?? false;
  form.elements.allowlist.value = JSON.stringify(workspace.allowlist ?? []);
  const defaults = workspace.provider ? {} : {
    planner: { provider: "codex", effort: "high" }, worker: { provider: "codex" }
  };
  profileFields($("workspace-profiles"), { ...defaults, ...settings.profiles, ...workspace.profiles });
  try {
    agendaChats.set(workspace.id, await workspaceApi(`/api/workspaces/${workspace.id}/agenda`));
    if (selectedWorkspace?.id === workspace.id) {
      renderPlannerChat();
    }
  } catch (error) { $("workspace-message").textContent = error.message; }
  refresh();
}

async function loadWorkspaceCatalog() {
  workspaceCatalog = await workspaceApi("/api/workspaces");
  $("workspace-list").replaceChildren(...workspaceCatalog.workspaces.map(workspace => {
    const entry = document.createElement("div");
    entry.className = "workspace-entry";
    const button = document.createElement("button");
    button.textContent = workspace.name;
    button.title = workspace.repo;
    button.onclick = () => chooseWorkspace(workspace);
    const settingsButton = document.createElement("button");
    settingsButton.className = "workspace-settings-button";
    settingsButton.type = "button";
    settingsButton.title = `Settings for ${workspace.name}`;
    settingsButton.setAttribute("aria-label", `Settings for ${workspace.name}`);
    settingsButton.textContent = "⚙";
    settingsButton.onclick = async () => {
      await chooseWorkspace(workspace);
      $("workspace-controls").open = true;
      $("workspace-controls").scrollIntoView({ behavior: "smooth", block: "start" });
    };
    button.oncontextmenu = event => {
      event.preventDefault();
      const menu = $("remove-workspace");
      menu.hidden = false;
      menu.textContent = `Remove ${workspace.name}`;
      menu.onclick = workspaceAction(async () => {
        await workspaceApi("/api/workspaces/remove", { id: workspace.id });
        menu.hidden = true;
        if (selectedWorkspace?.id === workspace.id) {
          selectedWorkspace = null;
          $("workspace-controls").open = false;
        }
        await loadWorkspaceCatalog();
        await refresh();
      });
      menu.focus();
    };
    entry.append(button, settingsButton);
    return entry;
  }));
  $("provider-diagnostics").textContent = workspaceCatalog.providers.map(item => `${item.provider}: ${item.detail}`).join(" · ");
  $("global-settings").elements.hours.value = workspaceCatalog.settings?.hours ?? 1;
  $("global-settings").elements.concurrency.value = workspaceCatalog.settings?.concurrency ?? 2;
  profileFields($("global-profiles"), workspaceCatalog.settings?.profiles);
}

function workspaceAction(action) {
  return async event => {
    event.preventDefault();
    $("workspace-message").textContent = "";
    try { await action(event); }
    catch (error) { $("workspace-message").textContent = error.message; }
  };
}

async function browseWorkspace(path) {
  const data = await workspaceApi(`/api/directories?path=${encodeURIComponent(path)}`);
  $("workspace-path").value = data.dir;
  $("directory-list").replaceChildren(...[data.parent, ...data.entries].map((entry, index) => {
    const button = document.createElement("button");
    button.textContent = index === 0 ? "Parent directory" : entry.split("/").at(-1);
    button.onclick = workspaceAction(() => browseWorkspace(entry));
    return button;
  }));
}
$("browse-workspaces").onclick = workspaceAction(() => browseWorkspace($("workspace-path").value));
$("add-workspace").onclick = workspaceAction(async () => {
  const added = await workspaceApi("/api/workspaces", { path: $("workspace-path").value });
  await loadWorkspaceCatalog();
  chooseWorkspace(added);
});
async function submitWorkspace(button) {
  if (!selectedWorkspace) throw new Error("Select a workspace first");
  const form = $("workspace-form");
  const values = new FormData(form);
  button.disabled = true;
  try {
    const start = button.value === "start";
    const result = await workspaceApi(start ? "/api/start" : "/api/workspaces", {
      id: selectedWorkspace.id, agenda: values.get("agenda"), mode: values.get("mode"),
      hours: Number(values.get("hours")), concurrency: Number(values.get("concurrency")),
      outputDirectory: values.get("outputDirectory"), sonarProject: values.get("sonarProject"),
      debug: values.has("debug"),
      allowlist: JSON.parse(values.get("allowlist")), profiles: readProfiles($("workspace-profiles"))
    });
    if (start) {
      selectedRunId = result.id;
      selectedWindow = "orchestrator";
      await refresh();
      $("run-select").scrollIntoView();
    } else {
      await loadWorkspaceCatalog();
      chooseWorkspace(result);
    }
  } finally { button.disabled = false; }
}
$("workspace-form").onsubmit = workspaceAction(event => submitWorkspace(event.submitter));
$("global-settings").onsubmit = workspaceAction(async event => {
  const fields = event.currentTarget.elements;
  await workspaceApi("/api/settings", { profiles: readProfiles($("global-profiles")),
    hours: Number(fields.hours.value), concurrency: Number(fields.concurrency.value) });
  await loadWorkspaceCatalog();
  if (selectedWorkspace) chooseWorkspace(selectedWorkspace);
});
loadWorkspaceCatalog().catch(error => { $("workspace-message").textContent = error.message; });

async function sendAgendaMessage(text) {
  const id = selectedWorkspace?.id;
  if (!id || !text) throw new Error("Select a workspace and enter a message.");
  const chat = agendaChats.get(id) ?? { messages: [], choices: [] };
    const messages = [...chat.messages, { role: "user", text }].slice(-19);
    const reply = await workspaceApi("/api/agenda", { id, messages, profiles: readProfiles($("workspace-profiles")) });
    agendaChats.set(id, { messages: [...messages, { role: "assistant", text: reply.message }], choices: reply.choices });
    if (selectedWorkspace?.id === id) {
      if (reply.agenda) $("workspace-form").elements.agenda.value = reply.agenda;
      renderPlannerChat();
    }
    return reply;
}

function renderPlannerChat() {
  const chat = agendaChats.get(selectedWorkspace?.id);
  $("planner-conversation").replaceChildren(...(chat?.messages ?? []).map(message => {
    const line = document.createElement("p");
    line.textContent = `${message.role === "user" ? "You" : "Planner"} — ${message.text}`;
    return line;
  }));
  $("planner-options").replaceChildren(...(chat?.choices ?? []).map(choice => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = choice;
    button.onclick = () => { $("planner-input").value = choice; $("planner-send").click(); };
    return button;
  }));
}
$("planner-open").onfocus = () => {
  const draft = $("planner-open").value;
  $("planner-expanded").hidden = false;
  if (draft) $("planner-input").value = draft;
  $("planner-open").value = "";
  $("planner-input").focus();
};
$("planner-collapse").onclick = () => { $("planner-expanded").hidden = true; };
let plannerSending = false;
const plannerQueue = [];
$("planner-send").onclick = workspaceAction(async () => {
  const message = $("planner-input").value.trim();
  if (!message) return;
  const workspaceId = selectedWorkspace?.id;
  if (!workspaceId) throw new Error("Select a workspace first.");
  $("planner-input").value = "";
  plannerQueue.push({ workspaceId, message });
  if (plannerSending) return;
  plannerSending = true;
  try {
    while (plannerQueue.length) {
      const pending = plannerQueue[0];
      if (selectedWorkspace?.id !== pending.workspaceId) break;
      let reply;
      try { reply = await sendAgendaMessage(pending.message); }
      catch (error) {
        $("planner-input").value = [pending.message, $("planner-input").value].filter(Boolean).join("\n");
        plannerQueue.shift();
        throw error;
      }
      plannerQueue.shift();
      if (reply.agenda && !plannerQueue.length && !$("planner-input").value.trim()) $("planner-expanded").hidden = true;
    }
  } finally { plannerSending = false; }
});

function updateRunOutput() {
  const link = $("open-run-output");
  const file = $("run-output").value;
  link.hidden = !selectedRunId || !file;
  if (!link.hidden) link.href = `/api/runs/${encodeURIComponent(selectedRunId)}/output/${encodeURIComponent(file)}`;
}
$("run-output").onchange = updateRunOutput;
async function renderSelectedOutput() {
  const panel = $("markdown-output");
  const file = $("run-output").value;
  const run = selectedRunId;
  panel.hidden = !run || !file?.endsWith(".md");
  if (panel.hidden) return;
  panel.textContent = "Loading report…";
  try {
    const response = await workspaceApi(`/api/runs/${encodeURIComponent(run)}/markdown/${encodeURIComponent(file)}`);
    if (selectedRunId === run && $("run-output").value === file) panel.innerHTML = response.html;
  } catch (error) { panel.textContent = error.message; }
}
$("run-output").addEventListener("change", renderSelectedOutput);
$("start-shift").onclick = workspaceAction(async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const active = runsCache.find(run => run.id === selectedRunId);
    if (["stopped", "interrupted"].includes(active?.status)) {
      await workspaceApi("/api/resume", { id: selectedRunId });
    } else {
      await submitWorkspace($('workspace-form').querySelector('[value="start"]'));
    }
    await refresh();
  } finally { button.disabled = false; }
});
$("stop-shift").onclick = workspaceAction(async event => {
  event.currentTarget.disabled = true;
  await workspaceApi("/api/stop", { id: selectedRunId });
  $("workspace-message").textContent = "Stop requested.";
  await refresh();
});

$("agent-invocation").onchange = event => { selectedInvocation = event.target.value; loadAgentOutput(); };
$("queued-agent-form").onsubmit = workspaceAction(async () => {
  await workspaceApi("/api/agent-route", { run: selectedRunId, task: selectedWindow, profiles: readProfiles($("queued-agent-profiles")) });
  $("workspace-message").textContent = "Queued worker settings saved.";
});
