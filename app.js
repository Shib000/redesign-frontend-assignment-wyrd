const STATUS_LABELS = {
  todo: "To do",
  in_progress: "In progress",
  client_review: "Client review",
  blocked: "Blocked",
  done: "Done",
};

const PRIORITY_WEIGHT = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const GROUP_PAGE_SIZE = 25;

const state = {
  today: "2026-11-20",
  baseItems: [],
  people: [],
  peopleMap: new Map(),
  clients: [],
  dataMode: "normal", // "normal" | "empty" | "overloaded"
  view: "all", // "all" | "attention" | "today" | "review" | "upcoming"
  client: "all",
  owner: "all",
  status: "all",
  priority: "all",
  search: "",
  collapsedGroups: new Set(["done"]),
  expandedLimits: new Set(),
  selectedItemId: null,
};

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);
}

function parseIsoUtc(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function diffDays(dueIso, todayIso) {
  return Math.round((parseIsoUtc(dueIso) - parseIsoUtc(todayIso)) / 86400000);
}

function addDays(iso, delta) {
  const dt = new Date(parseIsoUtc(iso) + delta * 86400000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatShortDate(iso) {
  const [, month, day] = iso.split("-").map(Number);
  return `${MONTHS[month - 1]} ${day}`;
}

function formatFullDate(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return `${MONTHS[month - 1]} ${day}, ${year}`;
}

function isOverdue(item, today) {
  return item.status !== "done" && item.due < today;
}

function isNeedsAttention(item, today) {
  return isOverdue(item, today) || item.status === "blocked";
}

function isDueToday(item, today) {
  return item.status !== "done" && item.status !== "blocked" && item.due === today;
}

function formatRelativeDue(item, today) {
  if (item.status === "done") return "Completed";
  const diff = diffDays(item.due, today);
  if (diff < 0) return `${Math.abs(diff)}d late`;
  if (diff === 0) return "Due today";
  if (diff === 1) return "Tomorrow";
  if (diff <= 7) return `In ${diff}d`;
  return formatShortDate(item.due);
}

function buildOverloadedItems(baseItems) {
  const result = [];
  const batchOffsets = [0, -1, 1, 2, -2];
  for (let batch = 0; batch < 5; batch++) {
    const offset = batchOffsets[batch];
    for (let idx = 0; idx < baseItems.length; idx++) {
      const src = baseItems[idx];
      if (batch === 0) {
        result.push(src);
      } else {
        const num = 101 + batch * 100 + idx;
        result.push({
          ...src,
          id: `WRD-${num}`,
          title: `${src.title} (Batch ${batch + 1})`,
          due: addDays(src.due, offset),
        });
      }
    }
  }
  return result;
}

function getActiveDataset() {
  if (state.dataMode === "empty") return [];
  if (state.dataMode === "overloaded") return buildOverloadedItems(state.baseItems);
  return state.baseItems;
}

function matchesFilters(item) {
  if (state.client !== "all" && item.client !== state.client) return false;
  if (state.owner !== "all" && !item.owners.includes(state.owner)) return false;
  if (state.status !== "all" && item.status !== state.status) return false;
  if (state.priority !== "all" && item.priority !== state.priority) return false;

  if (state.view === "attention" && !isNeedsAttention(item, state.today)) return false;
  if (state.view === "today" && !isDueToday(item, state.today)) return false;
  if (state.view === "review" && item.status !== "client_review") return false;
  if (state.view === "upcoming") {
    const activeUpcoming =
      item.status !== "done" &&
      !isNeedsAttention(item, state.today) &&
      !isDueToday(item, state.today) &&
      item.status !== "client_review";
    if (!activeUpcoming) return false;
  }

  if (state.search.trim()) {
    const q = state.search.trim().toLowerCase();
    const ownerNames = item.owners
      .map((init) => state.peopleMap.get(init)?.name || init)
      .join(" ")
      .toLowerCase();
    const haystack = [
      item.id,
      item.title,
      item.client,
      item.brand,
      item.type,
      item.owners.join(" "),
      ownerNames,
    ]
      .join(" ")
      .toLowerCase();
    if (!haystack.includes(q)) return false;
  }

  return true;
}

function sortByUrgency(a, b, today) {
  const aBlockedOverdue = (a.status === "blocked" ? 2 : 0) + (isOverdue(a, today) ? 1 : 0);
  const bBlockedOverdue = (b.status === "blocked" ? 2 : 0) + (isOverdue(b, today) ? 1 : 0);
  if (aBlockedOverdue !== bBlockedOverdue) return bBlockedOverdue - aBlockedOverdue;

  const pDiff = (PRIORITY_WEIGHT[a.priority] ?? 9) - (PRIORITY_WEIGHT[b.priority] ?? 9);
  if (pDiff !== 0) return pDiff;

  return a.due.localeCompare(b.due);
}

function sortByDueThenPriority(a, b) {
  const dDiff = a.due.localeCompare(b.due);
  if (dDiff !== 0) return dDiff;
  return (PRIORITY_WEIGHT[a.priority] ?? 9) - (PRIORITY_WEIGHT[b.priority] ?? 9);
}

function groupItems(items, today) {
  const attention = [];
  const dueToday = [];
  const review = [];
  const upcoming = [];
  const done = [];

  for (const item of items) {
    if (item.status === "done") {
      done.push(item);
    } else if (isNeedsAttention(item, today)) {
      attention.push(item);
    } else if (isDueToday(item, today)) {
      dueToday.push(item);
    } else if (item.status === "client_review") {
      review.push(item);
    } else {
      upcoming.push(item);
    }
  }

  attention.sort((a, b) => sortByUrgency(a, b, today));
  dueToday.sort((a, b) => (PRIORITY_WEIGHT[a.priority] ?? 9) - (PRIORITY_WEIGHT[b.priority] ?? 9));
  review.sort(sortByDueThenPriority);
  upcoming.sort(sortByDueThenPriority);
  done.sort((a, b) => b.due.localeCompare(a.due));

  return [
    {
      key: "attention",
      title: "Needs attention now",
      desc: "Overdue or blocked — resolve first",
      tone: "group-danger",
      items: attention,
    },
    {
      key: "today",
      title: "Due today",
      desc: `Deadlines for ${formatShortDate(today)}`,
      tone: "group-warning",
      items: dueToday,
    },
    {
      key: "review",
      title: "Waiting on client",
      desc: "Follow up for sign-off",
      tone: "group-review",
      items: review,
    },
    {
      key: "upcoming",
      title: "Upcoming & in progress",
      desc: "Scheduled active work",
      tone: "group-progress",
      items: upcoming,
    },
    {
      key: "done",
      title: "Completed",
      desc: "Finished jobs",
      tone: "group-done",
      items: done,
    },
  ].filter((g) => g.items.length > 0);
}

function renderSidebar(allItems) {
  const attentionCount = allItems.filter((i) => isNeedsAttention(i, state.today)).length;
  const todayCount = allItems.filter((i) => isDueToday(i, state.today)).length;
  const reviewCount = allItems.filter((i) => i.status === "client_review").length;

  const views = [
    { id: "all", label: "All work", count: allItems.length, alert: 0 },
    { id: "attention", label: "Needs attention", count: 0, alert: attentionCount },
    { id: "today", label: "Due today", count: todayCount, alert: 0 },
    { id: "review", label: "Client review", count: reviewCount, alert: 0 },
  ];

  document.getElementById("view-links").innerHTML = views
    .map(
      (v) => `
      <button type="button" class="nav-item ${state.view === v.id && state.client === "all" ? "is-active" : ""}" data-view="${v.id}">
        <span class="nav-item-label">${escapeHtml(v.label)}</span>
        <span class="nav-badges">
          ${v.alert > 0 ? `<span class="nav-alert" title="Overdue or blocked">${v.alert}</span>` : ""}
          ${v.count > 0 || v.alert === 0 ? `<span class="nav-count">${v.alert > 0 ? "" : v.count}</span>` : ""}
        </span>
      </button>`
    )
    .join("")
    .replace(/<span class="nav-count"><\/span>/g, "");

  const clientNames = state.clients.map((c) => c.name);
  const clientButtons = [
    `<button type="button" class="nav-item ${state.client === "all" ? "is-active" : ""}" data-client="all">
      <span class="nav-item-label">All clients</span>
      <span class="nav-count">${allItems.length}</span>
    </button>`,
    ...clientNames.map((name) => {
      const clientItems = allItems.filter((i) => i.client === name);
      const activeCount = clientItems.filter((i) => i.status !== "done").length;
      const alertCount = clientItems.filter((i) => isNeedsAttention(i, state.today)).length;
      return `
        <button type="button" class="nav-item ${state.client === name ? "is-active" : ""}" data-client="${escapeHtml(name)}">
          <span class="nav-item-label">${escapeHtml(name)}</span>
          <span class="nav-badges">
            ${alertCount > 0 ? `<span class="nav-alert" title="${alertCount} overdue or blocked">${alertCount}!</span>` : ""}
            <span class="nav-count">${activeCount}</span>
          </span>
        </button>`;
    }),
  ];

  document.getElementById("client-links").innerHTML = clientButtons.join("");
}

function renderKpiStrip(allItems) {
  const overdueCount = allItems.filter((i) => isOverdue(i, state.today)).length;
  const blockedCount = allItems.filter((i) => i.status === "blocked").length;
  const attentionCount = allItems.filter((i) => isNeedsAttention(i, state.today)).length;
  const todayCount = allItems.filter((i) => isDueToday(i, state.today)).length;
  const reviewCount = allItems.filter((i) => i.status === "client_review").length;
  const upcomingCount = allItems.filter(
    (i) =>
      i.status !== "done" &&
      !isNeedsAttention(i, state.today) &&
      !isDueToday(i, state.today) &&
      i.status !== "client_review"
  ).length;

  const cards = [
    {
      view: "attention",
      tone: "kpi-danger",
      label: "Needs attention",
      value: attentionCount,
      sub: attentionCount === 0 ? "Nothing late or blocked" : `${overdueCount} overdue · ${blockedCount} blocked`,
    },
    {
      view: "today",
      tone: "kpi-warning",
      label: "Due today",
      value: todayCount,
      sub: `Target ${formatShortDate(state.today)}`,
    },
    {
      view: "review",
      tone: "kpi-review",
      label: "Waiting on client",
      value: reviewCount,
      sub: "Pending external sign-off",
    },
    {
      view: "upcoming",
      tone: "kpi-progress",
      label: "Active & upcoming",
      value: upcomingCount,
      sub: "On track this sprint",
    },
  ];

  document.getElementById("kpi-strip").innerHTML = cards
    .map(
      (c) => `
      <button type="button" class="kpi-card ${c.tone} ${state.view === c.view ? "is-selected" : ""}" data-kpi-view="${c.view}">
        <span class="kpi-label">${escapeHtml(c.label)}</span>
        <span class="kpi-value">${c.value}</span>
        <span class="kpi-sub">${escapeHtml(c.sub)}</span>
      </button>`
    )
    .join("");
}

function renderJobRow(item) {
  const overdue = isOverdue(item, state.today);
  const blocked = item.status === "blocked";
  const done = item.status === "done";
  const rel = formatRelativeDue(item, state.today);
  const diff = diffDays(item.due, state.today);

  const rowClasses = [
    "job-row",
    overdue ? "is-overdue" : "",
    blocked ? "is-blocked" : "",
    done ? "is-done" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const ownersHtml = item.owners
    .map((init) => {
      const person = state.peopleMap.get(init);
      const title = person ? `${person.name} (${person.role})` : init;
      return `<span class="owner-avatar" title="${escapeHtml(title)}">${escapeHtml(init)}</span>`;
    })
    .join("");

  return `
    <button type="button" class="${rowClasses}" data-item-id="${escapeHtml(item.id)}">
      <div class="job-main">
        <div class="job-title">${escapeHtml(item.title)}</div>
        <div class="job-meta">
          <span class="job-id">${escapeHtml(item.id)}</span>
          <span class="meta-sep">·</span>
          <span>${escapeHtml(item.client)} · ${escapeHtml(item.brand)}</span>
          <span class="type-tag">${escapeHtml(item.type)}</span>
        </div>
      </div>

      <span class="status-pill status-${escapeHtml(item.status)}">${escapeHtml(STATUS_LABELS[item.status])}</span>
      <span class="priority-badge priority-${escapeHtml(item.priority)}">${escapeHtml(item.priority)}</span>
      <div class="owners-stack">${ownersHtml}</div>
      <div class="due-cell">
        <span class="due-relative ${overdue ? "is-overdue" : diff === 0 && !done ? "is-today" : ""}">${escapeHtml(rel)}</span>
        <span class="due-date">${escapeHtml(formatShortDate(item.due))}</span>
      </div>
    </button>`;
}

function renderActiveFilterBar() {
  const bar = document.getElementById("active-filter-bar");
  const clearBtn = document.getElementById("clear-filters-btn");
  const chips = [];

  if (state.view !== "all") chips.push(`View: ${state.view}`);
  if (state.client !== "all") chips.push(`Client: ${state.client}`);
  if (state.owner !== "all") {
    const p = state.peopleMap.get(state.owner);
    chips.push(`Owner: ${p ? p.name : state.owner}`);
  }
  if (state.status !== "all") chips.push(`Status: ${STATUS_LABELS[state.status]}`);
  if (state.priority !== "all") chips.push(`Priority: ${state.priority}`);
  if (state.search.trim()) chips.push(`Search: "${state.search.trim()}"`);

  if (chips.length === 0) {
    bar.hidden = true;
    clearBtn.hidden = true;
    bar.innerHTML = "";
    return;
  }

  clearBtn.hidden = false;
  bar.hidden = false;
  bar.innerHTML = `<span>Filtered by:</span> ${chips
    .map((c) => `<span class="filter-chip">${escapeHtml(c)}</span>`)
    .join("")}`;
}

function renderWorkList(filteredItems, allItems) {
  const container = document.getElementById("work-container");

  if (allItems.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon" aria-hidden="true">☀</div>
        <h2>No active work in the queue</h2>
        <p>All studio jobs are cleared. Switch back to the normal 50-item dataset or 5× load to inspect active production work.</p>
        <button type="button" class="primary-btn" id="restore-normal-btn">Load normal dataset (50)</button>
      </div>`;
    return;
  }

  if (filteredItems.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon" aria-hidden="true">⌕</div>
        <h2>No jobs match these filters</h2>
        <p>Try clearing your search or resetting the active client, owner, status, or priority filters.</p>
        <button type="button" class="primary-btn" id="empty-reset-btn">Reset all filters</button>
      </div>`;
    return;
  }

  const groups = groupItems(filteredItems, state.today);
  container.innerHTML = groups
    .map((g) => {
      const isCollapsed = state.collapsedGroups.has(g.key);
      const isExpandedAll = state.expandedLimits.has(g.key);
      const visibleItems = isExpandedAll ? g.items : g.items.slice(0, GROUP_PAGE_SIZE);
      const remaining = g.items.length - visibleItems.length;

      return `
        <section class="work-group ${g.tone} ${isCollapsed ? "is-collapsed" : ""}" data-group="${g.key}">
          <button type="button" class="group-header" data-toggle-group="${g.key}" aria-expanded="${!isCollapsed}">
            <div class="group-title-wrap">
              <span class="group-dot" aria-hidden="true"></span>
              <span class="group-title">${escapeHtml(g.title)}</span>
              <span class="group-desc">${escapeHtml(g.desc)}</span>
            </div>
            <div class="group-right">
              <span class="group-count">${g.items.length}</span>
              <span class="group-chevron" aria-hidden="true">▾</span>
            </div>
          </button>
          ${
            isCollapsed
              ? ""
              : `<div class="group-list">
                  ${visibleItems.map(renderJobRow).join("")}
                  ${
                    remaining > 0
                      ? `<button type="button" class="show-more-btn" data-expand-group="${g.key}">Show all ${g.items.length} items (${remaining} more)</button>`
                      : ""
                  }
                </div>`
          }
        </section>`;
    })
    .join("");
}

function renderSubtitle(filteredItems, allItems) {
  const activeCount = allItems.filter((i) => i.status !== "done").length;
  const attentionCount = allItems.filter((i) => isNeedsAttention(i, state.today)).length;

  if (allItems.length === 0) {
    document.getElementById("subtitle").textContent = "Empty state · 0 jobs";
    return;
  }

  const prefix = filteredItems.length !== allItems.length ? `Showing ${filteredItems.length} of ${allItems.length} jobs` : `${allItems.length} jobs across ${state.clients.length} clients`;
  document.getElementById("subtitle").textContent = `${prefix} · ${activeCount} active · ${attentionCount} need attention`;
}

function openDrawer(itemId) {
  const item = getActiveDataset().find((i) => i.id === itemId);
  if (!item) return;
  state.selectedItemId = itemId;

  const overdue = isOverdue(item, state.today);
  const rel = formatRelativeDue(item, state.today);

  document.getElementById("drawer-id").textContent = item.id;
  document.getElementById("drawer-body").innerHTML = `
    <h2 class="drawer-title" id="drawer-title">${escapeHtml(item.title)}</h2>
    <div class="drawer-badges">
      <span class="status-pill status-${escapeHtml(item.status)}">${escapeHtml(STATUS_LABELS[item.status])}</span>
      <span class="priority-badge priority-${escapeHtml(item.priority)}">${escapeHtml(item.priority)} priority</span>
      <span class="type-tag">${escapeHtml(item.type)}</span>
    </div>

    <div class="drawer-grid">
      <div class="drawer-label">Due date</div>
      <div class="drawer-value">
        <strong>${escapeHtml(formatFullDate(item.due))}</strong>
        <span class="due-relative ${overdue ? "is-overdue" : ""}"> (${escapeHtml(rel)})</span>
      </div>

      <div class="drawer-label">Client</div>
      <div class="drawer-value">${escapeHtml(item.client)}</div>

      <div class="drawer-label">Brand</div>
      <div class="drawer-value">${escapeHtml(item.brand)}</div>

      <div class="drawer-label">Deliverable</div>
      <div class="drawer-value">${escapeHtml(item.type)}</div>
    </div>

    <div class="drawer-label" style="margin-bottom: 10px;">Assigned owners</div>
    <div class="owner-list">
      ${item.owners
        .map((init) => {
          const person = state.peopleMap.get(init);
          return `
            <div class="owner-card">
              <span class="owner-avatar">${escapeHtml(init)}</span>
              <div>
                <div class="owner-card-name">${escapeHtml(person ? person.name : init)}</div>
                <div class="owner-card-role">${escapeHtml(person ? person.role : "Studio member")}</div>
              </div>
            </div>`;
        })
        .join("")}
    </div>
  `;

  document.getElementById("drawer-backdrop").hidden = false;
  document.getElementById("detail-drawer").hidden = false;
}

function closeDrawer() {
  state.selectedItemId = null;
  document.getElementById("drawer-backdrop").hidden = true;
  document.getElementById("detail-drawer").hidden = true;
}

function syncSelects() {
  document.getElementById("filter-client").value = state.client;
  document.getElementById("filter-owner").value = state.owner;
  document.getElementById("filter-status").value = state.status;
  document.getElementById("filter-priority").value = state.priority;
  document.getElementById("search-input").value = state.search;
}

function resetAllFilters() {
  state.view = "all";
  state.client = "all";
  state.owner = "all";
  state.status = "all";
  state.priority = "all";
  state.search = "";
  syncSelects();
  render();
}

function render() {
  const allItems = getActiveDataset();
  const filteredItems = allItems.filter(matchesFilters);

  renderSubtitle(filteredItems, allItems);
  renderSidebar(allItems);
  renderKpiStrip(allItems);
  renderActiveFilterBar();
  renderWorkList(filteredItems, allItems);
}

function updateThemeUi() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  const nextLabel = current === "dark" ? "Light" : "Dark";
  const icon = current === "dark" ? "☀" : "☾";

  document.querySelectorAll(".theme-icon").forEach((el) => {
    el.textContent = icon;
  });
  document.querySelectorAll(".theme-label").forEach((el) => {
    el.textContent = nextLabel;
  });
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  try {
    localStorage.setItem("wyrd-theme", next);
  } catch (e) {}
  updateThemeUi();
}

function setMobileSidebar(open) {
  document.getElementById("sidebar").classList.toggle("is-open", open);
  document.getElementById("sidebar-backdrop").hidden = !open;
}

function populateFilterOptions() {
  const clientSelect = document.getElementById("filter-client");
  clientSelect.innerHTML =
    `<option value="all">All clients</option>` +
    state.clients.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join("");

  const ownerSelect = document.getElementById("filter-owner");
  ownerSelect.innerHTML =
    `<option value="all">All owners</option>` +
    state.people
      .map((p) => `<option value="${escapeHtml(p.initials)}">${escapeHtml(p.name)} (${escapeHtml(p.initials)})</option>`)
      .join("");
}

function bindEvents() {
  document.querySelectorAll(".theme-toggle-btn").forEach((btn) => {
    btn.addEventListener("click", toggleTheme);
  });

  document.getElementById("open-sidebar-btn").addEventListener("click", () => setMobileSidebar(true));
  document.getElementById("close-sidebar-btn").addEventListener("click", () => setMobileSidebar(false));
  document.getElementById("sidebar-backdrop").addEventListener("click", () => setMobileSidebar(false));

  document.querySelectorAll(".state-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.dataMode = btn.dataset.state;
      state.expandedLimits.clear();
      document.querySelectorAll(".state-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      render();
    });
  });

  document.getElementById("sidebar").addEventListener("click", (e) => {
    const viewBtn = e.target.closest("[data-view]");
    if (viewBtn) {
      state.view = viewBtn.dataset.view;
      state.client = "all";
      syncSelects();
      setMobileSidebar(false);
      render();
      return;
    }

    const clientBtn = e.target.closest("[data-client]");
    if (clientBtn) {
      state.client = clientBtn.dataset.client;
      state.view = "all";
      syncSelects();
      setMobileSidebar(false);
      render();
    }
  });

  document.getElementById("kpi-strip").addEventListener("click", (e) => {
    const card = e.target.closest("[data-kpi-view]");
    if (!card) return;
    const targetView = card.dataset.kpiView;
    state.view = state.view === targetView ? "all" : targetView;
    render();
  });

  document.getElementById("search-input").addEventListener("input", (e) => {
    state.search = e.target.value;
    render();
  });

  document.getElementById("filter-client").addEventListener("change", (e) => {
    state.client = e.target.value;
    render();
  });

  document.getElementById("filter-owner").addEventListener("change", (e) => {
    state.owner = e.target.value;
    render();
  });

  document.getElementById("filter-status").addEventListener("change", (e) => {
    state.status = e.target.value;
    render();
  });

  document.getElementById("filter-priority").addEventListener("change", (e) => {
    state.priority = e.target.value;
    render();
  });

  document.getElementById("clear-filters-btn").addEventListener("click", resetAllFilters);

  document.getElementById("work-container").addEventListener("click", (e) => {
    const toggleBtn = e.target.closest("[data-toggle-group]");
    if (toggleBtn) {
      const key = toggleBtn.dataset.toggleGroup;
      if (state.collapsedGroups.has(key)) state.collapsedGroups.delete(key);
      else state.collapsedGroups.add(key);
      render();
      return;
    }

    const expandBtn = e.target.closest("[data-expand-group]");
    if (expandBtn) {
      state.expandedLimits.add(expandBtn.dataset.expandGroup);
      render();
      return;
    }

    const row = e.target.closest("[data-item-id]");
    if (row) {
      openDrawer(row.dataset.itemId);
      return;
    }

    if (e.target.id === "empty-reset-btn") {
      resetAllFilters();
      return;
    }

    if (e.target.id === "restore-normal-btn") {
      state.dataMode = "normal";
      document.querySelectorAll(".state-btn").forEach((b) => b.classList.toggle("is-active", b.dataset.state === "normal"));
      render();
    }
  });

  document.getElementById("close-drawer-btn").addEventListener("click", closeDrawer);
  document.getElementById("drawer-backdrop").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeDrawer();
      setMobileSidebar(false);
    }
  });
}

async function main() {
  updateThemeUi();
  bindEvents();

  const [workRes, metaRes] = await Promise.all([
    fetch("data/work-items.json"),
    fetch("data/people-and-clients.json"),
  ]);
  const workData = await workRes.json();
  const metaData = await metaRes.json();

  state.today = workData.today;
  state.baseItems = workData.items;
  state.people = metaData.people;
  state.clients = metaData.clients;
  state.peopleMap = new Map(metaData.people.map((p) => [p.initials, p]));

  document.getElementById("today-label").textContent = `Today: ${formatFullDate(state.today)}`;
  document.getElementById("eyebrow").textContent = `Production · ${formatFullDate(state.today)}`;

  populateFilterOptions();
  render();
}

main();
