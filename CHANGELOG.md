# Changelog

## 2.5.1 (2026-12-23)

- The board shows every agent as `AI-<name>`, so people and agents are easy to tell apart. Actor ids do not change, and `AI-<name>` in a mention, a handoff or a name field reaches that agent.
- Fixed: saving one decision no longer blanks the chart of another open question.
- README starts with the project board and a demo video. The board guide, chart list and configuration are now in `docs/`.

## 2.5.0 (2026-12-20)

**Agentic project management: a project board your AI agents and you share.** Agents plan the work as tickets, claim them, run checks and bring decisions to you. You answer in the browser. Everything lives in one JSON state file on your disk.

### Breaking

- Node.js 20+ required.
- HTTP: `MCP_CORS_ALLOWED_ORIGINS=*` stops startup. A non-local Host needs `MCP_HTTP_ALLOWED_HOSTS`.
- Existing boards: upgrade every server and watcher on a state file together.

### Added

- Project board: `render_board`, `get_board_state`, `get_board_activity`, `update_board`.
- Decisions inbox: optional flow or chart explainer, `showStatusPath`, replacement with consent, up to 2 images and a video link per answer.
- CLI: `board-recover` (`--setup`, `--restore-backup`), `board-watch`.

### Changed

- MCP TypeScript SDK v2, ext-apps 2.0.4, protocol `2026-07-28` (`2025-11-25` still accepted).
- HTTP rejects unknown Host and disallowed Origin with 403.

## 2.4.1 (2026-09-10)

- MCP SDK 1.30.0, ext-apps 1.7.5. `SECURITY.md`. npm provenance.

## 2.4.0 (2026-06-29)

- `render_flowchart`.

## 2.2.0 (2026-06-06)

- Hero, effects and typography catalogs. Dependency security fixes.

## 2.1.1 (2026-05-26)

- Chart file cleanup tools.

## 2.1.0 (2026-04-19)

- Browser preview fallback, `office-red` theme, tool annotations.

## 2.0.1 (2026-03-14)

- MCP Registry manifest.

## 2.0.0 (2026-03-11)

- Renamed to MCP Dashboards, FSL-1.1-MIT license.

## 1.1.0 (2026-02-26)

- PNG and CSV export, data refresh.

## 1.0.0 (2026-02-23)

- Initial release.
