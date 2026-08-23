# Security

## Official distribution

The only official distribution channels for MCP Dashboards are:

- npm: [`mcp-dashboards`](https://www.npmjs.com/package/mcp-dashboards)
- GitHub: [KyuRish/mcp-dashboards](https://github.com/KyuRish/mcp-dashboards)
- MCP Registry: `io.github.KyuRish/mcp-dashboards`

Any other package name is not ours. The npm package `mcp-dashboards-shared` was a malicious typosquat (OSSF advisory MAL-2026-4296) and was removed by npm security in May 2026.

## Design properties

- The server runs entirely on your machine; it makes no outbound calls except the ones you configure (live-poll endpoints you point it at).
- Credentials for polled endpoints live in server-side environment variable presets and never enter the chat, the model, or the rendered UI.
- No telemetry, no accounts, no data collection.

## Reporting a vulnerability

Open a private security advisory on GitHub (Security tab, "Report a vulnerability") or email contact@kyuish.com. Please do not open public issues for security reports.
