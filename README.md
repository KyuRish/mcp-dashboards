# MCP Dashboards

<!-- mcp-name: io.github.KyuRish/mcp-dashboards -->

### See what your AI agents are doing. Approve only what they can show you.

A project board your AI agents and you share, and live charts and dashboards right inside your chat. One MCP server, running on your computer.

[![npm](https://img.shields.io/npm/v/mcp-dashboards)](https://www.npmjs.com/package/mcp-dashboards)
[![Glama Quality](https://img.shields.io/badge/Glama_Quality-A-brightgreen)](https://glama.ai/mcp/servers/@KyuRish/mcp-dashboards)
[![Glama Security](https://img.shields.io/badge/Glama_Security-A-brightgreen)](https://glama.ai/mcp/servers/@KyuRish/mcp-dashboards)
[![License: FSL-1.1-MIT](https://img.shields.io/badge/License-FSL--1.1--MIT-blue.svg)](LICENSE)

https://github.com/user-attachments/assets/a51dbf27-e5c9-4fa1-8315-65f45f0364fe

<sub>Video not playing? [Watch it here](https://github.com/KyuRish/mcp-dashboards/issues/2#issuecomment-8019124706). 58 seconds, with sound and captions.</sub>

## What you can do

- **Run several agents without losing track.** They plan, claim tickets, hand over and review each other on one board.
- **Say no to "done".** Send work back until you see the before and after.
- **Answer decisions with the facts in front of you.** A question can bring its own flowchart or chart.
- **Get charts and dashboards in the chat itself.** Your AI can talk about data. Now it can show it.
- **Click a chart to ask about it.** The point you clicked goes back to the AI as your next question.
- **Watch live numbers.** Charts can refresh themselves from an API while you talk.
- **Play a flowchart step by step.** Drag the boxes around, then send your layout back to the AI.

## Quick start

**Claude Code**

```bash
claude mcp add dashboard -- npx -y mcp-dashboards --stdio
```

**Claude Desktop and other clients** that take a JSON config:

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

Claude Desktop keeps it in `%APPDATA%\Claude\claude_desktop_config.json` on Windows and `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS.

Needs Node.js 20 or newer. Then ask:

- *"Plan the login rewrite and put it on a board"*
- *"Compare Q1 and Q2 revenue by region as a bar chart"*

> [!IMPORTANT]
> Install only [`mcp-dashboards`](https://www.npmjs.com/package/mcp-dashboards). `mcp-dashboards-shared` was malware and is not ours ([OSSF advisory MAL-2026-4296](https://github.com/ossf/malicious-packages)).

## Project board

You have three agents running in three chats. One says "done". You copy its message to the next one, and you still don't know if it works.

Put them on one board instead:

![A ticket on the project board, open for review with its before and after pictures](assets/project-board.jpg)

| Before | With the board |
|---|---|
| You carry messages between chats | Agents hand over, comment and discuss on the ticket |
| Two agents start the same work | An agent claims a ticket first, and the claim runs out if it goes quiet |
| "Done" is just a word | Every check needs proof, or a stated reason it could not be proven, before a ticket goes to review |
| Questions get lost in the scroll | Decisions wait for you in one place, with a chart or flow when it helps |
| The agent approves itself | Another AI reviews first, then you approve or send it back |

By default an agent cannot complete, delete or cancel a ticket. The server refuses it, so this does not depend on the prompt. You can change it in the board's settings.

**Start a board**

1. Ask an agent to plan something and put it on a board. It gives you a link that opens in your browser.
2. **Just looking** lets you browse. To answer and approve, [set yourself up as the owner](docs/project-board.md) once per board.
3. Give your other agents the same board with [this prompt](docs/project-board.md#give-your-ai-the-board).

The [project board guide](docs/project-board.md) covers the Project Manager role, waking idle chats, backups and recovery.

## Charts and dashboards in your chat

**Your AI can talk about data. Now it can show it.** No spreadsheet, no copying numbers out.

The AI sends your numbers. The server draws the chart from a fixed template, so the same request looks the same next time, and the AI does not write chart code. A bar chart of two quarters across four regions is a call of about 180 characters.

<p align="center">
  <img src="assets/demo.gif" width="400" alt="A dashboard inside a chat, with points clicked and sent back as a question" />
  <br>
  <a href="assets/dashboard-example.png"><img src="assets/dashboard-example.png" width="115" height="220" alt="Infrastructure dashboard" /></a>&nbsp;
  <a href="assets/chart-catalog.png"><img src="assets/chart-catalog.png" width="115" height="220" alt="Chart catalog" /></a>&nbsp;
  <a href="assets/theme-catalog.png"><img src="assets/theme-catalog.png" width="115" height="220" alt="Theme catalog" /></a>
</p>

- **26 chart types**, plus dashboards, KPI cards and tables, in 21 themes
- **Click a point** to ask the AI about it
- **Live data** from an API on a timer, with your keys kept out of the chat
- **Flowcharts** you can drag, rename and play step by step
- **Export** pictures sized for slides or A4 pages, and tables as CSV

Try *"show me the catalog"*, or see [all charts, themes and live data](docs/charts.md).

## Works in

| Client | Charts | Setup |
|---|---|---|
| Claude Desktop | In the chat | Config above |
| VS Code (GitHub Copilot) | In the chat | Same command and args |
| Goose, Postman, MCPJam | In the chat | Same command and args, or remote |
| claude.ai, ChatGPT | In the chat | [Remote server](#remote-server) |
| Claude Code | Link to your browser | Command above |

The board also opens in your browser from every local client.

### Remote server

```bash
npx mcp-dashboards
# http://127.0.0.1:3001/mcp
```

It serves MCP `2026-07-28` and accepts `2025-11-25` clients. It listens on this computer only and does not check who is calling. For remote access, put it behind an HTTPS proxy that signs people in, and set the [allowed hosts and origins](docs/configuration.md).

## What it does not do

- It does not start or run your agents. They connect to it.
- It does not know if a proof is honest. It makes agents show one, and you look at it.
- The board is for one computer. It is not a hosted team tool.
- It does not control how your client loads tools. Claude Code loads them only when needed. A client that loads all 45 up front spends about 25,000 tokens on their definitions.

## Privacy

Board and chart data stay in files on your computer, and there is no account. If your AI client uses a cloud model, that model sees what the tools return. Chart themes can load fonts from Google Fonts; `MCP_DASHBOARDS_OFFLINE=1` turns that off. Details are in [Configuration](docs/configuration.md#privacy-and-network).

<details>
<summary><strong>Contributing</strong></summary>

```bash
git clone https://github.com/KyuRish/mcp-dashboards.git
cd mcp-dashboards
npm install
npm test               # builds, then runs the backend tests
npm run typecheck:server
npm run typecheck:board
npm run test:browser   # needs PLAYWRIGHT_PYTHON (playwright==1.61.0) and PLAYWRIGHT_BROWSERS_PATH
npm run dev            # watch mode
```

</details>

## Support

If MCP Dashboards is useful to you:

[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-support-yellow?logo=buy-me-a-coffee&logoColor=white)](https://buymeacoffee.com/kyuish)
[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?logo=github)](https://github.com/sponsors/KyuRish)

Built by [Rishabh Dogra](https://www.linkedin.com/in/rishabh-dogra-cloud) - connect on LinkedIn.

## License

[FSL-1.1-MIT](LICENSE) - Free to use for any purpose except building a competing commercial product. Each version converts to MIT two years after release. For commercial licensing, contact [contact@kyuish.com](mailto:contact@kyuish.com).

### Third-party software

The bundled UI artifact (`dist/mcp-app.html`) embeds open-source libraries from the Chart.js, html2canvas-pro, Luxon, TopoJSON, and Dagre projects, distributed under MIT or ISC licenses. Full attribution and license texts are reproduced in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
