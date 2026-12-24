// Optional explainer (flow or chart data) on a structured question, and the switch hiding the status path.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { applyOps, createBoard } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
const refused = (r, re) => !r.ok && re.test(r.message ?? "");
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
const A = (actor) => ({ actor, actorKind: "ai" });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
fs.mkdirSync(path.join(root, ".qa"), { recursive: true });
const tmp = fs.mkdtempSync(path.join(root, ".qa", "board-explainer-test-"));

const OPTIONS = [{ id: "stack", label: "Stack the cards" }, { id: "carousel", label: "Swipe the cards" }];
const FLOW = {
  kind: "flow", title: "How a refund moves", caption: "Illustration only",
  nodes: [{ id: "a", label: "Customer asks" }, { id: "b", label: "Amount over 100?" }, { id: "c", label: "Manager signs" }, { id: "d", label: "Paid out" }],
  edges: [{ from: "a", to: "b" }, { from: "b", to: "c", label: "yes" }, { from: "b", to: "d", label: "no" }, { from: "c", to: "d" }],
  decisionPoint: "b",
};
const BAR = { kind: "bar", title: "Load time", labels: ["Stack", "Swipe"], series: [{ label: "Seconds", values: [1.2, 0.8] }] };
const PIE = { kind: "pie", labels: ["Phone", "Desktop", "Tablet"], series: [{ label: "Share", values: [60, 30, 10] }] };
const ask = (extra = {}) => ({ ask: "Which phone layout should ship?", context: "Both pass the same tests.", options: OPTIONS, ...extra });
const board = (id) => {
  const s = createBoard({ boardId: id, title: id, mode: "shared", policy: { aiNeedsApproval: false } });
  applyOps(s, [{ op: "claim_admin" }], riya);
  applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Phone layout", sections: sec, checks: PROVEN } }], riya);
  return s;
};
const frozen = (s) => JSON.stringify({ v: s.version, d: s.cards["T-1"].decision ?? null });
const put = (s, d) => applyOps(s, [{ op: "upsert", card: { id: "T-1", decision: d } }], A("pm"));

let s = board("ex1");
let r = put(s, ask());
let q = s.cards["T-1"].decision;
check(r.ok && q.explainer === undefined && q.showStatusPath === undefined, "a question with no explainer stores neither new field", q);

const refs = [q.ref];
for (const [name, ex] of [["flow", FLOW], ["bar", BAR], ["pie", PIE], ["line", { ...BAR, kind: "line" }]]) {
  r = put(s, ask({ explainer: ex }));
  q = s.cards["T-1"].decision;
  check(r.ok && q.explainer?.kind === name && !refs.includes(q.ref), `a ${name} explainer is stored and re-issues the ref`, r.message ?? q.explainer);
  refs.push(q.ref);
}
r = put(s, ask({ explainer: { ...BAR, kind: "line" } }));
const sameRef = s.cards["T-1"].decision.ref;
r = put(s, ask({ explainer: { ...BAR, kind: "line" } }));
check(r.ok && s.cards["T-1"].decision.ref === sameRef, "asking the same explainer again keeps the ref");
r = put(s, { ask: "Free text with a picture of the idea?", explainer: PIE });
check(r.ok && !s.cards["T-1"].decision.options && s.cards["T-1"].decision.explainer.kind === "pie", "a free-text question may carry an explainer", r.message);

r = put(s, ask({ showStatusPath: false }));
q = s.cards["T-1"].decision;
check(r.ok && q.showStatusPath === false && q.explainer === undefined, "showStatusPath false works with no explainer", q);
const hiddenRef = q.ref;
r = put(s, ask({ showStatusPath: false, explainer: BAR }));
check(r.ok && s.cards["T-1"].decision.showStatusPath === false && s.cards["T-1"].decision.explainer.kind === "bar" && s.cards["T-1"].decision.ref !== hiddenRef, "showStatusPath false works beside an explainer");
r = put(s, ask({ showStatusPath: true }));
check(r.ok && s.cards["T-1"].decision.showStatusPath === undefined, "showStatusPath true is the default and is not stored", s.cards["T-1"].decision);
let was = frozen(s);
r = put(s, ask({ showStatusPath: "no" }));
check(refused(r, /showStatusPath on T-1 is true or false/) && frozen(s) === was, "a non-boolean showStatusPath is refused and changes nothing", r.message);

