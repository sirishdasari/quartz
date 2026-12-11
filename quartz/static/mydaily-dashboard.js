import { Account, Client, OAuthProvider, Query, TablesDB } from "https://cdn.jsdelivr.net/npm/appwrite@26.2.0/+esm";

const ENDPOINT = "https://fra.cloud.appwrite.io/v1";
const PROJECT_ID = "6a7a2ab20015ba95285e";
const DATABASE_ID = "6a7a2b060034a9fbe7f9";
const TASKS_TABLE = "tasks";
const PROJECTS_TABLE = "projects";
const TIME_ZONE = "Asia/Kolkata";

const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID);
const account = new Account(client);
const tables = new TablesDB(client);
let activeRoot = null;
let initialized = false;

const escapeHtml = (value = "") => String(value).replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]));

function formatDate(value, withTime = true) {
  if (!value) return "No due date";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date not set";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "numeric", minute: "2-digit", hour12: true } : {}),
  }).format(date);
}

function priorityLabel(priority) {
  const labels = { 1: "P1 · High", 2: "P2 · Medium", 3: "P3 · Normal", 4: "P4 · Low" };
  return labels[priority] || `P${priority ?? 1}`;
}

function setMessage(root, message, kind = "info") {
  const el = root.querySelector("[data-status]");
  if (el) {
    el.textContent = message;
    el.dataset.kind = kind;
    el.hidden = !message;
  }
}

function renderSignedOut(root, message = "") {
  root.innerHTML = `
    <div class="md-auth-layout">
      <div class="md-auth-copy">
        <span class="md-eyebrow">MYDAILY · PERSONAL WORKSPACE</span>
        <h2>Your day, in sync.</h2>
        <p>Sign in to load your live tasks and projects directly from MyDaily.</p>
      </div>
      <form class="md-auth-card" data-login>
        <h3>Welcome back</h3>
        <p class="md-muted">Use your MyDaily account to continue.</p>
        <label>Email<input name="email" type="email" autocomplete="username" required /></label>
        <label>Password<input name="password" type="password" autocomplete="current-password" required /></label>
        <button class="md-primary" type="submit">Sign in</button>
        <div class="md-auth-divider"><span>or</span></div>
        <button class="md-google" type="button" data-google>Continue with Google</button>
        <p class="md-auth-error" data-error ${message ? "" : "hidden"}>${escapeHtml(message)}</p>
      </form>
    </div>`;
  root.querySelector("[data-login]")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    const error = root.querySelector("[data-error]");
    button.disabled = true;
    button.textContent = "Signing in…";
    error.hidden = true;
    const data = new FormData(form);
    try {
      await account.createEmailPasswordSession({
        email: String(data.get("email") || ""),
        password: String(data.get("password") || ""),
      });
      await loadDashboard(root);
    } catch (err) {
      error.textContent = err?.message || "Sign-in failed. Check your credentials and try again.";
      error.hidden = false;
      button.disabled = false;
      button.textContent = "Sign in";
    }
  });
  root.querySelector("[data-google]")?.addEventListener("click", () => {
    const origin = window.location.origin;
    account.createOAuth2Session({
      provider: OAuthProvider.Google,
      success: origin + "/",
      failure: origin + "/?authError=google",
    });
  });
}

async function loadStandup(root) {
  const section = root.querySelector("[data-standup]");
  if (!section) return;
  try {
    const result = await tables.listRows({
      databaseId: DATABASE_ID,
      tableId: "dailystandup",
      queries: [Query.orderDesc("standupDate"), Query.limit(1)],
    });
    const row = result.rows?.[0];
    const fields = row?.data && typeof row.data === "object" ? row.data : row;
    if (!row || !fields?.summary) {
      section.innerHTML = '<p class="md-empty">No daily standup has been published yet.</p>';
      return;
    }
    const date = fields.standupDate ? formatDate(fields.standupDate, false) : "Latest update";
    section.innerHTML = `<div class="md-standup-date">${escapeHtml(date)}</div><div class="md-standup-summary">${escapeHtml(fields.summary).replace(/\n/g,"<br>")}</div>`;
  } catch (error) {
    section.innerHTML = '<p class="md-empty">Daily standup is not available right now.</p>';
    console.warn("[MyDaily] Standup fetch failed:", error);
  }
}

