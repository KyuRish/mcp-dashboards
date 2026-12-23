# Configuration

[Back to the README](../README.md)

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
| `POLL_PRESET_<NAME>_URL` | - | Server-side preset URL for live polling. See [Live Polling](charts.md#live-polling). |
| `POLL_PRESET_<NAME>_HEADERS` | - | Auth headers (JSON object) for the matching preset URL. |

### What's on disk

Chart HTML files are written to `<system temp>/mcp-dashboards/` and auto-deleted after 7 days. The chart's built-in download button (PNG / PPT / A4) is the recommended way to save anything permanently. A project board keeps its current state in the `stateFile` you named, older activity beside it (`board-state.history.jsonl` for `board-state.json`), and proof pictures in a sibling `media` folder. Keep the board directory, including the archive and recovery copies, out of git. If you move the board, keep these files together. Next to the charts sits `boards.json`, the list of open boards (board id, state file path, the page's access token, and the version and local port of the session that opened it) that lets every session serve the same link, and `board-watch` keeps a lock file and the list of messages it has woken a chat for in `mcp-dashboards-watch/`.

Ask your AI to *"list chart files"* or *"delete chart files older than 1 day"* anytime - invokes `list_chart_files` / `delete_chart_files`.

## Browser links

Every chart response also includes a clickable link to the same interactive chart in your browser:
- `http://localhost:PORT/chart/{id}` - the clickable link in chat. Backed by a tiny same-machine HTTP server bound to 127.0.0.1, lazy-started on the first preview request.
- `file:///.../chart-{id}.html` - the persistent shareable artifact. Same HTML bytes, written to disk so you can email, archive, or open it after the server has shut down.

## Privacy and network

The server processes and stores board data locally. If your AI client uses a cloud model, the client can send the board data returned by a tool to that model provider.

External data fetches through `render_from_url` and `poll_http` need a URL or preset supplied to the tool. Both refuse to fetch private, loopback, or link-local addresses (your `192.168.*` network, AWS metadata at `169.254.169.254`, etc.) so a prompt-injected AI can't quietly reach internal services. They also throttle per hostname so a runaway loop won't get your IP banned from a real API.

Credentials in env var presets never leave your machine. The browser preview server and the optional HTTP transport both bind to `127.0.0.1` by default and are not reachable from other devices. Chart HTML files live in your system temp folder and auto-delete after 7 days. The board's current state and its activity archive are separate local files, and the board page talks only to the loopback preview server, guarded by a per-board token, a same-origin check and a Host check against DNS rebinding. Themed fonts come from Google Fonts unless you go offline; that request carries no chart data.
