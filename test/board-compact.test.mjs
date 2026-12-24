// Compact board replies: short write replies, capped lists, nothing repeated once delivered, no silent cuts.
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import * as store from "../dist/board/board-store.js";

const { applyOps, createBoard, summarizeBoard, recordSeen, expireClaims, claimEndsAt, boardDelta, saveBoard } = store;
let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
// A function the build may not have yet: its absence fails the one check, not the file.
const tryCall = (fn) => { try { return fn(); } catch (err) { return { error: String(err?.message ?? err) }; } };
const HOUR = 3_600_000;
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
let recapNo = 0;
// A getter: every ...PLAIN gets its own found, as a real recap would.
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };
const A = (actor, session) => ({ actor, actorKind: "ai", ...(session ? { session } : {}) });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const textOf = (r) => (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");

// A busy board: 30 tickets waiting for a human, 12 flagged, 8 waiting for a person's decision, work for "lead".
function busyBoard() {
  const s = createBoard({ boardId: "busy", title: "Busy", policy: { aiAutoPick: true } });
  const ops = [];
  for (let i = 1; i <= 30; i++) ops.push({ op: "upsert", card: { id: `R-${i}`, title: `Review ticket ${i} with a long enough title`, sections: sec, checks: PROVEN } });
  for (let i = 1; i <= 12; i++) ops.push({ op: "upsert", card: { id: `F-${i}`, title: `Flagged ${i}`, sections: sec, checks: PROVEN, flag: `Needs your go-ahead on part ${i} of the plan before anyone starts` } });
  for (let i = 1; i <= 8; i++) ops.push({ op: "upsert", card: { id: `H-${i}`, title: `Held ${i}`, sections: sec, checks: PROVEN } });
  for (let i = 1; i <= 3; i++) ops.push({ op: "upsert", card: { id: `P-${i}`, title: `Waiting for a peer ${i}`, sections: sec, checks: PROVEN } });
  ops.push({ op: "upsert", card: { id: "W-1", title: "Lead's work", sections: sec, checks: ["the export opens"] } });
  applyOps(s, ops, riya);
  for (let i = 1; i <= 30; i++) {
    applyOps(s, [{ op: "claim", id: `R-${i}` }, { op: "recap", id: `R-${i}`, ...PLAIN }, { op: "move", id: `R-${i}`, column: "review" }], A("impl", "sess-impl"));
    applyOps(s, [{ op: "review", id: `R-${i}`, verdict: "pass", confidence: "high", effort: "glance", summary: "It does what the ticket asks.", note: "ran the tests" }], A("rev", "sess-rev"));
  }
  for (let i = 1; i <= 3; i++) applyOps(s, [{ op: "claim", id: `P-${i}` }, { op: "recap", id: `P-${i}`, ...PLAIN }, { op: "move", id: `P-${i}`, column: "review" }], A("impl", "sess-impl"));
  for (let i = 1; i <= 8; i++) applyOps(s, [{ op: "upsert", card: { id: `H-${i}`, decision: `Choose option ${i} or keep what we have` } }], riya);
  applyOps(s, [{ op: "claim", id: "W-1" }], A("lead", "sess-lead"));
  return s;
}

let s = busyBoard();
let dg = summarizeBoard(s, undefined, true, "lead");
const lineOf = (d, start) => d.split("\n").find((l) => l.startsWith(start)) ?? "";
const review = lineOf(dg, "Awaiting human review");
check((review.match(/\(AI:/g) ?? []).length <= 5 && /and 25 more: /.test(review), "Awaiting human review shows 5 tickets in full, then the rest by id", review.slice(0, 300));
const flagged = dg.split("\n").find((l) => l.includes("FLAGGED:")) ?? "";
check((flagged.match(/\("/g) ?? []).length <= 5 && /and 7 more: /.test(flagged), "FLAGGED shows 5 reasons, then the rest by id", flagged.slice(0, 300));
const held = lineOf(dg, "WAITING FOR A PERSON'S DECISION");
check((held.match(/\("Choose option/g) ?? []).length <= 5 && /and 3 more: /.test(held), "WAITING FOR A PERSON'S DECISION is capped the same way", held.slice(0, 300));
check(dg.length < 2500, "a 54-ticket board's digest stays under 2,500 characters", dg.length);

const peer = summarizeBoard(s, undefined, true, "someone-else");
check(/AI PEER REVIEW NEEDED[^\n]*\n  P-1/.test(peer) && !/Check each acceptance check against its evidence/.test(peer) && lineOf(peer, "AI PEER REVIEW NEEDED").length < 130, "the peer review header is short; the how-to lives in the help", lineOf(peer, "AI PEER REVIEW NEEDED"));
const implDg = summarizeBoard(s, undefined, true, "impl");
check(/Your work waiting for another AI's review: P-1, P-2, P-3/.test(implDg) && !/Never review it in this context, under any name/.test(implDg), "the 'your work waiting' line no longer carries the long rule", lineOf(implDg, "Your work waiting"));
check(!/any write of yours on a ticket keeps your claim alive/.test(dg) && /YOUR WORK IN PROGRESS:\n/.test(dg), "YOUR WORK IN PROGRESS has no instructions in its header");

const nyLines = tryCall(() => store.needsYou(s, "lead"));
const ny = Array.isArray(nyLines) ? nyLines.join("\n") : JSON.stringify(nyLines);
check(Array.isArray(nyLines) && /YOUR WORK IN PROGRESS: W-1 \(claim ends in/.test(ny) && !/Awaiting human review|FLAGGED|HELD FOR A HUMAN|NEXT UP|Labels in use/.test(ny) && ny.length < 400, "the needs-you block names your work and leaves out board-wide lists", ny);

s = createBoard({ boardId: "once", title: "Once" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "one", sections: sec, checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "request", text: "Which export format do you want?" }], A("agent-a"));
applyOps(s, [{ op: "comment", id: "T-1", text: "Please keep the old column names" }, { op: "request", text: "Summarise the week for me" }, { op: "resolve_request", id: "R1", note: "CSV, like last time" }], riya);
applyOps(s, [{ op: "comment", id: "T-1", text: "@agent-a the fixture lives in the shared folder" }], A("agent-b"));
const shown = [];
dg = summarizeBoard(s, undefined, true, "agent-a", { shown });
check(/keep the old column names/.test(dg) && /fixture lives in the shared folder/.test(dg) && /CSV, like last time/.test(dg) && /Summarise the week for me/.test(dg), "the first digest carries the person's comment, the agent's mention, the answer and the request", dg);
recordSeen(s, "agent-a", shown);
dg = summarizeBoard(s, undefined, true, "agent-a");
check(!/keep the old column names|fixture lives in the shared folder|CSV, like last time/.test(dg), "once delivered, comments and answers are not repeated", dg);
check(/R2 by riya \(you have it; still open\)/.test(dg) && !/Summarise the week for me/.test(dg), "a delivered request still open shows as its id only", lineOf(dg, "  R2"));
applyOps(s, [{ op: "comment", id: "T-1", text: "One more thing: the totals row" }], riya);
dg = summarizeBoard(s, undefined, true, "agent-a");
check(/the totals row/.test(dg) && !/keep the old column names/.test(dg), "a new comment comes through, the old one does not", dg);

const many = createBoard({ boardId: "many", title: "Many" });
applyOps(many, Array.from({ length: 7 }, (_, i) => ({ op: "request", text: `Request number ${i + 1} from riya` })), riya);
const shownMany = [];
dg = summarizeBoard(many, undefined, true, "agent-a", { shown: shownMany });
recordSeen(many, "agent-a", shownMany);
const dgMany = summarizeBoard(many, undefined, true, "agent-a");
check(shownMany.filter((k) => k.startsWith("request:")).length === 5 && /Request number 6 from riya/.test(dgMany) && /Request number 7 from riya/.test(dgMany) && !/Request number 1 from riya/.test(dgMany),
  "a request cut from a capped list is not marked seen; the next read carries it in full", { shown: shownMany, next: dgMany.split("\n").filter((l) => /R\d/.test(l)) });

const peek1 = tryCall(() => store.peekBoard(s, "agent-a"));
check(typeof peek1 === "string" && !peek1.includes("\n") && peek1.length < 200 && /1 comment \(T-1\)/.test(peek1), "peek says in one line what is new: one comment on T-1", peek1);
check(tryCall(() => store.peekBoard(s, "agent-a")) === peek1, "peek marks nothing as seen");
const shown2 = [];
summarizeBoard(s, undefined, true, "agent-a", { shown: shown2 });
recordSeen(s, "agent-a", shown2);
const peek2 = tryCall(() => store.peekBoard(s, "agent-a"));
check(typeof peek2 === "string" && /nothing new for agent-a/.test(peek2) && /T-1 ends in/.test(peek2), "after a read, peek says nothing is new and when the claim ends", peek2);

s = createBoard({ boardId: "claims", title: "Claims" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "long", sections: sec, checks: ["the export opens"] } }, { op: "upsert", card: { id: "T-2", title: "short", sections: sec, checks: ["the totals match"] } }, { op: "pick", id: "T-2" }], riya);
applyOps(s, [{ op: "claim", id: "T-1", hours: 12 }, { op: "evidence", id: "T-1", check: "K1", text: "export.test pass" }], A("agent-a"));
const cl1 = s.cards["T-1"].claim;
check(claimEndsAt(s, cl1) === Date.parse(cl1.deadline) && expireClaims(s, Date.parse(cl1.heartbeat) + 6 * HOUR).length === 0, "a claim with declared hours outlives 6 h of silence (a usage limit)", cl1);
check(expireClaims(s, Date.parse(cl1.at) + 12.5 * HOUR).join() === "T-1" && s.cards["T-1"].checks[0].evidence?.text === "export.test pass", "when its hours run out, its evidence stays", s.cards["T-1"].checks);
for (const n of [1, 2, 3]) {
  applyOps(s, [{ op: "claim", id: "T-2" }, { op: "comment", id: "T-2", text: `attempt ${n} was here` }], A("agent-b"));
  expireClaims(s, Date.now() + 6 * HOUR);
}
const t2 = s.cards["T-2"];
check(t2.expired?.length === 3 && !t2.held && !t2.flag && t2.waiting?.queued?.by === "riya" && t2.comments.some((c) => c.text === "attempt 1 was here"), "three run-outs: never held for a human, still waiting for pickup with its delegation, comments kept", { held: t2.held, flag: t2.flag, waiting: t2.waiting });
s = createBoard({ boardId: "beat", title: "Beat" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "one", sections: sec, checks: PROVEN } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-a"));
s.cards["T-1"].claim.heartbeat = new Date(Date.now() - 4 * HOUR).toISOString();
const v0 = s.version;
let r = applyOps(s, [{ op: "heartbeat", id: "T-1" }], A("agent-a"));
check(r.ok && Date.now() - Date.parse(s.cards["T-1"].claim.heartbeat) < 5000 && s.version === v0, "a heartbeat renews an undeclared claim without moving the board's version", { ok: r.ok, msg: r.message, v: s.version, v0 });
const other = applyOps(s, [{ op: "heartbeat", id: "T-1" }], A("agent-b"));
const person = applyOps(s, [{ op: "heartbeat", id: "T-1" }], riya);
check(r.ok && /You hold no claim on T-1/.test(other.message ?? "") && /comes from the agent holding the claim/.test(person.message ?? ""), "only the claim's holder sends a heartbeat", { other: other.message, person: person.message });
check(boardDelta(s, v0).beats?.["T-1"] === s.cards["T-1"].claim.heartbeat, "the page's poll carries the new heartbeat (no version moved)", boardDelta(s, v0).beats);

s = createBoard({ boardId: "limits", title: "Limits" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "one", sections: sec, checks: ["the export opens"] } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-a"));
const refused = (ops, what, limit, len) => {
  const before = JSON.stringify(s.cards["T-1"]);
  const res = applyOps(s, ops, A("agent-a"));
  return !res.ok && new RegExp(`${what}[^]*${len} characters; the limit is ${limit}`).test(res.message) && JSON.stringify(s.cards["T-1"]) === before ? true : res;
};
let res = refused([{ op: "progress", id: "T-1", note: "p".repeat(201) }], "progress note", 200, 201);
check(res === true, "a 201-character progress note is refused, naming 200 and 201, and nothing is saved", res);
res = refused([{ op: "evidence", id: "T-1", check: "K1", text: "e".repeat(1001) }], "evidence", 1000, 1001);
check(res === true, "1,001 characters of evidence are refused, naming the limit", res);
res = refused([{ op: "upsert", card: { id: "T-1", checks: ["c".repeat(301)] } }], "check", 300, 301);
check(res === true, "a 301-character check is refused, naming the limit", res);
res = refused([{ op: "comment", id: "T-1", text: "x".repeat(4001) }], "comment", 4000, 4001);
check(res === true, "a 4,001-character comment is refused, naming the limit", res);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", workers: Array.from({ length: 51 }, (_, i) => `w${i}`) } }], riya);
check(!r.ok && /51 entries; the limit is 50/.test(r.message), "51 workers are refused, not cut to 50", r.message);
r = applyOps(s, [{ op: "progress", id: "T-1", note: "p".repeat(200) }, { op: "evidence", id: "T-1", check: "K1", text: "e".repeat(1000) }], A("agent-a"));
check(r.ok && s.cards["T-1"].progress.note.length === 200 && s.cards["T-1"].checks[0].evidence.text.length === 1000, "text at its limit is stored whole");

// Through the real server.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-compact-test-"));
const stateFile = path.join(tmp, "board-state.json");
await saveBoard(stateFile, busyBoard());
const isolated = { ...process.env, MCP_DASHBOARDS_BOARD_PORT: "0", MCP_DASHBOARDS_DISABLE_PREVIEW: "1", TEMP: tmp, TMP: tmp, TMPDIR: tmp };
const client = new Client({ name: "board-compact-test", version: "0.0.1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "index.js"), "--stdio"], env: isolated, stderr: "pipe" }));
try {
  const call = (name, args) => client.callTool({ name, arguments: { stateFile, ...args } });
  await call("get_board_state", { actor: "lead" });
  const w = await call("update_board", { actor: "lead", ops: [{ op: "progress", id: "W-1", note: "running the checks" }] });
  const wt = textOf(w);
  check(!w.isError && wt.length < 400 && /on W-1: "running the checks"/.test(wt) && !/Awaiting human review|FLAGGED|HELD FOR A HUMAN|NEXT UP/.test(wt), "a write with nothing new for the agent answers in under 400 characters, without board-wide lists", { len: wt.length, text: wt.slice(0, 500) });
  const c = await call("get_board_state", { actor: "lead", cards: ["W-1"] });
  const ct = textOf(c);
  check(!c.isError && /W-1 "Lead's work" \(v\d+\)/.test(ct) && !/Awaiting human review|FLAGGED|NEXT UP|AI PEER REVIEW/.test(ct) && ct.length < 1500, "reading one ticket returns that ticket, not the board", { len: ct.length, text: ct.slice(0, 300) });
  const cd = await call("get_board_state", { actor: "lead", cards: ["W-1"], digest: true });
  check(/Awaiting human review/.test(textOf(cd)) && /W-1 "Lead's work"/.test(textOf(cd)), "digest: true adds the digest to a ticket read");
  const p = await call("get_board_state", { actor: "lead", peek: true });
  check(!p.isError && !textOf(p).includes("\n") && textOf(p).length < 200, "peek answers in one short line", textOf(p));
  const v1 = JSON.parse(fs.readFileSync(stateFile, "utf-8")).version;
  const hb = await call("update_board", { actor: "lead", ops: [{ op: "heartbeat", id: "W-1" }] });
  const v2 = JSON.parse(fs.readFileSync(stateFile, "utf-8")).version;
  check(!hb.isError && !textOf(hb).includes("\n") && /^Still working: your claim on W-1 until/.test(textOf(hb)) && v1 === v2, "a heartbeat answers in one line and moves no version", { text: textOf(hb), v1, v2 });
  const h = await call("get_board_state", { help: true });
  const ht = textOf(h);
  check(/^RULES/.test(ht) && /never review your own work/i.test(ht) && /More detail by topic/.test(ht) && !/^CLAIMS/m.test(ht), "help: true returns rules and a topic index, not the entire reference", ht.slice(0, 200));
  const allHelp = textOf(await call("get_board_state", { help: "all" }));
  check(["RULES", "CLAIMS", "REVIEW", "TICKETS", "AI PROJECT MANAGER", "OPS", "READS", "ROOMS"].every((t) => allHelp.includes(t)) && /check each acceptance check against its evidence/i.test(allHelp), "help: all preserves the complete reference", allHelp.slice(0, 200));
  const pmHelp = textOf(await call("get_board_state", { help: "pm" }));
  check(/^AI PROJECT MANAGER/.test(pmHelp) && /ops: \[\{op: "pm_offer"\}\]/.test(pmHelp) && /does not start a claim or approve implementation/.test(pmHelp), "PM help explains the exact appointment call and the limits on assignment", pmHelp.slice(0, 200));
  check(/This connection can request the Project Manager role\. Only a person can appoint it/.test(pmHelp), "PM help says the local connection can ask and a person appoints", pmHelp.slice(-200));
  const hc = await call("get_board_state", { help: "claims" });
  check(/^CLAIMS/.test(textOf(hc)) && !/^RULES/m.test(textOf(hc)), "help can return one topic", textOf(hc).slice(0, 80));
  const tools = (await client.listTools()).tools;
  const size = ["get_board_state", "update_board"].reduce((n, name) => { const t = tools.find((x) => x.name === name); return n + JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema }).length; }, 0);
  console.log(`     get_board_state + update_board schemas: ${size} characters (20,475 before round 25, 10,178 before the PM operations)`);
  check(size <= 10950, "read and write tool schemas stay within the compact budget", size);
  const allSize = ["render_board", "get_board_state", "update_board"].reduce((n, name) => { const t = tools.find((x) => x.name === name); return n + JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema }).length; }, 0);
  console.log(`     all three board tool schemas: ${allSize} characters`);
  check(allSize <= 18000, "all three board tool schemas fit the combined budget", allSize);
  const history = tools.find((t) => t.name === "get_board_activity");
  const historySize = history ? JSON.stringify({ name: history.name, description: history.description, inputSchema: history.inputSchema }).length : Infinity;
  check(allSize + historySize <= 18000, "all four board tool schemas fit the combined budget", allSize + historySize);
  const updateSchema = JSON.stringify(tools.find((t) => t.name === "update_board").inputSchema);
  check(["pm_offer", "pm_drop", "pm_triage", "pm_review", "pm_reorder"].every((op) => updateSchema.includes(`"${op}"`)), "the local board connection advertises the Project Manager operations");
  const offer = await call("update_board", { actor: "coordinator", ops: [{ op: "pm_offer" }] });
  check(!offer.isError && /Appointment reference: [a-f0-9]{8}/.test(textOf(offer)), "the local board connection can request the role with one call", textOf(offer));
  const otherChat = new Client({ name: "board-pm-other-chat", version: "0.0.1" });
  try {
    await otherChat.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "index.js"), "--stdio"], env: isolated, stderr: "pipe" }));
    const copy = await otherChat.callTool({ name: "update_board", arguments: { stateFile, actor: "coordinator", ops: [{ op: "pm_offer" }] } });
    check(copy.isError && /already waiting/.test(textOf(copy)), "another chat using the same name cannot take over the waiting request", textOf(copy));
  } finally {
    await otherChat.close();
  }
} finally {
  await client.close().catch(() => undefined);
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