function renderDashboardShell(root, user) {
  root.innerHTML = `
    <div class="md-dashboard-head">
      <div><span class="md-eyebrow">MYDAILY · LIVE DATA</span><h2>Good day, ${escapeHtml(user.name || user.email.split("@")[0])}</h2>
      <p class="md-muted">Your tasks and projects, synced directly from Appwrite.</p></div>
      <div class="md-account"><span class="md-session-dot"></span><span>${escapeHtml(user.email)}</span><button data-logout>Sign out</button></div>
    </div>
    <p class="md-status" data-status hidden></p>
    <section class="md-standup-section" aria-live="polite">
      <div class="md-section-heading"><div><span class="md-eyebrow">DAILY BRIEF</span><h3>Daily Standup</h3></div><span class="md-updated">Latest summary</span></div>
      <div class="md-standup-card" data-standup><p class="md-muted">Loading daily standup…</p></div>
    </section>
    <div class="md-stat-grid">
      <article class="md-stat"><span>Open tasks</span><strong data-open-count>—</strong><small>Across your workspace</small></article>
      <article class="md-stat"><span>Overdue</span><strong data-overdue-count>—</strong><small>Still marked incomplete</small></article>
      <article class="md-stat"><span>Assigned projects</span><strong data-project-count>—</strong><small>Unique projects linked to open tasks</small></article>
      <article class="md-stat"><span>Unassigned tasks</span><strong data-unassigned-count>—</strong><small>Open tasks without a project</small></article>
    </div>
    <section class="md-task-section">
      <div class="md-section-heading"><div><span class="md-eyebrow">YOUR WORK</span><h3>Pending tasks</h3></div><span class="md-updated" data-updated></span></div>
      <div class="md-project-filter">
        <div class="md-project-filter-heading"><span class="md-eyebrow">ACTIVE PROJECTS</span><button type="button" class="md-clear-filter" data-clear-filter aria-label="Clear project filter" title="Clear project filter">×</button></div>
        <div class="md-project-grid" data-projects><p class="md-muted">Loading projects…</p></div>
      </div>
      <div class="md-task-list" data-tasks><p class="md-muted">Loading tasks…</p></div>
    </section>`;
  root.querySelector("[data-logout]")?.addEventListener("click", async () => {
    try { await account.deleteSession({ sessionId: "current" }); } catch {}
    renderSignedOut(root);
  });
}

