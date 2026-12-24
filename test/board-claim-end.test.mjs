// A claim that runs out ends the claim, not the work; the watcher reports a passed deadline once.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { applyOps, createBoard, summarizeBoard, expireClaims, boardHealth, unseenFor, recordSeen, saveBoard, loadBoardLive } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
const HOUR = 3_600_000;
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
let recapNo = 0;
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };
const A = (actor) => ({ actor, actorKind: "ai" });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-claim-end-test-"));

function board(id, policy = {}) {
  const s = createBoard({ boardId: id, title: id, policy: { aiAutoPick: true, ...policy } });
  applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Draw the chart", sections: sec, checks: PROVEN } }], riya);
  return s;
}
function worked(id, claimOps = [{ op: "claim", id: "T-1" }]) {
  const s = board(id);
  applyOps(s, claimOps, A("agent-a"));
  applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: "test run by agent-a: pass" }, { op: "recap", id: "T-1", ...PLAIN }, { op: "progress", id: "T-1", note: "chart drawn, legend next" }, { op: "comment", id: "T-1", text: "halfway there" }], A("agent-a"));
  return s;
}

let s = worked("e1");
const before = structuredClone(s.cards["T-1"]);
const hb = Date.parse(s.cards["T-1"].claim.heartbeat);
const v0 = s.version;
check(expireClaims(s, hb + 4.9 * HOUR).length === 0, "nothing ends before the silence limit");
const ids = expireClaims(s, hb + 6 * HOUR);
let c = s.cards["T-1"];
check(ids.join() === "T-1" && s.version === v0 + 1, "the claim ends after the silence, in one new version", { ids, v: s.version, v0 });
check(c.column === "in_progress" && c.owner === "agent-a" && !c.claim && c.workers.length === 0, "the ticket keeps its column and owner; nobody holds it and nobody is a worker", { column: c.column, owner: c.owner, claim: c.claim, workers: c.workers });
check(c.progress?.note === before.progress.note && c.progress.by === "agent-a" && c.progress.at === before.progress.at, "its dated progress note stays, with its author", c.progress);
check(c.checks[0].evidence?.text === "test run by agent-a: pass" && c.recap?.found === before.recap.found && c.comments.some((m) => m.text === "halfway there"), "proof, recap and comments stay");
check(c.waiting?.kind === "ended" && c.waiting.to === "agent-a" && c.waiting.attempt === 1 && c.waiting.cause === "silence" && !c.resume, "it carries a wait marker for the old holder and the attempt that ended", c.waiting);
check(c.expired.at(-1).kept === true && c.expired.at(-1).attempt === 1 && !c.expired.at(-1).cleared, "the attempt fence stays: the old holder claims again before writing", c.expired);
check(c.comments.at(-1).kind === "board" && /claim it again/i.test(c.comments.at(-1).text) && /nothing was rolled back/.test(c.comments.at(-1).text), "a board comment says the claim ended and the work stayed", c.comments.at(-1));
const h = boardHealth(s);
check(h.waiting.includes("T-1") && h.active === 0 && h.byColumn.in_progress === 1 && !h.idle.includes("T-1"), "it counts as waiting, not as an active worker or idle, and still sits in its column", h);
check(expireClaims(s, hb + 7 * HOUR).length === 0, "ending again changes nothing");

let r = applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-b"));
check(!r.ok && /owned by agent-a/.test(r.message), "another agent cannot take it: no timer hands it over", r.message);
const dg = summarizeBoard(s, undefined, true, "agent-a");
check(/YOUR CLAIM ENDED[\s\S]*T-1[^\n]*your work is still on it/.test(dg), "the old holder's digest says the claim ended and the work is there", dg);
check(unseenFor(s, "agent-a").includes("ended:T-1:1"), "the ended notice is a new message for the holder, so its watcher wakes it", unseenFor(s, "agent-a"));
recordSeen(s, "agent-a", ["ended:T-1:1"]);
check(!unseenFor(s, "agent-a").some((k) => k.startsWith("ended:")), "and not again once a board reply carried it");
check(/WAITING FOR PICKUP[^\n]*T-1 \(agent-a\)/.test(summarizeBoard(s, undefined, true, "agent-b")), "other agents see it as waiting for agent-a", summarizeBoard(s, undefined, true, "agent-b"));
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-a"));
check(r.ok && s.cards["T-1"].claim.attempt === 2 && !s.cards["T-1"].waiting && s.cards["T-1"].expired.every((e) => e.cleared), "claiming again is a new attempt and lifts the fence", s.cards["T-1"]);

