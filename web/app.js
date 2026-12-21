const $ = id => document.getElementById(id);

let selectedRunId = null;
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
  if (["failed", "conflict", "blocked", "credits"].includes(s)) return "failed";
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
          <article class="agent-card ${cls} ${isSelected ? "selected" : ""}" data-window="${esc(task.id)}" role="button" tabindex="0" aria-label="Open Tirion window for ${esc(task.title || task.id)}">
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
    $("tirion-title").textContent = "orchestrator / tirion window";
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
  $("tirion-title").textContent = `${target} / tirion window`;

  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(selectedRunId)}/agent/${encodeURIComponent(target)}`, {
      cache: "no-store"
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    $("tirion-source").textContent = data.logSource ? `● ${data.logSource}` : "● NO LOG YET";
    $("tirion-meta").innerHTML = `
      <span>ROLE: <strong>${esc(formatRole(data.role))}</strong></span>
      <span>STATE: <strong>${esc(String(data.state ?? "unknown").toUpperCase())}</strong></span>
      ${data.commit ? `<span>COMMIT: <strong>${esc(data.commit.slice(0, 10))}</strong></span>` : ""}
      <span>GOAL: <strong>${esc(short(data.goal || "—", 120))}</strong></span>
    `;

    $("tirion-log").textContent = data.log
      ? data.log
      : target === "orchestrator"
        ? "No orchestrator events recorded yet."
        : "Agent log is written when this worker finishes (see .agents/required_for_ui.md for live token streaming).";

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
        <span class="feed-message">Could not load Tirion window for ${esc(target)}.</span>
      </div>
    `;
  }
}

async function refresh() {
  try {
    const res = await fetch("/api/runs", { cache: "no-store" });
    if (!res.ok) throw new Error();
    runsCache = await res.json();
    const ids = runsCache.map(r => r.id);
    if (!ids.includes(selectedRunId)) {
      selectedRunId = ids[0] || null;
      selectedWindow = "orchestrator";
    }

    $("run-select").innerHTML = runsCache.length
      ? runsCache
          .map(r => `<option value="${esc(r.id)}">${esc(r.id.slice(0, 8))} · ${esc(r.mode)} · ${esc(r.phase || r.status)}</option>`)
          .join("")
      : "<option>No runs found</option>";
    $("run-select").value = selectedRunId || "";

    const activeRun = runsCache.find(r => r.id === selectedRunId) || null;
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
