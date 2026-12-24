// The digest, health counts and status projection agree on where a ticket stands; a lifecycle fact outranks an older progress note.
import { applyOps, createBoard, summarizeBoard, boardHealth, expireClaims, statusOf } from "../dist/board/board-store.js";
import { cardStatus } from "../dist/board/board-status.js";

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
const status = (s, id = "T-1") => statusOf(s, s.cards[id]);

function board(id) {
  const s = createBoard({ boardId: id, title: id, policy: { aiAutoPick: true } });
  applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Draw the chart", sections: sec, checks: PROVEN } }], riya);
  return s;
}

let s = board("s1");
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "progress", id: "T-1", note: "drawing the axes" }], A("helper"));
let st = status(s);
check(st.phase === "working" && st.holder === "helper" && st.now?.note === "drawing the axes" && !st.earlier && st.active && st.flow, "a note written under the live claim is Now", st);
check(st.claimLeftMs > 4 * HOUR && st.noteAgeMs < 5000, "claim time left and the note's age are separate numbers", { left: st.claimLeftMs, age: st.noteAgeMs });

applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: "test run by the helper: pass" }, { op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], A("helper"));
st = status(s);
check(st.phase === "review" && !st.now && st.earlier?.note === "drawing the axes" && !st.active && st.flow, "in review the note is earlier progress and nobody is working", st);
applyOps(s, [{ op: "review", id: "T-1", verdict: "changes", summary: "The legend is missing.", note: "add the legend" }], A("reviewer"));
st = status(s);
check(st.phase === "waiting" && st.waiting?.kind === "returned" && !st.now && st.earlier?.note === "drawing the axes" && !st.active && st.flow && /waiting for pickup/.test(st.label), "sent back: waiting for pickup; the old note is only earlier progress", st);
applyOps(s, [{ op: "claim", id: "T-1" }], A("helper"));
st = status(s);
check(st.phase === "working" && st.holder === "helper" && !st.now && st.earlier?.note === "drawing the axes" && st.active, "claimed again: a live claim alone does not make the note from before it current", st);
applyOps(s, [{ op: "progress", id: "T-1", note: "adding the legend" }], A("helper"));
st = status(s);
check(st.now?.note === "adding the legend" && !st.earlier, "a note written after the claim is Now", st);

s = board("s3");
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "progress", id: "T-1", note: "halfway" }], A("helper"));
expireClaims(s, Date.now() + 6 * HOUR);
st = status(s);
check(st.phase === "waiting" && st.waiting?.kind === "ended" && !st.waiting.virtual && !st.now && st.earlier?.note === "halfway" && /Claim ended - work kept/.test(st.label), "an ended claim: waiting, the note is earlier progress", st);
let h = boardHealth(s);
check(h.active === 0 && h.waiting.includes("T-1") && h.byColumn.in_progress === 1, "active workers exclude it; its column still counts it", h);

s = board("s4");
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "progress", id: "T-1", note: "same batch" }], A("helper"));
const tie = s.cards["T-1"];
delete tie.progress.order;
delete tie.claim.order;
delete tie.movedOrder;
tie.progress.at = tie.claim.at;
tie.movedAt = tie.claim.at;
check(status(s).now?.note === "same batch", "a note of the same instant written under this attempt is current", status(s));
tie.progress.attempt = tie.claim.attempt - 1;
check(!status(s).now && status(s).earlier?.note === "same batch", "from an earlier attempt it is not", status(s));
delete tie.progress.attempt;
check(!status(s).now, "a note with no recorded attempt, at the same instant, is not guessed current", status(s));

s = board("s5");
applyOps(s, [{ op: "upsert", card: { id: "T-1", owner: "riya", column: "in_progress" } }, { op: "progress", id: "T-1", note: "doing it myself" }], riya);
st = status(s);
check(!s.cards["T-1"].claim && st.phase === "direct" && st.now?.note === "doing it myself" && st.active && st.flow, "a person working directly has no claim and a current note", { claim: s.cards["T-1"].claim, st });

applyOps(s, [{ op: "move", id: "T-1", column: "review" }], riya);
applyOps(s, [{ op: "review", id: "T-1", verdict: "changes", note: "the legend is missing" }], riya);
check(status(s).phase === "waiting" && status(s).waiting?.to === undefined && status(s).earlier?.note === "doing it myself", "a person's own work sent back waits for the person", status(s));
applyOps(s, [{ op: "progress", id: "T-1", note: "adding the legend" }], riya);
st = status(s);
check(st.phase === "direct" && st.now?.note === "adding the legend" && !s.cards["T-1"].waiting, "their own progress note picks it up again", st);

s = board("s7");
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "evidence", id: "T-1", check: "K1", text: "test run by the helper: pass" }, { op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], A("helper"));
const startedAt = s.cards["T-1"].startedAt;
applyOps(s, [{ op: "review", id: "T-1", verdict: "changes", summary: "The legend is missing.", note: "add it" }], A("reviewer"));
check(s.cards["T-1"].startedAt === startedAt && status(s).flow && boardHealth(s).byColumn.in_progress === 1 && boardHealth(s).active === 0, "the start time, the flow count and the column count survive the return", { startedAt: s.cards["T-1"].startedAt, was: startedAt });
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], A("helper"));
check(s.cards["T-1"].startedAt === startedAt, "and so does it through the next hand-in, so cycle time runs from the first start");

s = board("s8");
applyOps(s, [{ op: "claim", id: "T-1" }], A("helper"));
const stored = s.cards["T-1"].claim;
stored.heartbeat = new Date(Date.now() - 6 * HOUR).toISOString();
const snapshot = JSON.stringify(s);
st = status(s);
const dg = summarizeBoard(s, undefined, true, "helper");
h = boardHealth(s);
check(st.phase === "waiting" && st.waiting?.virtual === true && st.waiting.kind === "ended" && h.waiting.includes("T-1") && h.active === 0, "status and health both read it as ended", { st, h: h.waiting });
check(/WAITING FOR YOUR PICKUP[\s\S]*T-1/.test(dg) && !/YOUR WORK IN PROGRESS/.test(dg), "so does the digest", dg);
check(JSON.stringify(s) === snapshot, "reading changes nothing");

const env = { nowMs: Date.parse("2026-01-02T00:00:00Z"), kindOf: (c) => (c === "doing" ? "started" : "unstarted"), stageOf: () => undefined, isHuman: (actor) => actor === "a", claimEnds: (cl) => Date.parse(cl.at) + HOUR };
const bare = { column: "doing", owner: "a", movedAt: "2026-01-01T00:00:00Z", progress: { note: "x", by: "a", at: "2026-01-01T00:30:00Z" }, claim: { by: "a", attempt: 1, at: "2026-01-01T00:00:00Z", v: 3 } };
check(cardStatus(bare, env).phase === "waiting" && cardStatus(bare, env).waiting?.virtual === true, "an ended claim reads as waiting from the rules alone");
check(cardStatus({ ...bare, claim: undefined }, env).now?.note === "x" && cardStatus({ ...bare, claim: undefined }, env).phase === "direct", "and a note with nothing after it is current");

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
