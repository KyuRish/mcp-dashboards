// Browser test harness: with `--serve` it builds fixture boards under .qa/, starts an isolated board server and a loopback bridge, and prints one JSON line; without it, exits at once.
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (!process.argv.includes("--serve")) process.exit(0);

const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const store = await import(new URL("../../dist/board/board-store.js", import.meta.url).href);
const { applyOps, createBoard, loadBoard, saveBoard, withBoardFile } = store;
const access = await import(new URL("../../dist/board/board-access.js", import.meta.url).href);

const area = path.join(root, ".qa", "ui-quality");
await fs.mkdir(area, { recursive: true });
const tmp = await fs.mkdtemp(path.join(area, "harness-"));

const HOUR = 3_600_000;
const ago = (h) => new Date(Date.now() - h * HOUR).toISOString();
const A = (actor, session) => ({ actor, actorKind: "ai", ...(session ? { session } : {}) });
const sections = (problem, solution) => ({ problem, solution, alternatives: "Leave it as it is.", value: "People find what they need sooner." });
const PROVEN = [{ text: "It does what the ticket asks", evidence: "test run: pass" }];
const RECAP = (found) => ({ result: "solved", lookedFor: "What the ticket asked for.", found, next: "Nothing is left to do." });
const must = (r, what) => { if (!r.ok) throw new Error(`${what}: ${r.message ?? r.error}`); return r; };
const handIn = (s, id, actor, session) => must(applyOps(s, [{ op: "claim", id }, { op: "recap", id, ...RECAP(`The ${s.cards[id].title.toLowerCase()} change works as asked.`) }, { op: "move", id, column: "review" }], A(actor, session)), `hand in ${id}`);
const card = (id, title, extra = {}) => ({ id, title, sections: sections(`${title} is missing.`, `Add ${title.toLowerCase()}.`), checks: PROVEN, ...extra });

function setupBoard(boardId = "ui-setup") {
  const s = createBoard({ boardId, title: "Fresh board" });
  must(applyOps(s, [{ op: "upsert", card: card("T-1", "Monthly total") }, { op: "upsert", card: card("T-2", "Export to CSV") }], A("planner")), "setup cards");
  return s;
}

function reviewBoard(boardId = "ui-review", doneLabel = "Approved") {
  const columns = [
    { id: "backlog", label: "Backlog", kind: "backlog" },
    { id: "todo", label: "To Do", kind: "unstarted" },
    { id: "in_progress", label: "In Progress", kind: "started" },
    { id: "review", label: "Review", kind: "started", review: "human" },
    { id: "approved", label: doneLabel, kind: "done" },
    { id: "live", label: "Live", kind: "done" },
    { id: "dropped", label: "Won't do", kind: "canceled" },
  ];
  const s = createBoard({ boardId, title: "Review board", columns });
  const cards = [
    card("R-1", "Login page copy"), card("R-2", "Password reset mail"), card("R-3", "Settings page spacing"),
    card("R-4", "Invoice rounding"), card("R-5", "Footer links"),
    card("B-1", "Dark mode for charts"), card("B-2", "Keyboard shortcuts"), card("Q-1", "Search by tag"), card("Q-2", "Bulk archive"),
    card("W-1", "Faster first load"),
    card("D-1", "Profile picture upload"), card("D-2", "Team invites"), card("D-3", "Audit log"), card("D-4", "Two-step sign in"),
    card("X-1", "Old theme picker"),
  ];
  must(applyOps(s, cards.map((c) => ({ op: "upsert", card: c })), A("planner")), "review cards");
  for (const [id, col] of [["B-1", "backlog"], ["B-2", "backlog"], ["D-1", "approved"], ["D-2", "live"], ["D-3", "live"], ["D-4", "live"], ["X-1", "dropped"]]) {
    s.cards[id].column = col;
    if (col === "approved" || col === "live") s.cards[id].completedAt = ago(2);
  }
  for (const id of ["R-1", "R-2", "R-3", "R-4", "R-5"]) handIn(s, id, "builder", "sess-build");
  must(applyOps(s, [{ op: "claim", id: "W-1" }], A("builder", "sess-build-2")), "claim W-1");
  s.cards["R-2"].handedIn.at = ago(30);
  s.cards["R-2"].movedAt = ago(30);
  const pass = (id, actor, session, confidence, effort) => must(applyOps(s, [{ op: "review", id, verdict: "pass", confidence, effort, summary: "It does what the ticket asks.", note: "Checked the change against its check." }], A(actor, session)), `review ${id}`);
  pass("R-3", "checker", "sess-build", "high", "glance");
  pass("R-4", "checker", "sess-review", "medium", "read");
  pass("R-5", "checker", undefined, "high", "glance");
  return s;
}