async function loadDashboard(root) {
  try {
    const user = await account.get();
    renderDashboardShell(root, user);
    void loadStandup(root);
    const [taskResult, projectResult] = await Promise.all([
      tables.listRows({
        databaseId: DATABASE_ID,
        tableId: TASKS_TABLE,
        queries: [Query.equal("userId", user.$id), Query.equal("isCompleted", false), Query.limit(100)],
      }),
      tables.listRows({
        databaseId: DATABASE_ID,
        tableId: PROJECTS_TABLE,
        queries: [Query.equal("userId", user.$id), Query.equal("isArchived", false), Query.limit(100)],
      }),
    ]);
    // Appwrite SDK versions/response adapters may expose table columns either
    // under row.data or directly on the row. Normalize once before rendering.
    const normalizeRow = (row) => ({
      ...row,
      id: row.$id || row.id,
      fields: row.data && typeof row.data === "object" ? row.data : row,
    });
    const tasks = taskResult.rows.map(normalizeRow);
    const projects = projectResult.rows.map(normalizeRow);
    const projectMap = new Map(projects.map((row) => [row.id, row.fields.name || "Project"]));
    const now = Date.now();
    const overdue = tasks.filter((row) => row.fields.dueDate && new Date(row.fields.dueDate).getTime() < now);
    tasks.sort((a, b) => {
      const ad = a.fields.dueDate ? new Date(a.fields.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      const bd = b.fields.dueDate ? new Date(b.fields.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      return ad - bd || (a.fields.priority ?? 1) - (b.fields.priority ?? 1);
    });
    root.querySelector("[data-open-count]").textContent = String(tasks.length);
    root.querySelector("[data-overdue-count]").textContent = String(overdue.length);
    const taskProjectIds = (task) => [...new Set([
      ...(task.fields.projectId ? [task.fields.projectId] : []),
      ...(Array.isArray(task.fields.projectIds) ? task.fields.projectIds : []),
    ].filter(Boolean))];
    const assignedProjectIds = new Set(tasks.flatMap(taskProjectIds).filter(id => projectMap.has(id)));
    const unassignedTasks = tasks.filter(task => taskProjectIds(task).length === 0);
    root.querySelector("[data-project-count]").textContent = String(assignedProjectIds.size);
    root.querySelector("[data-unassigned-count]").textContent = String(unassignedTasks.length);
    root.querySelector("[data-updated]").textContent = "Synced " + new Intl.DateTimeFormat("en-IN", {
      timeZone: TIME_ZONE, hour: "numeric", minute: "2-digit",
    }).format(new Date());
    const taskList = root.querySelector("[data-tasks]");
    const projectGrid = root.querySelector("[data-projects]");
    let selectedProjectId = null;
    const renderTasks = () => {
      const visibleTasks = selectedProjectId
        ? tasks.filter(task => taskProjectIds(task).includes(selectedProjectId))
        : tasks;
      taskList.innerHTML = visibleTasks.length ? visibleTasks.map((row) => {
        const d = row.fields;
        const isOverdue = d.dueDate && new Date(d.dueDate).getTime() < now;
        const names = taskProjectIds(row).map(id => projectMap.get(id)).filter(Boolean);
        const projectName = names.length ? names.join(", ") : "Unassigned";
        return `<article class="md-task-row" data-task-id="${escapeHtml(row.id)}">
          <label class="md-task-complete" title="Mark task complete">
            <input type="checkbox" data-task-complete ${d.isCompleted ? "checked" : ""} aria-label="Mark ${escapeHtml(d.content || "task")} complete" />
            <span></span>
          </label>
          <span class="md-priority-dot p${Number(d.priority) || 1}"></span>
          <div class="md-task-main">
            <button type="button" class="md-task-title" data-edit-task>${escapeHtml(d.content || "Untitled task")}</button>
            <div class="md-task-meta"><span>${escapeHtml(projectName)}</span><span>${escapeHtml(priorityLabel(d.priority))}</span>
            <span class="${isOverdue ? "md-overdue" : ""}">${isOverdue ? "Overdue · " : ""}${escapeHtml(formatDate(d.dueDate))}</span>
            ${d.duration ? `<span>${escapeHtml(d.duration)} ${escapeHtml(d.durationUnit || "min")}</span>` : ""}</div>
          </div>
          <button type="button" class="md-task-edit" data-edit-task aria-label="Edit task" title="Edit task">✎</button>
          <span class="md-task-save-state" aria-live="polite"></span>
        </article>`;
      }).join("") : '<p class="md-empty">No pending tasks match this project.</p>';
      root.querySelectorAll("[data-project-filter]").forEach(button => {
        const active = button.dataset.projectFilter === (selectedProjectId || "");
        button.classList.toggle("is-selected", active);
        button.setAttribute("aria-pressed", String(active));
      });
    };
    taskList.addEventListener("change", async (event) => {
      const checkbox = event.target.closest("[data-task-complete]");
      if (!checkbox) return;
      const article = checkbox.closest("[data-task-id]");
      const task = tasks.find(item => item.id === article?.dataset.taskId);
      if (!task) return;
      const previous = !checkbox.checked;
      checkbox.disabled = true;
      article.classList.add("is-saving");
      const state = article.querySelector(".md-task-save-state");
      if (state) state.textContent = "Saving…";
      try {
        const completed = checkbox.checked;
        const completedAt = completed ? new Date().toISOString() : null;
        await tables.updateRow({
          databaseId: DATABASE_ID, tableId: TASKS_TABLE, rowId: task.id,
          data: { isCompleted: completed, completedAt },
        });
        task.fields.isCompleted = completed;
        task.fields.completedAt = completedAt;
        article.remove();
        const remaining = tasks.filter(item => !item.fields.isCompleted);
        root.querySelector("[data-open-count]").textContent = String(remaining.length);
        const dueOverdue = remaining.filter(item => item.fields.dueDate && new Date(item.fields.dueDate).getTime() < Date.now()).length;
        root.querySelector("[data-overdue-count]").textContent = String(dueOverdue);
        const assigned = new Set(remaining.flatMap(taskProjectIds).filter(id => projectMap.has(id)));
        root.querySelector("[data-project-count]").textContent = String(assigned.size);
        root.querySelector("[data-unassigned-count]").textContent = String(remaining.filter(item => taskProjectIds(item).length === 0).length);
        projectGrid.querySelectorAll("[data-project-filter]").forEach(button => {
          const pid = button.dataset.projectFilter;
          const n = remaining.filter(item => taskProjectIds(item).includes(pid)).length;
          if (n === 0) {
            if (selectedProjectId === pid) selectedProjectId = null;
            button.remove();
          } else {
            const small = button.querySelector("small");
            if (small) small.textContent = n + " open " + (n === 1 ? "task" : "tasks");
          }
        });
        if (!projectGrid.querySelector("[data-project-filter]")) {
          projectGrid.innerHTML = '<p class="md-empty">No active projects with open tasks.</p>';
        }
        renderTasks();
        if (!taskList.querySelector(".md-task-row")) taskList.innerHTML = '<p class="md-empty">No pending tasks match this project.</p>';
        setMessage(root, "Task marked " + (completed ? "complete" : "incomplete") + " and saved to Appwrite.", "success");
      } catch (error) {
        checkbox.checked = previous;
        checkbox.disabled = false;
        if (state) state.textContent = "Save failed";
        setMessage(root, "Could not update task: " + (error?.message || "Unknown error"), "error");
      }
    });
    taskList.addEventListener("click", (event) => {
      if (!event.target.closest("[data-edit-task]")) return;
      const article = event.target.closest("[data-task-id]");
      const task = tasks.find(item => item.id === article?.dataset.taskId);
      if (task) openTaskEditor(root, task, projects, tables, () => {
        setMessage(root, "Task changes saved to Appwrite.", "success");
        loadDashboard(root);
      });
    });
    const projectsWithOpenTasks = projects.map(row => ({
      row,
      count: tasks.filter(task => taskProjectIds(task).includes(row.id)).length,
    })).filter(item => item.count > 0);
    projectGrid.innerHTML = projectsWithOpenTasks.length ? projectsWithOpenTasks.map(({row, count}) => {
      const d = row.fields;
      return `<button type="button" class="md-project-card" data-project-filter="${escapeHtml(row.id)}" aria-pressed="false">
        <span class="md-project-icon">${escapeHtml(d.icon || "◈")}</span>
        <span class="md-project-card-copy"><strong>${escapeHtml(d.name || "Untitled project")}</strong><small>${count} open ${count === 1 ? "task" : "tasks"}</small></span>
      </button>`;
    }).join("") : '<p class="md-empty">No active projects with open tasks.</p>';
    projectGrid.addEventListener("click", (event) => {
      const button = event.target.closest("[data-project-filter]");
      if (!button) return;
      selectedProjectId = selectedProjectId === button.dataset.projectFilter ? null : button.dataset.projectFilter;
      renderTasks();
    });
    root.querySelector("[data-clear-filter]")?.addEventListener("click", () => {
      selectedProjectId = null;
      renderTasks();
    });
    renderTasks();
  } catch (err) {
    if (err?.code === 401 || err?.type === "user_unauthorized") {
      renderSignedOut(root, "Your session has expired. Please sign in again.");
      return;
    }
    setMessage(root, "Could not load MyDaily data: " + (err?.message || "Unknown error") + ". Check that this domain is added as a Web platform in Appwrite and that your account has permission to read its rows.", "error");
    const list = root.querySelector("[data-tasks]");
    if (list) list.innerHTML = '<p class="md-empty">Task data is unavailable until the connection is fixed.</p>';
  }
}


function openTaskEditor(root, task, projects, tables, onSaved) {
  const d = task.fields;
  const selected = new Set(Array.isArray(d.projectIds) && d.projectIds.length ? d.projectIds : d.projectId ? [d.projectId] : []);
  const overlay = document.createElement("div");
  overlay.className = "md-editor-overlay";
  overlay.innerHTML = `
    <form class="md-editor" data-task-editor>
      <div class="md-editor-head"><div><span class="md-eyebrow">MYDAILY · TASK DETAILS</span><h3>Edit task</h3></div><button type="button" data-editor-close aria-label="Close">×</button></div>
      <label>Task title<input name="content" maxlength="500" required value="${escapeHtml(d.content || "")}"></label>
      <label>Description<textarea name="description" rows="4">${escapeHtml(d.description || "")}</textarea></label>
      <label>Due date and time<input name="dueDate" type="datetime-local" value="${d.dueDate ? escapeHtml(toLocalDateTime(d.dueDate)) : ""}"></label>
      <label>Priority<select name="priority">
        <option value="1" ${Number(d.priority)===1?"selected":""}>P1 · High</option>
        <option value="2" ${Number(d.priority)===2?"selected":""}>P2 · Medium</option>
        <option value="3" ${Number(d.priority)===3?"selected":""}>P3 · Normal</option>
        <option value="4" ${Number(d.priority)===4?"selected":""}>P4 · Low</option>
      </select></label>
      <fieldset><legend>Projects</legend><div class="md-editor-projects">${projects.map(p => `<label><input type="checkbox" name="projectIds" value="${escapeHtml(p.id)}" ${selected.has(p.id)?"checked":""}><span>${escapeHtml(p.fields.icon || "◈")} ${escapeHtml(p.fields.name || "Project")}</span></label>`).join("")}</div><small>Leave all unchecked for Inbox / Unassigned.</small></fieldset>
      <p class="md-editor-error" data-editor-error hidden></p>
      <div class="md-editor-actions"><button type="button" data-editor-cancel>Cancel</button><button type="submit" class="md-primary">Save changes</button></div>
    </form>`;
  const close = () => overlay.remove();
  overlay.addEventListener("click", e => { if (e.target === overlay || e.target.closest("[data-editor-close],[data-editor-cancel]")) close(); });
  const form = overlay.querySelector("[data-task-editor]");
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    const error = form.querySelector("[data-editor-error]");
    submit.disabled = true; error.hidden = true; submit.textContent = "Saving…";
    const data = new FormData(form);
    const projectIds = data.getAll("projectIds").map(String);
    const due = String(data.get("dueDate") || "");
    const payload = {
      content: String(data.get("content") || "").trim(),
      description: String(data.get("description") || "").trim() || null,
      dueDate: due ? new Date(due).toISOString() : null,
      priority: Number(data.get("priority")),
      projectIds,
      projectId: projectIds[0] || null,
    };
    try {
      await tables.updateRow({databaseId:DATABASE_ID,tableId:TASKS_TABLE,rowId:task.id,data:payload});
      Object.assign(d, payload);
      close(); onSaved?.();
    } catch (err) {
      error.textContent = err?.message || "Could not save task.";
      error.hidden = false; submit.disabled = false; submit.textContent = "Save changes";
    }
  });
  // Keep the modal inside the styled dashboard scope so its responsive form rules apply.
  root.appendChild(overlay);
}
function toLocalDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0,16);
}

function init() {
  const root = document.querySelector("#mydaily-live-dashboard");
  if (!root || root === activeRoot) return;
  activeRoot = root;
  const params = new URLSearchParams(window.location.search);
  if (params.get("authError") === "google") {
    history.replaceState({}, "", window.location.pathname);
    renderSignedOut(root, "Google sign-in was not completed. Please try again.");
  } else {
    loadDashboard(root).catch(() => renderSignedOut(root));
  }
}

document.addEventListener("nav", init);
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