s = board("e3");
applyOps(s, [{ op: "upsert", card: { id: "T-1", owner: "riya" } }, { op: "pick", id: "T-1" }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "progress", id: "T-1", note: "started" }], A("agent-a"));
expireClaims(s, Date.now() + 30 * HOUR);
c = s.cards["T-1"];
check(c.owner === "riya" && c.column === "in_progress" && !c.claim && c.waiting?.to === "agent-a" && c.waiting.queued?.by === "riya", "her ticket keeps her as owner and remembers who delegated it", { owner: c.owner, waiting: c.waiting });
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-b"));
check(!r.ok, "another agent still needs her to queue it", r.message);
s = board("e3b", { aiAutoPick: false });
applyOps(s, [{ op: "upsert", card: { id: "T-1", owner: "riya" } }, { op: "pick", id: "T-1" }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-a"));
expireClaims(s, Date.now() + 30 * HOUR);
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-a"));
check(r.ok && s.cards["T-1"].owner === "riya", "the same agent claims it again without a new queue, even where the board never auto-picks", r.message);

s = worked("e4");
expireClaims(s, Date.now() + 30 * HOUR);
r = applyOps(s, [{ op: "handoff", id: "T-1", to: "agent-b", note: "yours" }], A("agent-a"));
c = s.cards["T-1"];
check(r.ok && c.owner === "agent-b" && !c.claim && c.workers.length === 0 && c.waiting?.to === "agent-b" && c.progress.note === "chart drawn, legend next", "the old holder hands ended work on without reclaiming it; nobody is said to be working", { r: r.message, owner: c.owner, waiting: c.waiting, workers: c.workers });
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-b"));
check(r.ok && s.cards["T-1"].claim?.by === "agent-b" && !s.cards["T-1"].waiting, "the new holder then claims it", r.message);
s = worked("e4b");
expireClaims(s, Date.now() + 30 * HOUR);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", owner: "agent-c" } }], riya);
check(r.ok && !s.cards["T-1"].claim && applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-c")).ok, "a person reassigns ended work in one action");

s = worked("e5", [{ op: "claim", id: "T-1", hours: 2 }]);
const at = Date.parse(s.cards["T-1"].claim.at);
s.cards["T-1"].claim.heartbeat = new Date(at + 1.9 * HOUR).toISOString();
check(expireClaims(s, at + 1.99 * HOUR).length === 0, "declared hours still hold through the silence rule");
r = applyOps(s, [{ op: "extend", id: "T-1", hours: 3, note: "tests are slow" }], A("agent-a"));
check(r.ok && Date.parse(s.cards["T-1"].claim.deadline) > Date.now() + 2.9 * HOUR && s.cards["T-1"].progress.attempt === 1, "extending before the end moves the deadline", s.cards["T-1"].claim);
check(expireClaims(s, at + 2.5 * HOUR).length === 0, "and the claim is still alive past the old deadline");
expireClaims(s, Date.now() + 4 * HOUR);
check(s.cards["T-1"].expired.at(-1).cause === "deadline" && s.cards["T-1"].waiting?.cause === "deadline" && s.cards["T-1"].column === "in_progress", "it ends at the extended deadline, keeping the work", s.cards["T-1"].waiting);
r = applyOps(s, [{ op: "extend", id: "T-1", hours: 3, note: "too late" }], A("agent-a"));
check(r.ok && s.cards["T-1"].claim?.attempt === 2 && r.notes.some((n) => /claimed it for you again/.test(n)), "an extension starts a new attempt rather than reviving the ended one", r);

s = worked("e6");
r = applyOps(s, [{ op: "release", id: "T-1", note: "out of scope" }], A("agent-a"));
check(r.ok && s.cards["T-1"].column === "todo" && !s.cards["T-1"].owner && !s.cards["T-1"].waiting, "a release still puts it back in To Do, unowned", s.cards["T-1"]);
s = worked("e6b");
r = applyOps(s, [{ op: "release", id: "T-1", rollback: true, note: "wrong direction" }], riya);
check(r.ok && s.cards["T-1"].column === "todo" && !s.cards["T-1"].waiting && s.activity.some((a) => a.op === "rollback"), "a rollback still rolls back and frees it", s.cards["T-1"]);
s = worked("e6c");
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", decision: "Which colour should the legend be?" } }], A("agent-a"));
c = s.cards["T-1"];
check(r.ok && c.column === "todo" && !c.owner && !c.claim && !c.waiting && c.resume?.from === "agent-a" && c.expired.at(-1).cause === "decision", "a claim that ends for a person's answer still goes back to To Do", c);

const okScript = path.join(tmp, "wake-ok.mjs");
fs.writeFileSync(okScript, `import fs from "node:fs"; let d = ""; process.stdin.on("data", (c) => (d += c)); process.stdin.on("end", () => fs.appendFileSync(process.argv[2], d));`);
const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const watch = (file, actor, extra, hookInput) => new Promise((resolve) => {
  const p = spawn(process.execPath, [path.join(root, "dist", "index.js"), "board-watch", "--state", file, "--actor", actor, ...extra], { stdio: ["pipe", "pipe", "pipe"] });
  let err = "", out = "";
  p.stderr.on("data", (d) => (err += d));
  p.stdout.on("data", (d) => (out += d));
  p.on("exit", (code) => resolve({ code, err, out }));
  p.stdin.end(hookInput ? JSON.stringify(hookInput) : "");
});
const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf-8").split("\n").filter(Boolean).length : 0);
async function running(name, hours) {
  const b = createBoard({ boardId: name, title: name, policy: { aiAutoPick: true } });
  applyOps(b, [{ op: "upsert", card: { id: "T-1", title: "Draw the chart", sections: sec, checks: PROVEN } }], riya);
  applyOps(b, [{ op: "claim", id: "T-1", hours }], A("agent-w"));
  const f = path.join(tmp, name, "board-state.json");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  await saveBoard(f, b);
  return f;
}
const pause = (ms) => new Promise((res) => setTimeout(res, ms));

let f = await running("w1", 0.0003);
await pause(1400);
let woke = path.join(tmp, "woke-1.txt");
const wake = (w) => ["--once", "--run", `"${process.execPath}" "${okScript}" "${w}"`];
const hashBefore = sha(f);
let w = await watch(f, "agent-w", wake(woke));
check(w.code === 0 && lines(woke) === 1 && /actor "agent-w"/.test(fs.readFileSync(woke, "utf-8")), "a sweep after the deadline wakes the holder with the fixed sentence", { w, said: fs.existsSync(woke) && fs.readFileSync(woke, "utf-8") });
check(sha(f) === hashBefore, "and the watcher wrote nothing to the board file");
w = await watch(f, "agent-w", wake(woke));
check(w.code === 0 && lines(woke) === 1, "the next sweep does not repeat it", { w, n: lines(woke) });
await loadBoardLive(f);
w = await watch(f, "agent-w", wake(woke));
check(JSON.parse(fs.readFileSync(f, "utf-8")).cards["T-1"].expired?.length === 1 && lines(woke) === 1, "once the board saves the same end, it is the same notice: no second wake", { n: lines(woke) });

f = await running("w2", 0.0007);
woke = path.join(tmp, "woke-2.txt");
const mtimeBefore = fs.statSync(f).mtimeMs;
w = await watch(f, "agent-w", ["--run", `"${process.execPath}" "${okScript}" "${woke}"`, "--interval", "1", "--max-hours", "0.0016"]);
check(fs.statSync(f).mtimeMs === mtimeBefore && lines(woke) === 1, "the launcher wakes the holder when the deadline passes without any file change, and only once", { lines: lines(woke), w });

f = await running("w3", 0.0007);
w = await watch(f, "agent-w", ["--interval", "1", "--max-hours", "0.0016"]);
check(w.code === 2 && /Check the updates in the project board/.test(w.err), "the hook form exits 2 with the sentence once the deadline passes", w);

f = await running("w4", 0.0006);
w = await watch(f, "agent-w", ["--for", "codex-prompt"]);
const early = w.out;
await pause(2300);
w = await watch(f, "agent-w", ["--for", "codex-prompt"]);
check(early === "" && /Check the updates in the project board/.test(w.out), "the Codex prompt form says nothing before the deadline and the notice after it", { early, late: w.out });

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