function roomsBoard() {
  const s = createBoard({ boardId: "ui-rooms", title: "Rooms board" });
  must(applyOps(s, [{ op: "upsert", card: card("T-1", "Pick a queue") }], A("planner")), "rooms card");
  s.policy.roomsEnabled = true;
  must(applyOps(s, [{ op: "room_open", question: "Which queue should the board use: a hosted queue or a database table?", card: "T-1", participants: [{ actor: "sys", role: "systems thinker" }, { actor: "prag", role: "pragmatist" }] }], A("lead", "sess-lead")), "open room");
  s.policy.roomsEnabled = false;
  return s;
}

function integrityBoard() {
  const s = createBoard({ boardId: "ui-integrity", title: "Work status" });
  must(applyOps(s, [
    card("P-1", "Navigation legend"), card("P-2", "Download layout"),
    card("P-3", "Account summary"), card("P-4", "Search controls"),
  ].map(c => ({ op: "upsert", card: c })), A("planner")), "status cards");
  for (const [id, actor, note, hours] of [
    ["P-1", "repair-worker", "Preparing the navigation legend", undefined],
    ["P-2", "download-worker", "Checking the download layout", 1],
    ["P-4", "search-worker", "Checking the search controls", undefined],
  ]) must(applyOps(s, [{ op: "claim", id, ...(hours ? { hours } : {}) }, { op: "progress", id, note }], A(actor)), `start ${id}`);
  must(applyOps(s, [
    { op: "claim", id: "P-3" },
    { op: "progress", id: "P-3", note: "Preparing the account summary" },
    { op: "recap", id: "P-3", ...RECAP("The account summary is complete.") },
    { op: "move", id: "P-3", column: "review" },
  ], A("summary-worker")), "summary hand-in");
  return s;
}

function decisionsBoard() {
  const s = createBoard({ boardId: "ui-decisions", title: "Ticket decisions" });
  must(applyOps(s, [
    card("C-1", "Navigation labels"), card("C-2", "Download labels"),
    card("C-3", "Search labels"), card("C-4", "Filter labels"),
  ].map(c => ({ op: "upsert", card: c })), A("planner")), "decision cards");
  must(applyOps(s, [{ op: "claim", id: "C-1" }, { op: "upsert", card: { id: "C-1", decision: "May I read the public style guide?" } }], A("label-worker")), "ask about guide");
  handIn(s, "C-4", "filter-worker", "filter-build");
  must(applyOps(s, [{ op: "decide", id: "C-4", text: "The public guide is available to the team.", maker: "Morgan", info: true }], A("reporter")), "report guide availability");
  s.cards["C-3"].column = "done";
  s.cards["C-3"].completedAt = ago(2);
  return s;
}

function explainBoard() {
  const s = createBoard({ boardId: "ui-explain", title: "Decision explainers" });
  must(applyOps(s, [
    card("E-1", "Refund flow"), card("E-2", "Phone layout"), card("E-3", "Plain question"), card("E-4", "Hidden path only"), card("E-5", "Share split"), card("E-6", "Other work"),
  ].map((c) => ({ op: "upsert", card: c })), A("planner")), "explainer cards");
  const flow = { kind: "flow", title: "How a refund moves", caption: "Illustration, not live data", nodes: [{ id: "a", label: "Customer asks" }, { id: "b", label: "Amount over 100?" }, { id: "c", label: "Manager signs" }, { id: "d", label: "Paid out" }], edges: [{ from: "a", to: "b" }, { from: "b", to: "c", label: "yes" }, { from: "b", to: "d", label: "no" }, { from: "c", to: "d" }], decisionPoint: "b" };
  const options = [{ id: "stack", label: "Stack the cards", detail: "Easier on a phone." }, { id: "swipe", label: "Swipe the cards", detail: "Shorter page." }];
  must(applyOps(s, [
    { op: "upsert", card: { id: "E-1", decision: { ask: "Who signs off a large refund?", context: "The flow shows where the choice bites.", options: [{ id: "mgr", label: "A manager" }, { id: "auto", label: "Nobody, automatic" }], explainer: flow } } },
    { op: "upsert", card: { id: "E-2", decision: { ask: "Which phone layout ships?", options, explainer: { kind: "bar", title: "Seconds to first card", labels: ["Stack", "Swipe"], series: [{ label: "Seconds", values: [1.2, 0.8] }] }, showStatusPath: false } } },
    { op: "upsert", card: { id: "E-3", decision: "May I read the public guide?" } },
    { op: "upsert", card: { id: "E-4", decision: { ask: "Quiet question with no strip?", showStatusPath: false } } },
    { op: "upsert", card: { id: "E-5", decision: { ask: "Which split do you prefer?", options, explainer: { kind: "pie", labels: ["Phone", "Desktop", "Tablet"], series: [{ label: "Share", values: [60, 30, 10] }] } } } },
  ], A("pm")), "explainer asks");
  return s;
}