const invalid = (m, ex, re) => { const w = frozen(s); const x = put(s, ask({ explainer: ex })); check(refused(x, re) && frozen(s) === w, m, x.message); };
invalid("raw renderer options are refused", { ...BAR, options: { stacked: true } }, /explainer takes/);
invalid("html is refused", { ...BAR, html: "<b>x</b>" }, /explainer takes/);
invalid("a url is refused", { ...BAR, url: "https://example.com" }, /explainer takes/);
invalid("polling configuration is refused", { ...FLOW, pollTool: "x" }, /explainer takes/);
invalid("an unknown kind is refused", { ...BAR, kind: "radar" }, /explainer kind is flow, bar, line or pie/);
invalid("an explainer must be an object", "flow", /explainer on T-1 is an object/);
invalid("a flow with one step is refused", { ...FLOW, nodes: [FLOW.nodes[0]], edges: [], decisionPoint: undefined }, /2 to 12 steps/);
invalid("a flow with 13 steps is refused", { ...FLOW, nodes: Array.from({ length: 13 }, (_, i) => ({ id: `n${i}`, label: `Step ${i}` })), edges: [], decisionPoint: undefined }, /2 to 12 steps/);
invalid("a repeated step id is refused", { ...FLOW, nodes: [FLOW.nodes[0], { ...FLOW.nodes[1], id: "a" }], edges: [], decisionPoint: undefined }, /repeats the id "a"/);
invalid("an edge to a missing step is refused", { ...FLOW, edges: [{ from: "a", to: "zz" }] }, /edge 1 .*no step "zz"/);
invalid("a decision point that is not a step is refused", { ...FLOW, decisionPoint: "zz" }, /decisionPoint .*no step "zz"/);
invalid("a step with no label is refused", { ...FLOW, nodes: [FLOW.nodes[0], { id: "x" }], edges: [], decisionPoint: undefined }, /needs a label/);
invalid("a step label over the limit is refused", { ...FLOW, nodes: [FLOW.nodes[0], { id: "x", label: "x".repeat(61) }], edges: [], decisionPoint: undefined }, /limit is 60/);
invalid("a step with extra fields is refused", { ...FLOW, nodes: [{ ...FLOW.nodes[0], icon: "x" }, FLOW.nodes[1]], edges: [], decisionPoint: undefined }, /step 1 takes id and label/);
invalid("too many edges are refused", { ...FLOW, edges: Array.from({ length: 25 }, () => ({ from: "a", to: "b" })) }, /up to 24 edges/);
invalid("a chart value that is not a number is refused", { ...BAR, series: [{ label: "S", values: [1, "2"] }] }, /finite number/);
invalid("a non-finite chart value is refused", { ...BAR, series: [{ label: "S", values: [1, null] }] }, /finite number/);
invalid("series values must match the categories", { ...BAR, series: [{ label: "S", values: [1] }] }, /one value for each of the 2 categories/);
invalid("a chart with one category is refused", { ...BAR, labels: ["a"], series: [{ label: "S", values: [1] }] }, /2 to 12 categories/);
invalid("a chart with 13 categories is refused", { ...BAR, labels: Array.from({ length: 13 }, (_, i) => `c${i}`), series: [{ label: "S", values: Array(13).fill(1) }] }, /2 to 12 categories/);
invalid("a chart with four series is refused", { ...BAR, series: Array.from({ length: 4 }, (_, i) => ({ label: `S${i}`, values: [1, 2] })) }, /1 to 3 series/);
invalid("a pie takes exactly one series", { ...PIE, series: [PIE.series[0], PIE.series[0]] }, /pie explainer on T-1 takes exactly one series/);
invalid("a pie takes no negative value", { ...PIE, series: [{ label: "S", values: [1, -2, 3] }] }, /not be negative/);
invalid("a chart needs labels", { kind: "bar", series: BAR.series }, /labels/);
invalid("a flow takes no chart data", { ...FLOW, labels: ["a"] }, /explainer takes/);
invalid("a chart takes no flow data", { ...BAR, nodes: [] }, /explainer takes/);

