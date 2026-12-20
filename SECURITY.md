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

## Streamable HTTP deployment

- `/mcp` binds to loopback by default. It rejects unrecognized Host names and disallowed browser Origins with HTTP 403 before processing a request.
- Host and Origin allowlists are not authentication. Use an authenticating HTTPS proxy for remote access, and make the backend unreachable except by that proxy. Only add explicit Host names and browser Origins you trust. Do not expose the separate local board preview to the public Internet.

## AI Project Manager authority

- Only a person with admin rights on a board can appoint a Project Manager, on the board page, after matching the appointment reference shown in the requesting chat.
- The appointment is bound to the local stdio MCP connection that requested it (a random secret created when that server process starts) and to that one board. The secret never enters the board file, the chat, tool replies, URLs or browser storage; the board keeps only a derived grant. An AI that only claims the same actor name gets no authority.
- Every chat that uses the same MCP connection shares that connection's authority. Give the Project Manager its own connection if only one chat should have it. HTTP and embedded connections cannot request the role.
- When that server restarts, the appointment stops working until a person appoints again. A person can revoke it at any time, also on a closed board, and restoring a board from its recovery copy always clears it.
- The role covers routine coordination only. Completing, approving or reviewing work, policy, roles, visibility and hidden tickets stay with people.
- This protects against an agent acting beyond what you granted through the board. It does not protect against someone who can already edit the board file on your machine.

## Reporting a vulnerability

Open a private security advisory on GitHub (Security tab, "Report a vulnerability") or email contact@kyuish.com. Please do not open public issues for security reports.
