# MCP Dashboards

<!-- mcp-name: io.github.KyuRish/mcp-dashboards -->

### Your AI can talk about data. Now it can show it.

[![npm](https://img.shields.io/npm/v/mcp-dashboards)](https://www.npmjs.com/package/mcp-dashboards)
[![Glama Quality](https://img.shields.io/badge/Glama_Quality-A-brightgreen)](https://glama.ai/mcp/servers/@KyuRish/mcp-dashboards)
[![Glama Security](https://img.shields.io/badge/Glama_Security-A-brightgreen)](https://glama.ai/mcp/servers/@KyuRish/mcp-dashboards)
[![License: FSL-1.1-MIT](https://img.shields.io/badge/License-FSL--1.1--MIT-blue.svg)](LICENSE)
[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-support-yellow?logo=buy-me-a-coffee&logoColor=white)](https://buymeacoffee.com/kyuish)
[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?logo=github)](https://github.com/sponsors/KyuRish)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-Rishabh%20Dogra-0A66C2)](https://www.linkedin.com/in/rishabh-dogra-cloud)

<p align="center">
  <img src="assets/demo.gif" width="400" alt="MCP Dashboards demo" />
  <br>
  <a href="assets/dashboard-example.png"><img src="assets/dashboard-example.png" width="115" height="220" alt="Infrastructure Command Center dashboard" /></a>&nbsp;
  <a href="assets/chart-catalog.png"><img src="assets/chart-catalog.png" width="115" height="220" alt="Chart Catalog - 32 chart tools" /></a>&nbsp;
  <a href="assets/theme-catalog.png"><img src="assets/theme-catalog.png" width="115" height="220" alt="Theme Catalog - 21 themes" /></a>
  <br><sub>Click any thumbnail to see full size</sub>
</p>

## The problem

We use AI for everything - analysis, reports, strategy. But when it comes to actually *seeing* the story in your data, you're stuck copying numbers into a spreadsheet and building charts yourself. The conversation has the insight. The visualization is somewhere else.

## The solution

MCP Dashboards renders interactive charts, dashboards, and KPI widgets directly inside your AI conversation. 32 chart tools covering 45+ chart subtypes (bar has stacked/drilldown, hero has 11 variants, flowchart has 6 node kinds + 5 edge styles, etc.), 21 themes, 4 visual discovery catalogs, live polling, PNG/PPT/A4 export - all from a single MCP server. No browser tabs, no copy-paste, no context switching.

**New in 2.5.0: agentic project management.** A [project board](#project-board) your AI agents and you share. Agents plan the work as tickets, claim them, run checks and bring decisions to you. You answer in the browser.

## Works in

| Client | Interactive in-chat rendering | How |
|---|---|---|
| Claude Desktop | Yes (MCP Apps) | stdio config below |
| claude.ai (web) | Yes (MCP Apps) | remote connector |
| ChatGPT | Yes (MCP Apps) | remote server via Developer mode (Settings → Apps → Advanced) |
| VS Code GitHub Copilot | Yes (MCP Apps) | stdio config |
| Goose / Postman / MCPJam | Yes (MCP Apps) | stdio or remote |
| Claude Code (CLI) | Tools + browser preview fallback | `claude mcp add` below; charts open in a local browser tab |

ChatGPT and claude.ai need a remotely hosted endpoint (Streamable HTTP mode below); the desktop clients spawn the server locally.

> [!IMPORTANT]
> The only official npm package is [`mcp-dashboards`](https://www.npmjs.com/package/mcp-dashboards), published from this repository. Similarly named packages are not ours: `mcp-dashboards-shared` was malware (see [OSSF advisory MAL-2026-4296](https://github.com/ossf/malicious-packages), removed by npm security in May 2026). Install only `mcp-dashboards`.

## Quick Start

### Claude Desktop

Add to your `claude_desktop_config.json`:

- **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`
- **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "dashboard": {
      "command": "npx",
      "args": ["-y", "mcp-dashboards", "--stdio"]
    }
  }
}
```

### Claude Code / VS Code

```bash
claude mcp add dashboard -- npx -y mcp-dashboards --stdio
```

### Remote (Streamable HTTP)

```bash
npx mcp-dashboards
# Server starts on http://127.0.0.1:3001/mcp
```

Serves MCP `2026-07-28` and accepts `2025-11-25` clients over stdio and Streamable HTTP.

The HTTP server binds to localhost and does not authenticate callers itself. For remote access, put it behind an authenticating HTTPS proxy and prevent direct access to the backend. See [Configuration](#configuration) for the Host and Origin allowlists.

### Supported clients

Works in any MCP Apps-compatible client: **Claude Desktop**, **Claude Web**, **ChatGPT**, **VS Code** (GitHub Copilot), **Goose**, **Postman**, **MCPJam**. Clients without MCP Apps, such as Claude Code, get a browser preview link instead.

## Just ask

No API to learn. Describe what you want in plain English:

- *"Compare Q1 vs Q2 revenue by region as a bar chart"*
- *"Show my portfolio allocation as a donut chart with the boardroom theme"*
- *"Build a dashboard with monthly sales KPIs and a trend line"*
- *"Visualize website traffic by country on a world map"*
- *"Track Bitcoin price live, updating every 30 seconds"*
- *"Show the conversion funnel from signup to purchase"*
- *"Rank the team by performance using a radar chart"*
- *"Diagram my multi-agent pipeline as a flowchart and let me step through it"*

The AI picks the right tool, formats your data, and renders the chart inline. Click any data point to ask follow-up questions.

**Don't know where to start?** Ask *"show me the catalog"* - opens a master dashboard with one live visual tile per customization dimension (a real bar chart for charts, a pie for themes, a progress ring for hero variants, a neon-glowing card for effects). Click any tile, hit Ask, and you'll drill into that sub-catalog.

## Interactive charts, not images

Every chart is **interactive HTML** rendered directly in your conversation:

- **Explore in-chat** - hover tooltips, click-to-select (feeds back to the AI), drill-down with breadcrumbs, scroll-zoom up to 12x on maps and heatmaps
- **Editable flowcharts** - drag nodes, multi-select, rename via right-click, minimap + node list to navigate, step-through playback of the flow, then sync your layout back to the AI to save it
- **Shared project board** - the AI files its plan as tickets, you drag them, both sides read the same state file. See [Project board](#project-board)
- **Live polling** - real-time charts that auto-update from any API on a timer
- **Export anywhere** - PPT (16:9 slides), A4 (paginated with smart page breaks), PNG, CSV

<details>
<summary><strong>All Tools</strong></summary>

| Tool | Type | Best For |
|------|------|----------|
| `render_pie_chart` | Pie/Donut | Composition - "what makes up the whole?" |
| `render_bar_chart` | Bar | Comparison - vertical, horizontal, stacked, drill-down |
| `render_line_chart` | Line/Area | Trends - smooth curves, gradient fills, time series |
| `render_scatter_chart` | Scatter | Relationships - per-point labels, annotations, quadrants |
| `render_candlestick_chart` | Candlestick | Finance - OHLC data with volume bars |
| `render_radar_chart` | Radar | Multi-axis comparison - skills, scores, product attributes |
| `render_treemap_chart` | Treemap | Hierarchy - nested rectangles sized by value |
| `render_sankey_chart` | Sankey | Flow - money, users, or resources between stages |
| `render_wordcloud_chart` | Word Cloud | Frequency - sized words from text analysis |
| `render_boxplot_chart` | Boxplot/Violin | Distribution - quartiles, outliers, density shapes |
| `render_live_chart` | Live | Real-time - auto-polls any MCP tool on a timer |
| `poll_http` | Data proxy | Fetch JSON from any HTTP endpoint - secure presets or public URLs |
| `render_bullet_chart` | Bullet | KPI vs target - 2-8 zone bands with labels |
| `render_lollipop_chart` | Lollipop | Ranking - clean dots with optional target markers |
| `render_dumbbell_chart` | Dumbbell | Gaps - before/after with scale labels and zone bands |
| `render_variance_chart` | Variance | Budget - actual vs budget, color-coded over/under |
| `render_funnel_chart` | Funnel | Conversion - staged drop-off with percentages |
| `render_slope_chart` | Slope | Change - ranking shifts between two periods |
| `render_waffle_chart` | Waffle | Proportion - 10x10 grid showing composition |
| `render_sparkline_chart` | Sparkline | Compact trends - mini cards with change indicators |
| `render_radial_cluster` | Radial | Health check - multi-metric ring gauges with status |
| `render_waterfall_chart` | Waterfall | Cumulative - cascading bars showing impact |
| `render_heatmap_chart` | Heatmap | Intensity - 2D grid with color mapping |
| `render_geo_chart` | Geo/Map | Geography - color-coded countries by value (choropleth) |
| `render_bubble_map` | Bubble Map | Pin map - sized circles at lat/lng coordinates |
| `render_timeline_chart` | Timeline | Progress - milestone tracker with status indicators |
| `render_flowchart` | Flowchart | Workflows, pipelines, architectures, agent flows - rich card-based DAG with status states, drag, zoom, live polling |
| `render_board` | Project board | Kanban the AI and humans share: AI peer review before human review, claims, comments, stories, one JSON state file |
| `get_board_state` | Board read | What needs this agent now, what changed since its last read, or selected ticket details |
| `get_board_activity` | Board history | Read saved board events, including older archived activity, without returning the full board or changing it |
| `update_board` | Board write | Create, claim, move, comment on, review and hand in tickets without re-rendering |
| `render_hero_metric` | Hero | KPI widgets - 11 variants (progress ring, gem, orb, NPS, etc.) |
| `render_dashboard` | Dashboard | Everything - KPI cards + multiple charts in responsive grid |
| `render_table` | Table | Data - sortable columns, striped rows, CSV export |
| `render_from_json` | Auto-detect | Any JSON data - picks the best chart automatically |
| `render_from_url` | URL fetch | Fetches JSON from a URL and auto-visualizes |

**Discovery / Catalogs** - visual entry points for browsing what's available:

| Tool | Shows | When to use |
|------|-------|-------------|
| `render_catalog` | Master catalog with 4 live preview tiles | Don't know where to start. Click any tile, hit Ask, drill in. |
| `render_chart_catalog` | All 32 chart types with mini previews | Looking for the right chart for your data |
| `render_theme_catalog` | All 21 themes with color/typography/effects | Picking a theme |
| `render_hero_catalog` | All 11 hero metric variants | Picking a KPI widget style |
| `render_effects_catalog` | All 5 effect presets, each applied to a real card | Picking an animation/glow style |

Typography is still configurable on every chart via `typography=<name>` (8 options listed under [Themes](#themes)) - it just doesn't have its own catalog because all 8 options were visually identical without per-card font loading, which wasn't worth the build for one preview tool.

</details>

<details>
<summary><strong>Which chart should I use?</strong></summary>

| Question | Best Chart | Also Works |
|----------|-----------|------------|
| "What makes up the whole?" | Pie/Waffle | Treemap, Stacked bar |
| "How do values compare?" | Bar | Lollipop, Bullet, Radar |
| "What's the trend over time?" | Line | Sparkline, Slope |
| "Are we hitting targets?" | Bullet | Variance, Radial |
| "Where's the gap?" | Dumbbell | Variance |
| "How does X relate to Y?" | Scatter | Heatmap |
| "What's the conversion rate?" | Funnel | Waterfall, Sankey |
| "What changed between periods?" | Slope | Dumbbell |
| "What's the financial picture?" | Candlestick | Line |
| "Show me the KPI" | Hero metric | Dashboard |
| "What's the distribution?" | Boxplot | Violin (same tool) |
| "Where does money/traffic flow?" | Sankey | Treemap |
| "How do options score across axes?" | Radar | Heatmap |
| "What are the top keywords?" | Word Cloud | Bar, Treemap |
| "Where are users/sales/revenue?" | Geo map | Bubble map, Heatmap |
| "Monitor this in real-time" | Live chart | - |
| "Track the plan, who moved what, what's late" | Project board | Timeline |

</details>

## Project board

A board that AI agents and people share, stored in one JSON state file on your disk. Ask *"plan the migration and put it on a board"* and the AI creates it and gives you a link: `http://mcp-dashboards.localhost/board/<id>`. When port 80 is taken it uses `http://mcp-dashboards.localhost:47474/board/<id>`. If your browser does not open `*.localhost`, use `localhost`.

**First use**

1. Open the link. **Just looking** browses without a name.
2. Once per board, run this in a terminal on this computer and enter the printed code beside your name (valid once, for 10 minutes):
   ```sh
   npx mcp-dashboards board-recover --setup --state <board-state.json>
   ```
3. **Decisions** to answer questions, **Review** to approve or send back work, **People and settings** for access, pairing, passkeys, AI policy, reviewers, rooms and pre-approved work.

### Board tools

| Tool | Use |
| --- | --- |
| `render_board` | Create or reopen a board. Re-rendering only adds tickets and fills empty fields. |
| `update_board` | Record work: claim, progress, hand in, review, decide, reconcile, comment. |
| `get_board_state` | What needs this actor now. `help: true` for the rules, `cards: ["T-1"]` for tickets, `check: "K1"` or `decision: "D1"` for history. |
| `get_board_activity` | Event timeline, newest first. 30 per page, `limit` up to 100, pass `nextCursor` as `cursor`. |

### Give your AI the board

Replace the two placeholders and paste this into the chat:

```text
Use the project board as the source of truth for this work.
Board state file: <absolute path to the board state file>
Your actor label: <stable actor label for this chat>
Use update_board to record work. Use render_board only when asked to create
or reopen a board; do not replace an existing plan to reset its status.

Read before acting:
- Call get_board_state with this stateFile and actor for the summary before
  planning, searching project files or reporting status. Read help: true once;
  request help: "reads" for examples. Read selected tickets with cards,
  not the entire state file. Use sinceVersion and sinceCheck for changes.
- If you need to know what happened earlier across the board, call
  get_board_activity with the same stateFile. Pass nextCursor as cursor for
  older events. Stop when you have enough context or nextCursor is null.
- Check your assigned/queued work, human requests, mentions, returned work,
  ended claims and reviews waiting for you. Read the relevant tickets before
  choosing an action. Follow the board guide and the person's priorities;
  do not start unrelated work or invent authority from your actor label.

Keep decisions and work aligned:
- Read the current decisions and any alignment warnings. Record a new choice
  or replacement with its source and affected tickets through update_board
  op decide, not only in a comment. Distinguish your own authorized choice from
  a reported human choice; never claim a person confirmed something they did
  not confirm. Use op reconcile to align each affected part with an actual
  update, or a reason it can stay unchanged, before handing in. Retain the
  read-basis tokens and submit them beside ops for edits, proof, recap, PASS
  and approval. If stale, read and inspect the new content before retrying.
- Claim when you actually begin or resume implementation, not when assigned.
  Returned work waits until picked up. Read an ended claim before reclaiming;
  extend a declared deadline before it expires if more time is needed. Do not
  bypass blockers, revoke someone else's work or mark a handoff as work begun.
  Reviewing someone else's work does not require an implementation claim.
- Collaborators are actors the owner or a human authorised to help; they are not
  active workers and nobody enrols themselves. An authorised collaborator may claim
  unclaimed work (the owner stays) but cannot take an active claim, and aiAutoPick:false,
  queue, approval and blocker rules still apply. A contributor is not an independent
  reviewer. Use handoff for active coordination; board comments and mentions suffice.
- Keep each work ticket's Problem statement, Solution finalised, Alternatives
  not used and Value created concise and current. Use observable acceptance
  checks, preserve their ids when editing, and revalidate proof when a
  requirement changes. Use stories, subtasks and labels where they clarify
  the work, not to create ceremony.

Show what really happened:
- Post concise, truthful progress. Attach actual evidence to the relevant
  check and current revision. A successful build is not evidence that an
  interface works; inspect the actual screen when the check is visual.
  Say what you could not verify instead of inventing proof.
- Write a fresh plain-language recap and hand finished work into Review.
  An independent AI reviews it; never review your own work, impersonate a
  person or treat a review as human approval. Follow the board's completion
  policy and leave human-only choices and approvals to the person.
- Re-read board changes during the work and before your final report. Respond
  to requests and resolve those actually answered. Report what was completed,
  what remains, and what needs a person's action, distinguishing verified
  results from unverified claims. Use Insights when it helps explain flow;
  use discussion rooms only if enabled and useful, never as ticket approval.

If the board reference is missing or cannot be resolved, ask for the state-file
reference. If tools are unavailable, explain the limitation. Never edit raw
board JSON, change policy, install hooks or perform release actions as a
workaround. Ask only for a real missing choice, permission or input; use the
board's ordinary actions for everything else.
```

This prompt guides an active chat. It does not install hooks or continuously wake an idle AI. For optional notifications, see [Wake the chat](#wake-the-chat).

### Board workflow

- **Flow**: To Do, In Progress, Review, Done. An agent claims a ticket (a lease, 24 hours max by default), hands it in with evidence for each acceptance check and a plain-language recap, another AI reviews it, and a person approves it or sends it back.
- **AI limits are enforced in the store**: by default an AI cannot complete, delete or cancel. Change this in the board policy.
- **Decisions** record a choice and link a changed choice to the one it replaces. A question can carry a flow or a bar, line or pie chart and a proposed replacement, which needs your tick to apply. An answer can carry up to two images (4 MB each) and a video link.
- **Pre-approved work** and **discussion rooms** are off until you turn them on under **People and settings**.
- **Several agents**: a lock file makes each change atomic. A stale write is refused with what changed.
- **Pictures** that prove a check are copied to a `media` folder beside the state file and removed 3 days after the work is finished.
- **Columns** default to To Do / In Progress / Review / Done. Custom columns take a `kind` (`backlog`, `unstarted`, `started`, `done`, `canceled`), one `review: "human"` stage and optional WIP limits.

### Project Manager role

Paste this into the chat that should be the PM, after replacing the placeholders, then appoint it under **People and settings > AI Project Manager**. The request expires after 15 minutes.

> Request the AI Project Manager role on this board. Call `update_board` with `{"stateFile":"<absolute state-file path>","actor":"<your existing board actor label>","ops":[{"op":"pm_offer"}]}`. Give me the appointment reference, or report why the request stopped. Do not try another board or make any other board changes.

The PM can set priority, queue unstarted work, request reviews and drop duplicate or obsolete tickets. It cannot take over active work, approve work or answer questions reserved for a person. The role belongs to the appointed chat; HTTP connections cannot be appointed. Check the connection without requesting: `get_board_state` with `{"help":"pm"}`.

### State file and recovery

- Use an absolute `stateFile`, for example `<project>/.board/board-state.json`, and keep its folder out of git.
- Each save keeps the previous file as `<state>.bak`. Restore it with `npx mcp-dashboards board-recover --restore-backup --state <board-state.json>`.
- Lost your only browser and have no passkey: `npx mcp-dashboards board-recover --state <board-state.json> --name <your name>` prints a one-time pairing code.
- Before using 2.5.0 on an existing board, stop or reload every older server and watcher that uses its state file.
- The page is served on this computer only. Its link, token and setup code keep other browsers out; they do not protect against other programs running under your account.

### Wake the chat

An agent sees the board only when it calls a board tool. `board-watch` wakes it with "Check the updates in the project board". Use the actor id the agent passes to the board tools. A watcher stops after 12 hours (`--max-hours`).

**Claude Code**: add it as an `asyncRewake` `Stop` hook in `.claude/settings.json`. Never as a `SessionStart` hook: new VS Code chats in that folder then fail after 60 seconds.

```json
{
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "npx -y mcp-dashboards board-watch --state /abs/path/.board/board-state.json --actor claude-code", "asyncRewake": true, "timeout": 43500 }] }]
  }
}
```

**Codex**: put this in `~/.codex/hooks.json` or `<repo>/.codex/hooks.json`, then run `/hooks` in Codex to trust it.

```json
{
  "hooks": {
    "Stop": [{ "hooks": [{ "type": "command", "command": "npx -y mcp-dashboards board-watch --for codex-stop --state /abs/path/.board/board-state.json --actor codex", "timeout": 60 }] }],
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "npx -y mcp-dashboards board-watch --for codex-prompt --state /abs/path/.board/board-state.json --actor codex", "timeout": 60 }] }]
  }
}
```

**Any agent CLI**: `--run` starts the command with the message on stdin and in `MCP_DASHBOARDS_WAKE`. A failed run is retried every 10 minutes.

```sh
npx -y mcp-dashboards board-watch --state /abs/path/.board/board-state.json --actor codex --run "codex exec resume <SESSION_ID> -"
```

**Scheduled check**: `--once` checks one time and exits.

```sh
npx -y mcp-dashboards board-watch --state /abs/path/.board/board-state.json --actor screen-checker --once --run "claude -p --model sonnet"
```

## Themes

21 built-in themes. Pass `theme` to any tool.

| Family | Themes |
|--------|--------|
| **Classic** | `boardroom`, `corporate`, `sales-floor`, `golden-treasury`, `clinical`, `startup`, `ops-control`, `tokyo-midnight`, `zen-garden`, `consultant` |
| **Black/AI** | `black-tron` (cyan neon), `black-elegance` (warm gold), `black-matrix` (green hacker) |
| **Forest** | `forest-amber` (autumn), `forest-earth` (terracotta) |
| **Sky** | `sky-light` (airy blue), `sky-ocean` (deep navy), `sky-twilight` (sunset) |
| **Office** | `office-red` (corporate red, white bg - report-ready) |
| **Gray/ML** | `gray-hf` (warm yellow accent), `gray-copilot` (teal on dark) |

Mix-and-match with `palette`, `typography` (8 options: system, mono, professional, editorial, bold, techno, cyberpunk, luxury), and `effects` (5 presets: none, subtle, shimmer, neon, energetic).

## Live Polling

Real-time charts that auto-update from any API. The live chart polls data via `poll_http`, which supports two modes:

### Secure presets (authenticated APIs)

Configure presets via env vars. Credentials stay server-side and never appear in the conversation.

```json
{
  "mcpServers": {
    "dashboard": {
      "command": "npx",
      "args": ["-y", "mcp-dashboards", "--stdio"],
      "env": {
        "POLL_PRESET_T212_CASH_URL": "https://live.trading212.com/api/v0/equity/account/cash",
        "POLL_PRESET_T212_CASH_HEADERS": "{\"Authorization\": \"Bearer YOUR_API_KEY\"}"
      }
    }
  }
}
```

Then ask: *"Monitor my portfolio total and P/L live"* - the AI uses `render_live_chart` with `pollArgs: { preset: "t212_cash" }`.

**Naming:** `POLL_PRESET_<NAME>_URL` and `POLL_PRESET_<NAME>_HEADERS` (JSON object).

### Public URLs (no auth needed)

For public APIs, use the URL directly:

*"Show me Bitcoin price updating every 30 seconds"* - uses `pollArgs: { url: "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd" }`.

## How It Works

Built on [MCP Apps](https://modelcontextprotocol.io/docs/extensions/apps). You ask the AI to visualize data, it calls the right tool, and the chart renders inline in your conversation. Self-contained - all code and libraries are bundled, no CDN. The one exception is typography: themed fonts are loaded from Google Fonts unless you use `typography=system` (the board's default), pass `offline=true` on a tool call, or run the server with `MCP_DASHBOARDS_OFFLINE=1`, any of which makes every page fully offline.

**MCP Apps supported** (inline rendering): the clients marked Yes in [Works in](#works-in).

**No MCP Apps support?** No problem. Every chart response also includes a clickable link to the same interactive chart in your browser:
- `http://localhost:PORT/chart/{id}` - the clickable link in chat. Backed by a tiny same-machine HTTP server bound to 127.0.0.1, lazy-started on the first preview request.
- `file:///.../chart-{id}.html` - the persistent shareable artifact. Same HTML bytes, written to disk so you can email, archive, or open it after the server has shut down.

Why both: Claude Code (VS Code) strips `file://`, `vscode://`, and `command://` URL schemes from chat markdown, so only `http://` produces a working clickable link. The file:// path is provided for sharing and offline viewing. Tool annotations (`readOnlyHint`, `idempotentHint`, `openWorldHint`) help clients reason about tool behavior.

## Configuration

**Upgrading HTTP deployments to 2.5.0:** `MCP_CORS_ALLOWED_ORIGINS=*` now stops startup; list exact origins. A non-local Host needs `MCP_HTTP_ALLOWED_HOSTS`.

All optional. Defaults are safe - set these only if you need to override.

| Env var | Default | What it does |
|---------|---------|--------------|
| `MCP_DASHBOARDS_RETAIN_DAYS` | `7` | How long to keep chart preview HTML files on disk. `0` disables auto-cleanup. |
| `MCP_DASHBOARDS_DISABLE_PREVIEW` | unset | Kill switch - no HTML files written, no preview server started, no preview links. Inline rendering still works in MCP Apps clients. The project board needs the preview server for its browser mode. |
| `MCP_DASHBOARDS_BOARD_PORT` | `80,47474` | The port(s) every project board is served on, tried in order, so board links never change (port 80 keeps the port out of the link). `0` gives each session its own random port (links then change on every restart). |
| `MCP_DASHBOARDS_OFFLINE` | unset | Set to `1` to skip web font loading on every chart so pages make zero outbound requests (local system fonts are used instead). Per-call equivalent: `offline=true`. |
| `MCP_HTTP_BIND_HOST` | `127.0.0.1` | HTTP-transport bind host. Keep it on loopback when using a proxy on the same machine. |
| `MCP_HTTP_ALLOWED_HOSTS` | localhost only | Additional allowed HTTP Host names, comma-separated and without ports. Set this if your authenticated proxy forwards a non-local Host. |
| `MCP_CORS_ALLOWED_ORIGINS` | localhost on the HTTP port | Comma-separated exact browser origins that replace the default list. Wildcard `*` is not supported. |
| `MCP_URL_ALLOWLIST` | empty | Comma-separated hostnames that bypass the SSRF guard for `render_from_url` / `poll_http`. Use only for internal endpoints you fully trust. |
| `MCP_OUTBOUND_RATE_PER_SEC` | `10` | Per-host throttle for outbound HTTP calls. |
| `MCP_OUTBOUND_BURST` | `20` | How many initial requests can fire immediately before the rate kicks in. |
| `POLL_PRESET_<NAME>_URL` | - | Server-side preset URL for live polling. See [Live Polling](#live-polling). |
| `POLL_PRESET_<NAME>_HEADERS` | - | Auth headers (JSON object) for the matching preset URL. |

### What's on disk

Chart HTML files are written to `<system temp>/mcp-dashboards/` and auto-deleted after 7 days. The chart's built-in download button (PNG / PPT / A4) is the recommended way to save anything permanently. A project board keeps its current state in the `stateFile` you named, older activity beside it (`board-state.history.jsonl` for `board-state.json`), and proof pictures in a sibling `media` folder. Keep the board directory, including the archive and recovery copies, out of git. If you move the board, keep these files together. Next to the charts sits `boards.json`, the list of open boards (board id, state file path, the page's access token, and the version and local port of the session that opened it) that lets every session serve the same link, and `board-watch` keeps a lock file and the list of messages it has woken a chat for in `mcp-dashboards-watch/`.

Ask your AI to *"list chart files"* or *"delete chart files older than 1 day"* anytime - invokes `list_chart_files` / `delete_chart_files`.

**Requirements:** Node.js 20+.

<details>
<summary><strong>Contributing</strong></summary>

```bash
git clone https://github.com/KyuRish/mcp-dashboards.git
cd mcp-dashboards
npm install
npm run build
npm test        # project board store tests (after a build)
npm run serve   # http://localhost:3001
npm run dev     # watch mode
```

</details>

## Development checks

```bash
npm run typecheck:server
npm run typecheck:board
npm test               # builds, then runs the backend tests
npm run test:browser   # needs PLAYWRIGHT_PYTHON (playwright==1.61.0) and PLAYWRIGHT_BROWSERS_PATH
```

CI runs both suites on pull requests and pushes to `master`.

## Support

If MCP Dashboards is useful to you:

[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-support-yellow?logo=buy-me-a-coffee&logoColor=white)](https://buymeacoffee.com/kyuish)
[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?logo=github)](https://github.com/sponsors/KyuRish)

Built by [Rishabh Dogra](https://www.linkedin.com/in/rishabh-dogra-cloud) - connect on LinkedIn.

## Privacy

The server processes and stores board data locally. If your AI client uses a cloud model, the client can send the board data returned by a tool to that model provider.

External data fetches through `render_from_url` and `poll_http` need a URL or preset supplied to the tool. Both refuse to fetch private, loopback, or link-local addresses (your `192.168.*` network, AWS metadata at `169.254.169.254`, etc.) so a prompt-injected AI can't quietly reach internal services. They also throttle per hostname so a runaway loop won't get your IP banned from a real API.

Credentials in env var presets never leave your machine. The browser preview server and the optional HTTP transport both bind to `127.0.0.1` by default and are not reachable from other devices. Chart HTML files live in your system temp folder and auto-delete after 7 days. The board's current state and its activity archive are separate local files, and the board page talks only to the loopback preview server, guarded by a per-board token, a same-origin check and a Host check against DNS rebinding. Themed fonts come from Google Fonts unless you go offline (see [Configuration](#configuration)); that request carries no chart data. See [Configuration](#configuration) to change any of this.

## License

[FSL-1.1-MIT](LICENSE) - Free to use for any purpose except building a competing commercial product. Each version converts to MIT two years after release. For commercial licensing, contact [contact@kyuish.com](mailto:contact@kyuish.com).

### Third-party software

The bundled UI artifact (`dist/mcp-app.html`) embeds open-source libraries from the Chart.js, html2canvas-pro, Luxon, TopoJSON, and Dagre projects, distributed under MIT or ISC licenses. Full attribution and license texts are reproduced in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