s = board("ex5");
put(s, ask({ explainer: FLOW, showStatusPath: false }));
q = s.cards["T-1"].decision;
r = applyOps(s, [{ op: "decide", id: "T-1", act: "answer", asked: q.ref, choice: "stack", text: "Stack." }], riya);
const ledger = JSON.stringify(s.decisions ?? {}) + JSON.stringify(s.activity ?? []);
check(r.ok && !s.cards["T-1"].decision && !/Customer asks|explainer|Amount over/.test(ledger), "answering closes the question and copies no explainer into the ledger or activity", r.message);

const isolated = { ...process.env, MCP_DASHBOARDS_BOARD_PORT: "0", TEMP: tmp, TMP: tmp, TMPDIR: tmp };
const client = new Client({ name: "explainer-test", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "index.js"), "--stdio"], env: isolated, stderr: "pipe" }));
const textOf = (res) => (res.content ?? []).map((c) => c.text ?? "").join("\n");
try {
  const stateFile = path.join(tmp, "proj", ".board", "board-state.json");
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  await client.callTool({ name: "render_board", arguments: { boardId: "exp", title: "Exp", stateFile, actor: "lead", cards: [{ id: "P-1", title: "Refunds", sections: sec, checks: ["it reads well"] }] } });
  const bad = await client.callTool({ name: "update_board", arguments: { boardId: "exp", actor: "pm", ops: [{ op: "upsert", card: { id: "P-1", decision: ask({ explainer: { ...FLOW, html: "<i>x</i>" } }) } }] } });
  check(bad.isError && /explainer takes/.test(textOf(bad)), "an unsupported explainer field is refused over MCP with a plain reason", textOf(bad).slice(0, 200));
  const w = await client.callTool({ name: "update_board", arguments: { boardId: "exp", actor: "pm", ops: [{ op: "upsert", card: { id: "P-1", decision: ask({ explainer: FLOW, showStatusPath: false }) } }] } });
  check(!w.isError, "an agent files a question with a flow explainer over MCP", textOf(w).slice(0, 300));
  const stored = JSON.parse(fs.readFileSync(stateFile, "utf8")).cards["P-1"].decision;
  check(stored.explainer?.kind === "flow" && stored.explainer.nodes.length === 4 && stored.showStatusPath === false, "the saved board file holds the explainer and the switch", stored);
  const digest = textOf(await client.callTool({ name: "get_board_state", arguments: { boardId: "exp", actor: "pm", cards: ["P-1"] } }));
  check(/Explainer: flow "How a refund moves" \(4 steps, 4 edges, decision point\)/.test(digest) && /status path hidden/i.test(digest), "the targeted read summarises the explainer and the hidden status path", digest.slice(0, 700));
  check(!/Customer asks|Amount over|Manager signs/.test(digest), "the targeted read does not copy the explainer payload");
  const plain = textOf(await client.callTool({ name: "get_board_state", arguments: { boardId: "exp", actor: "pm" } }));
  check(!/Customer asks|Amount over|Manager signs/.test(plain), "the default read does not copy the explainer payload");
  const help = textOf(await client.callTool({ name: "get_board_state", arguments: { boardId: "exp", actor: "pm", help: "decisions" } }));
  check(/explainer/.test(help) && /showStatusPath/.test(help), "the decisions help documents the explainer and the status switch", help.slice(0, 300));
} finally {
  await client.close().catch(() => undefined);
}
fs.rmSync(tmp, { recursive: true, force: true });

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
