# Frontend assignment: "What do I do first?"

This repo is a redesigned **All work** screen for a production studio's work tracker (`50` jobs across `5` clients). The original flat table gave every job equal visual weight, causing late and blocked work to hide among completed and future tasks.

## The 3 Questions at 10 AM

When someone opens **All work** at 10:00 AM, they want these 3 questions answered in **under 5 seconds**:

1. **What is overdue or blocked right now that needs immediate attention?**
   - Answered immediately by the **Needs Attention** KPI card and the top **Needs Attention Now** group (overdue and blocked items sorted by severity and priority, with relative overdue badges like `3d late` and distinct `Blocked` indicators).
2. **What am I (or my team) supposed to work on today and this week?**
   - Answered by the **Due Today** KPI card + section, followed by **Upcoming & In Progress** sorted chronologically, with instant **Owner** and **Client** filters.
3. **What is waiting on a client vs. moving forward, and which client has the most risk?**
   - Answered by the **Waiting on Client** KPI card + section, plus live per-client active/alert counts in the sidebar so you can spot which client needs a follow-up immediately.

## What Was Removed, Grouped, and Moved (and Why)

- **Grouped by urgency instead of a flat 50-row table:**
  - **Needs Attention Now** (overdue or blocked) sits at the very top, expanded by default.
  - **Due Today** sits second so today's deadlines are never buried.
  - **Waiting on Client** (`client_review` items not already overdue) separates external bottlenecks from internal work.
  - **Upcoming & In Progress** holds future `in_progress` and `todo` work in chronological order.
  - **Completed** (`done` items) is **collapsed by default** at the bottom so finished jobs don't dilute focus, while remaining 1 click away.
- **Condensed & moved behind a click:**
  - Merged `Client` and `Brand` into a single secondary metadata line (`Sunrise Foods · Sunrise Chai`) instead of two wide columns.
  - Kept `Owners` as compact initials on the row (with tooltips) and moved full owner names, roles (from `data/people-and-clients.json`), full due date, and job ID details into a slide-over **Job Detail Drawer** on click.
  - Removed non-functional placeholder sidebar links (`Admin`, `Hiring`) and turned the sidebar into real **Views** and **Client** filters with live counts.

## Run it

No install needed. From this folder:

```bash
python3 -m http.server 8000
# or: npx serve .
```

Then open `http://localhost:8000`.

## States & Features

- **Real data + working filters:** Reads `data/work-items.json` and `data/people-and-clients.json`, with live search, client, owner, status, priority, and quick-triage KPI filters.
- **3 Data States:** Switchable directly from the header (`Normal · 50`, `Empty · 0`, `Overloaded · 5x / 250`).
- **Light & Dark themes:** Respects system preference and includes a persistent theme toggle.
- **Responsive:** Works on laptop and mobile screens (drawer navigation, 2x2 KPI strip, card layout on small screens).

## AI Tools Note

Built with assistance from **Antigravity (Gemini)** for UI architecture, responsive CSS token design (light/dark themes), state/filter logic, and browser verification. All design decisions, grouping rules, and data mappings were reviewed and verified against the studio dataset.