function replaceBoard() {
  const s = createBoard({ boardId: "ui-replace", title: "Decision replacements" });
  must(applyOps(s, [
    card("R-1", "Phone layout"), card("R-2", "Download names"), card("R-3", "Search order"), card("R-4", "Footer links"), card("R-5", "Other work"),
  ].map((c) => ({ op: "upsert", card: c })), A("planner")), "replacement cards");
  must(applyOps(s, [
    { op: "decide", id: "R-1", text: "Use a carousel on every page.", scope: ["R-1", "R-2:solution"] },
    { op: "decide", id: "R-2", text: "Keep the old download names." },
    { op: "decide", id: "R-4", text: "Footer stays as it is." },
  ], A("planner")), "agent decisions");
  must(applyOps(s, [{ op: "decide", id: "R-3", text: "Sort search by date." }], A("planner")), "agent decision");
  const options = [{ id: "keep", label: "Keep it as it is" }, { id: "change", label: "Use the new way" }];
  const ask = (id, replaces, extra = {}) => ({ op: "upsert", card: { id, decision: { ask: `What now for ${id}?`, replacement: { replaces, detail: `The new way for ${id}.`, ...(extra.noChoice ? {} : { choice: "change" }) }, ...(extra.noChoice ? {} : { options }) } } });
  must(applyOps(s, [ask("R-1", ["D1"]), ask("R-2", ["D2"], { noChoice: true }), ask("R-3", ["D4"]), ask("R-4", ["D3"])], A("pm")), "replacement asks");
  return s;
}

function checksBoard() {
  const s = createBoard({ boardId: "ui-checks", title: "Check revisions" });
  must(applyOps(s, [{ op: "upsert", card: card("K-1", "Download summary", { checks: [
    { text: "The download includes a heading", evidence: "heading check: pass" },
    { text: "The download includes the selected rows", evidence: "selected rows check: pass" },
  ] }) }], A("planner")), "check cards");
  return s;
}

const fixtures = { setup: setupBoard(), manager: setupBoard("ui-manager"), review: reviewBoard(), rooms: roomsBoard(), shipped: reviewBoard("ui-shipped", "Shipped"), integrity: integrityBoard(), decisions: decisionsBoard(), choices: setupBoard("ui-choices"), checks: checksBoard(), explain: explainBoard(), replace: replaceBoard() };
const files = {};
for (const [name, s] of Object.entries(fixtures)) {
  files[name] = path.join(tmp, `${name}.json`);
  await saveBoard(files[name], s);
}

const env = { ...process.env, MCP_DASHBOARDS_BOARD_PORT: "0", MCP_DASHBOARDS_OFFLINE: "1", TEMP: tmp, TMP: tmp, TMPDIR: tmp };
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "index.js"), "--stdio"], env, stderr: "pipe" });
const client = new Client({ name: "board-ui-harness", version: "1.0.0" });
await client.connect(transport);

const boards = {};
for (const [name, s] of Object.entries(fixtures)) {
  const r = await client.callTool({ name: "render_board", arguments: { boardId: s.boardId, stateFile: files[name], actor: "planner", title: s.title } });
  if (r.isError) throw new Error(`render_board ${name}: ${JSON.stringify(r.content)}`);
  boards[name] = { boardId: s.boardId, link: r.structuredContent.link, token: r._meta["mcp-dashboards/board"].token, stateFile: files[name] };
}
const byId = new Map(Object.values(boards).map((b) => [b.boardId, b]));

const readBody = (req) => new Promise((resolve, reject) => {
  let text = "";
  req.setEncoding("utf8");
  req.on("data", (c) => { text += c; });
  req.on("end", () => { try { resolve(text ? JSON.parse(text) : {}); } catch (e) { reject(e); } });
  req.on("error", reject);
});
const reply = (res, status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };

