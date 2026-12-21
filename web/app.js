const $ = id => document.getElementById(id);

let selectedWorkspace = null;
let selectedRunId = null;
let invocationKey = "";
let selectedInvocation = "";
let selectedWindow = "orchestrator";
let runsCache = [];
let eventSource = null;
let pollTimer = null;

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function short(s, n = 96) {
  const text = typeof s === "string" ? s : JSON.stringify(s ?? "");
  return text.length > n ? `${text.slice(0, n - 1)}…` : text;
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

  $("pipeline").innerHTML = steps
    .map(([label, desc, done, active]) => `
      <div class="stage ${done ? "done" : active ? "active" : ""}">
        <strong>${label}</strong>
        <span>${desc}</span>
      </div>
    `)
    .join("");
}

function renderRun(run) {
  const tasks = (run?.tasks ?? []).filter(t => t.state !== "abandoned");
  const activeCount = tasks.filter(t => ["running", "verifying", "pending", "ready"].includes(t.state)).length;
  const completedCount = tasks.filter(t => ["verified", "integrated", "completed"].includes(t.state)).length;

  if (selectedWindow !== "orchestrator" && !tasks.some(t => t.id === selectedWindow)) {
    selectedWindow = "orchestrator";
  }

  $("shift-status").textContent = run ? String(run.phase ?? run.status).toUpperCase() : "AWAITING SHIFT";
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
    $("agent-grid").innerHTML = `
      <div class="agent-empty">
        &gt; No swarm windows active yet.<br>
        Windows are created and removed dynamically as the orchestrator emits tasks in <code>state.json</code> / <code>tasks.json</code>.
      </div>
    `;
  } else {
    $("agent-grid").innerHTML = tasks
      .map((task, idx) => {
        const cls = stateClass(task.state);
        const isSelected = selectedWindow === task.id;
        return `
          <article class="agent-card ${cls} ${isSelected ? "selected" : ""}" data-window="${esc(task.id)}" role="button" tabindex="0" aria-label="Open output for ${esc(task.title || task.id)}">
            <div class="agent-head">
              <span class="agent-role">${String(idx + 1).padStart(2, "0")} / ${esc(formatRole(task.role))}</span>
              <span class="agent-state ${cls}">● ${esc(String(task.state).toUpperCase())}</span>
            </div>
            <h3>${esc(task.title || task.id)}</h3>
            <div class="agent-task">${esc(short(task.goal || task.why || `Task ${task.id}`, 130))}</div>
            <div class="agent-foot">
              <span>${esc(task.commit ? task.commit.slice(0, 8) : task.id)}</span>
              <span>${esc(task.hasLog ? "LOG READY" : time(task.logUpdatedAt || run?.updated))}</span>
            </div>
          </article>
        `;
      })
      .join("");

    document.querySelectorAll("[data-window]").forEach(el => {
      const open = () => {
        selectedWindow = el.getAttribute("data-window") || "orchestrator";
        renderRun(run);
        loadTirionWindow();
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
  $("window-tabs").innerHTML = tabs
    .map(tab => `
      <button type="button" class="window-tab ${selectedWindow === tab.id ? "active" : ""}" data-tab="${esc(tab.id)}" role="tab" aria-selected="${selectedWindow === tab.id}">
        ${esc(short(tab.label, 34))}
      </button>
    `)
    .join("");

  document.querySelectorAll("[data-tab]").forEach(btn => {
    btn.addEventListener("click", () => {
      selectedWindow = btn.getAttribute("data-tab") || "orchestrator";
      renderRun(run);
      loadTirionWindow();
    });
  });
}

async function loadTirionWindow() {
  if (!selectedRunId) {
    $("tirion-title").textContent = "Orchestrator output";
    $("tirion-source").textContent = "● IDLE";
    $("tirion-meta").innerHTML = "<span>Select or start a Night Shift run to inspect live agent windows.</span>";
    $("tirion-log").textContent = "";
    $("feed").innerHTML = `
      <div class="feed-line">
        <span class="feed-time">--:--:--</span>
        <span class="feed-agent">system</span>
        <span class="feed-message">Waiting for a run. Start Night Shift from the CLI to populate dynamic windows and live events.</span>
      </div>
    `;
    return;
  }

  const target = selectedWindow || "orchestrator";
  const key = `${selectedRunId}/${target}`;
  if (key !== invocationKey) {
    invocationKey = key;
    selectedInvocation = "";
  }
  $("tirion-title").textContent = `${target} output`;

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
    $("agent-invocation").innerHTML = '<option value="">Latest primary call</option>' +
      (data.invocations ?? []).map(item => `<option value="${esc(item.id)}">${esc(item.id)} · ${esc(item.provider)}</option>`).join("");
    $("agent-invocation").value = selectedInvocation;
    if (data.runner) $("tirion-title").textContent = `${target} / ${data.runner === "tirion" ? "Tirion" : data.runner}`;
    $("tirion-source").textContent = data.logSource ? `● ${data.logSource}` : "● NO LOG YET";
    $("tirion-meta").innerHTML = `
      ${data.observedModel ? `<span>OBSERVED MODEL <strong>${esc(data.observedModel)}</strong></span>` : ""}
      ${data.invocation?.model ? `<span>REQUESTED MODEL <strong>${esc(data.invocation.model)}</strong></span>` : ""}
      <span>ROLE: <strong>${esc(formatRole(data.role))}</strong></span>
      <span>STATE: <strong>${esc(String(data.state ?? "unknown").toUpperCase())}</strong></span>
      ${data.commit ? `<span>COMMIT: <strong>${esc(data.commit.slice(0, 10))}</strong></span>` : ""}
      <span>GOAL: <strong>${esc(short(data.goal || "—", 120))}</strong></span>
    `;

    $("tirion-log").textContent = data.prompt ? `Instructions sent:\n${data.prompt}\n\nOutput:\n${data.log ?? ""}` : data.log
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

    $("feed").innerHTML = lines.length
      ? lines
          .map(line => `
            <div class="feed-line">
              <span class="feed-time">${time(line.at)}</span>
              <span class="feed-agent">${esc(line.tag)}</span>
              <span class="feed-message">${esc(short(line.msg, 200))}</span>
            </div>
          `)
          .join("")
      : `
        <div class="feed-line">
          <span class="feed-time">--:--:--</span>
          <span class="feed-agent">${esc(target)}</span>
          <span class="feed-message">No events recorded for this window yet.</span>
        </div>
      `;
  } catch {
    $("tirion-source").textContent = "● UNAVAILABLE";
    $("tirion-log").textContent = "";
    $("feed").innerHTML = `
      <div class="feed-line">
        <span class="feed-time">--:--:--</span>
        <span class="feed-agent">error</span>
        <span class="feed-message">Could not load output for ${esc(target)}.</span>
      </div>
    `;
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

    $("run-select").innerHTML = runsCache.length
      ? runsCache
          .map(r => `<option value="${esc(r.id)}">${esc(r.directory?.split("/").at(-1)?.split("_")[0] || r.id.slice(0, 8))} · ${esc(r.mode)} · ${esc(r.phase || r.status)}</option>`)
          .join("")
      : "<option>No runs found</option>";
    $("run-select").value = selectedRunId || "";

    const activeRun = runsCache.find(r => r.id === selectedRunId) || null;
    $("stop-shift").disabled = activeRun?.status !== "running";
    const output = $("run-output");
    const previousOutput = output.value;
    const files = activeRun ? [
      ...(activeRun.hasReport ? ["morning.md", "report.json"] : []),
      ...(activeRun.hasIncomplete ? ["incomplete.md"] : []),
      "events.jsonl", "shift.jsonl", "state.json", "tasks.json"
    ] : [];
    output.replaceChildren(...files.map(file => new Option(file, file)));
    if (files.includes(previousOutput)) output.value = previousOutput;
    updateRunOutput();
    renderRun(activeRun);
    await loadTirionWindow();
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
  loadTirionWindow();
});

$("orchestrator-card").addEventListener("keydown", e => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    selectedWindow = "orchestrator";
    renderRun(runsCache.find(r => r.id === selectedRunId) || null);
    loadTirionWindow();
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
  container.innerHTML = displayedRoles.map(role => `<fieldset data-role="${role}">
    <legend>${role}</legend>
    <label>Runner <select name="provider"><option value="">Inherit</option>${workspaceCatalog.providers.map(item =>
      `<option value="${esc(item.provider)}">${esc(item.provider)}${item.available ? "" : " (unavailable)"}</option>`).join("")}</select></label>
    <label>Model <input name="model" list="models-${container.id}-${role}"></label>
    <datalist id="models-${container.id}-${role}"></datalist>
    <label>Tirion profile <input name="profile" placeholder="chatgpt"></label>
    <label>Effort <select name="effort"><option value="">Runner default</option><option>low</option><option>medium</option><option>high</option></select></label>
    <label>Permissions <select name="permission"><option value="">Runtime default</option><option value="restricted">Restricted/Sandboxed</option><option value="full">Full Access</option></select></label>
  </fieldset>`).join("");
  for (const group of container.querySelectorAll("fieldset")) {
    const fields = Object.fromEntries([...group.querySelectorAll("input,select")].map(field => [field.name, field]));
    const route = profiles?.[group.dataset.role];
    if (route?.effort && ![...fields.effort.options].some(option => option.value === route.effort)) {
      fields.effort.add(new Option(route.effort, route.effort));
    }
    for (const [key, field] of Object.entries(fields)) field.value = route?.[key] ?? "";
    const update = async () => {
      fields.effort.closest("label").hidden = !["codex", "tirion"].includes(fields.provider.value);
      fields.permission.closest("label").hidden = fields.provider.value !== "codex" || group.dataset.role !== "worker";
      fields.profile.closest("label").hidden = fields.provider.value !== "tirion";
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
      const profile = fields.profile.value.trim();
      if (fields.provider.value === "tirion" && profile) {
        const result = await workspaceApi(`/api/tirion-profile?profile=${encodeURIComponent(profile)}`).catch(() => null);
        if (fields.provider.value !== "tirion" || fields.profile.value.trim() !== profile) return;
        models = result?.models ?? [];
      }
      group.querySelector("datalist").innerHTML = models.map(model => `<option value="${esc(model)}"></option>`).join("");
    };
    fields.provider.addEventListener("change", update);
    fields.profile.addEventListener("change", update);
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

function chooseWorkspace(workspace) {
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
  form.elements.allowlist.value = JSON.stringify(workspace.allowlist ?? []);
  const defaults = workspace.provider ? {} : {
    planner: { provider: "codex", effort: "high" }, worker: { provider: "tirion", profile: "chatgpt", effort: "low" }
  };
  profileFields($("workspace-profiles"), { ...defaults, ...settings.profiles, ...workspace.profiles });
  renderAgendaChat();
  refresh();
}

async function loadWorkspaceCatalog() {
  workspaceCatalog = await workspaceApi("/api/workspaces");
  $("workspace-list").replaceChildren(...workspaceCatalog.workspaces.map(workspace => {
    const button = document.createElement("button");
    button.textContent = workspace.name;
    button.title = workspace.repo;
    button.onclick = () => chooseWorkspace(workspace);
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
    return button;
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
$("workspace-form").onsubmit = workspaceAction(async event => {
  if (!selectedWorkspace) throw new Error("Select a workspace first");
  const button = event.submitter;
  const form = event.currentTarget;
  const values = new FormData(form);
  button.disabled = true;
  try {
    const start = button.value === "start";
    const result = await workspaceApi(start ? "/api/start" : "/api/workspaces", {
      id: selectedWorkspace.id, agenda: values.get("agenda"), mode: values.get("mode"),
      hours: Number(values.get("hours")), concurrency: Number(values.get("concurrency")),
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
});
$("global-settings").onsubmit = workspaceAction(async event => {
  const fields = event.currentTarget.elements;
  await workspaceApi("/api/settings", { profiles: readProfiles($("global-profiles")),
    hours: Number(fields.hours.value), concurrency: Number(fields.concurrency.value) });
  await loadWorkspaceCatalog();
  if (selectedWorkspace) chooseWorkspace(selectedWorkspace);
});
loadWorkspaceCatalog().catch(error => { $("workspace-message").textContent = error.message; });

function renderAgendaChat() {
  const chat = agendaChats.get(selectedWorkspace?.id);
  $("agenda-history").replaceChildren(...(chat?.messages ?? []).map(message => {
    const line = document.createElement("p");
    line.textContent = `${message.role === "user" ? "You" : "Planner"} — ${message.text}`;
    return line;
  }));
  $("agenda-choices").replaceChildren(...(chat?.choices ?? []).map(choice => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = choice;
    button.onclick = () => { $("agenda-message").value = choice; $("agenda-send").click(); };
    return button;
  }));
}
$("agenda-send").onclick = workspaceAction(async event => {
  const id = selectedWorkspace?.id;
  const text = $("agenda-message").value.trim();
  if (!id || !text) throw new Error("Select a workspace and enter a message.");
  const chat = agendaChats.get(id) ?? { messages: [], choices: [] };
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const messages = [...chat.messages, { role: "user", text }].slice(-19);
    const reply = await workspaceApi("/api/agenda", { id, messages, profiles: readProfiles($("workspace-profiles")) });
    agendaChats.set(id, { messages: [...messages, { role: "assistant", text: reply.message }], choices: reply.choices });
    if (selectedWorkspace?.id === id) {
      $("agenda-message").value = "";
      if (reply.agenda) $("workspace-form").elements.agenda.value = reply.agenda;
      renderAgendaChat();
    }
  } finally { button.disabled = false; }
});

function updateRunOutput() {
  const link = $("open-run-output");
  const file = $("run-output").value;
  link.hidden = !selectedRunId || !file;
  if (!link.hidden) link.href = `/api/runs/${encodeURIComponent(selectedRunId)}/output/${encodeURIComponent(file)}`;
}
$("run-output").onchange = updateRunOutput;
$("stop-shift").onclick = workspaceAction(async event => {
  event.currentTarget.disabled = true;
  await workspaceApi("/api/stop", { id: selectedRunId });
  $("workspace-message").textContent = "Stop requested.";
  await refresh();
});

$("agent-invocation").onchange = event => { selectedInvocation = event.target.value; loadTirionWindow(); };
$("queued-agent-form").onsubmit = workspaceAction(async () => {
  await workspaceApi("/api/agent-route", { run: selectedRunId, task: selectedWindow, profiles: readProfiles($("queued-agent-profiles")) });
  $("workspace-message").textContent = "Queued worker settings saved.";
});