const bridge = http.createServer(async (req, res) => {
  try {
    const body = req.method === "POST" ? await readBody(req) : {};
    const b = byId.get(body.boardId);
    if (!b) return reply(res, 404, { ok: false, error: "unknown_board" });
    if (req.url === "/embedded" && b === boards.choices && body.token === b.token) {
      const { build } = await import("vite");
      const entry = fileURLToPath(import.meta.resolve("@modelcontextprotocol/ext-apps/app-bridge"));
      const bundle = await build({ configFile: false, logLevel: "silent", build: {
        write: false, lib: { entry, name: "HostSDK", formats: ["iife"] },
      } });
      const resource = await client.readResource({ uri: "ui://dashboard/mcp-app.html" });
      const args = { boardId: b.boardId, stateFile: b.stateFile, actor: "planner", title: fixtures.choices.title };
      const result = await client.callTool({ name: "render_board", arguments: args });
      const sdk = (Array.isArray(bundle) ? bundle[0] : bundle).output[0].code;
      return reply(res, 200, { sdk, html: resource.contents[0].text, args, result });
    }
    if (req.url === "/embedded-op" && b === boards.choices && body.token === b.token) {
      return reply(res, 200, await client.callTool({ name: "board_op", arguments: body }));
    }
    if (req.url === "/agent-read") {
      const r = await client.callTool({ name: "get_board_state", arguments: { boardId: b.boardId, actor: body.actor ?? "builder", cards: body.cards } });
      return reply(res, r.isError ? 400 : 200, { ok: !r.isError, text: r.content?.[0]?.text ?? "" });
    }
    if (req.url === "/agent-op") {
      const r = await client.callTool({ name: "update_board", arguments: { boardId: b.boardId, actor: body.actor ?? "builder", ops: body.ops ?? [], ...(body.basis ? { basis: body.basis } : {}) } });
      return reply(res, r.isError ? 400 : 200, { ok: !r.isError, text: r.content?.[0]?.text ?? "" });
    }
    if (req.url === "/set-pm-deadline" && b === boards.manager) {
      const expiresAt = await withBoardFile(b.stateFile, async () => {
        const s = await loadBoard(b.stateFile);
        if (!s.pmOffer) throw new Error("No test PM request");
        s.pmOffer.expiresAt = new Date(Date.now() + body.offsetMs).toISOString();
        await saveBoard(b.stateFile, s);
        return s.pmOffer.expiresAt;
      });
      return reply(res, 200, { ok: true, expiresAt });
    }
    if (req.url === "/expire-claim") {
      const ended = await withBoardFile(b.stateFile, async () => {
        const s = await loadBoard(b.stateFile);
        const claim = s.cards[body.id]?.claim;
        if (!claim) throw new Error("No test claim to expire");
        const ids = store.expireClaims(s, Date.parse(claim.deadline) + 1);
        await saveBoard(b.stateFile, s);
        return ids;
      });
      return reply(res, 200, { ok: true, ended });
    }
    if (req.url === "/supersede-decision" && b === boards.replace) {
      await withBoardFile(b.stateFile, async () => {
        const s = await loadBoard(b.stateFile);
        const d = s.decisions[body.id];
        if (!d) throw new Error("No test decision");
        d.status = "superseded"; d.replacedBy = "D99";
        s.version += 1;
        await saveBoard(b.stateFile, s);
      });
      return reply(res, 200, { ok: true });
    }
    if (req.url === "/setup-code") {
      const code = await withBoardFile(b.stateFile, async () => {
        const s = await loadBoard(b.stateFile);
        const c = access.issueOwnerSetup(s);
        await saveBoard(b.stateFile, s);
        return c;
      });
      return reply(res, 200, { ok: true, code });
    }
    reply(res, 404, { ok: false, error: "unknown_route" });
  } catch (e) {
    reply(res, 500, { ok: false, error: String(e?.message ?? e) });
  }
});
await new Promise((resolve) => bridge.listen(0, "127.0.0.1", resolve));

process.stdout.write(JSON.stringify({ bridge: `http://127.0.0.1:${bridge.address().port}`, tmp, boards }) + "\n");

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  bridge.close();
  await client.close().catch(() => {});
  if (!process.env.BOARD_HARNESS_KEEP) await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  process.exit(0);
}
process.stdin.on("end", shutdown);
process.stdin.on("close", shutdown);
process.stdin.resume();
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
