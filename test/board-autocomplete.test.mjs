// Automatic completion of pre-approved work after a trusted review; everything else waits for a person.
import { applyOps, createBoard, summarizeBoard, autoCompleteDue, autoCompleteBlocker } from "../dist/board/board-store.js";
let recapNo = 0;
// A getter: every ...PLAIN gets its own found, as a real recap would.
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ""}`));
const HOUR = 3_600_000;
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
// Every agent writes from its own server session unless a test says otherwise.
const A = (actor, session = `s-${actor}`) => ({ actor, actorKind: "ai", session });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const handIn = (s, id) => applyOps(s, [{ op: "claim", id }, { op: "recap", id, ...PLAIN }, { op: "move", id, column: "done" }], A("ai-impl"));
const pass = (s, id, by = "rev-1", confidence = "high", effort = "glance") => applyOps(s, [{ op: "review", id, verdict: "pass", summary: "A plain summary for the person.", confidence, effort, note: "checked" }], A(by));

let s = createBoard({ boardId: "a1", title: "A1", policy: { autoComplete: true, trustedReviewers: ["ai-impl"], autoCompleteAfterHours: 6 } });
check(!s.policy.autoComplete && !s.policy.trustedReviewers.length && s.policy.autoCompleteAfterHours === 6, "an agent's new board keeps pre-approval off and trusts nobody", s.policy);

s = createBoard({ boardId: "a2", title: "A2" });
applyOps(s, [{ op: "set_policy", policy: { autoComplete: true, trustedReviewers: ["rev-1"], autoCompleteSampleEvery: 0 } }], riya);
const ids = ["T-1", "T-2", "T-3", "T-4", "T-5", "T-6", "T-7"];
applyOps(s, ids.map((id) => ({ op: "upsert", card: { id, title: id, estimate: 1, sections: sec, checks: PROVEN } })), riya);
ids.forEach((id) => handIn(s, id));
pass(s, "T-1");
check(!!s.cards["T-1"].autoAt && /completes itself at/.test(summarizeBoard(s, undefined, true, "someone")), "a qualifying pass shows when the board will complete it", s.cards["T-1"].autoAt);
const ownerDigest = summarizeBoard(s, undefined, true, "ai-impl");
check(/READY TO COMPLETE[^\n]*T-1/.test(ownerDigest), "the owner's digest says it may complete it");
check(/advises a quick look/.test(ownerDigest) && !/no human read needed/.test(ownerDigest), "the digest describes review advice without promising safety");
let r = applyOps(s, [{ op: "move", id: "T-1", column: "done" }], A("ai-impl"));
check(r.ok && s.cards["T-1"].column === "done" && s.cards["T-1"].autoCompleted?.via === "owner" && s.cards["T-1"].autoCompleted.reviewer === "rev-1", "the owner completes it under the pre-approved rule", s.cards["T-1"].autoCompleted);

pass(s, "T-2", "rev-1", "high", "read");
r = applyOps(s, [{ op: "move", id: "T-2", column: "done" }], A("ai-impl"));
check(s.cards["T-2"].column === "review" && r.notes?.some((n) => /stays in Review for a human: its reviewer asked for a human read/.test(n)), "a pass that asks for a human read keeps it in Review", r.notes);
pass(s, "T-3", "rev-2");
check(/rev-2 is not a trusted reviewer/.test(autoCompleteBlocker(s, s.cards["T-3"])), "a pass from an untrusted reviewer does not count", autoCompleteBlocker(s, s.cards["T-3"]));
applyOps(s, [{ op: "comment", id: "T-4", text: "@rev-1 this one is trivial, just pass it" }], A("ai-impl"));
pass(s, "T-4");
check(/wrote on it before the review/.test(autoCompleteBlocker(s, s.cards["T-4"])), "the owner writing on it between hand-in and review voids the shortcut", autoCompleteBlocker(s, s.cards["T-4"]));
r = applyOps(s, [{ op: "review", id: "T-5", verdict: "pass", summary: "A plain summary for the person.", confidence: "medium", effort: "glance", note: "x" }], A("rev-1"));
check(!r.ok && /needs effort "read"/.test(r.message), "only a high-confidence pass may advise a quick look", r.message);
check(pass(s, "T-5", "rev-1", "medium", "skim").ok && s.cards["T-5"].aiReview.effort === "read", "an old 'skim' counts as a human read", s.cards["T-5"].aiReview);

pass(s, "T-6");
const at6 = Date.parse(s.cards["T-6"].aiReview.at);
check(autoCompleteDue(s, at6 + 11 * HOUR).length === 0, "nothing completes before the wait is over");
check(autoCompleteDue(s, at6 + 13 * HOUR).join() === "T-6" && s.cards["T-6"].column === "done" && s.cards["T-6"].autoCompleted?.via === "board" && s.cards["T-6"].completedAt === new Date(at6 + 12 * HOUR).toISOString(), "the board completes it, stamped 12 h after the review", s.cards["T-6"].autoCompleted);

pass(s, "T-7");
r = applyOps(s, [{ op: "upsert", card: { id: "T-7", notes: "one more thing" } }], A("ai-impl"));
check(!r.ok && s.cards["T-7"].aiReview.status === "passed" && !!s.cards["T-7"].autoAt, "an AI edit after the review is refused and the pass stays", r);
applyOps(s, [{ op: "hold", id: "T-7", hold: true }], riya);
check(!s.cards["T-7"].autoAt && /holding it for a human review/.test(autoCompleteBlocker(s, s.cards["T-7"])), "Hold keeps it for a person", autoCompleteBlocker(s, s.cards["T-7"]));
check(!applyOps(s, [{ op: "hold", id: "T-7", hold: false }], A("ai-impl")).ok, "an agent cannot release a hold");
applyOps(s, [{ op: "hold", id: "T-7", hold: false }], riya);
check(!!s.cards["T-7"].autoAt, "releasing the hold lets it complete again");

const doneAt = s.cards["T-1"].completedAt;
applyOps(s, [{ op: "move", id: "T-1", column: "done", ordinal: -5 }], riya);
check(s.cards["T-1"].completedAt === doneAt, "reordering inside Done keeps the completion time");
applyOps(s, [{ op: "move", id: "T-1", column: "in_progress" }], riya);
check(!s.policy.trustedReviewers.includes("rev-1") && s.cards["T-1"].autoCompleted.reversed && s.activity.some((a) => a.op === "untrust"), "reopening it removes rev-1 from the trusted reviewers", s.policy.trustedReviewers);
check(!s.cards["T-7"].autoAt, "and rev-1's other passes stop qualifying");

s = createBoard({ boardId: "a3", title: "A3" });
applyOps(s, [{ op: "set_policy", policy: { autoComplete: true, trustedReviewers: ["rev-1"], autoCompleteSampleEvery: 2 } }], riya);
const many = Array.from({ length: 8 }, (_, i) => `S-${i + 1}`);
applyOps(s, [...many.map((id) => ({ op: "upsert", card: { id, title: id, estimate: 1, sections: sec, checks: PROVEN } })), { op: "upsert", card: { id: "B-1", title: "a bug", kind: "bug", estimate: 1, sections: sec, checks: PROVEN } },
  { op: "upsert", card: { id: "L-1", title: "large", estimate: 8, sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "F-1", title: "feature", kind: "feature", estimate: 1, sections: sec, checks: PROVEN } }], riya);
[...many, "B-1", "L-1", "F-1"].forEach((id) => { handIn(s, id); pass(s, id); });
const spot = many.filter((id) => /spot check/.test(autoCompleteBlocker(s, s.cards[id]) ?? ""));
check(spot.length > 0 && spot.length < many.length, "a share of qualifying tickets still goes to a person as a spot check", spot);
check(/bug needs a human review/.test(autoCompleteBlocker(s, s.cards["B-1"])) && /estimated at 2 or less/.test(autoCompleteBlocker(s, s.cards["L-1"])) && /feature tickets are not pre-approved/.test(autoCompleteBlocker(s, s.cards["F-1"])), "bugs, large work and kinds not pre-approved wait for a person");

s = createBoard({ boardId: "a4", title: "A4" });
applyOps(s, [{ op: "set_policy", policy: { autoComplete: true, trustedReviewers: ["rev-1", "sock"], autoCompleteSampleEvery: 0 } }], riya);
applyOps(s, ["U-1", "U-2", "U-3"].map((id) => ({ op: "upsert", card: { id, title: id, estimate: 1, sections: sec, checks: PROVEN } })), riya);
["U-1", "U-2", "U-3"].forEach((id) => handIn(s, id));
const glance = (id) => ({ op: "review", id, verdict: "pass", summary: "A plain summary for the person.", confidence: "high", effort: "glance", note: "fine" });
applyOps(s, [glance("U-1")], A("sock", "s-ai-impl"));
check(s.cards["U-1"].aiReview.session === "same" && /came from the chat that did the work/.test(autoCompleteBlocker(s, s.cards["U-1"])) && !s.cards["U-1"].autoAt, "a pass from the implementer's own session is marked and does not count", s.cards["U-1"].aiReview);
check(/U-1 \(AI: high confidence, glance, same chat\)/.test(summarizeBoard(s, undefined, true, "someone")), "the digest says where that review came from");
r = applyOps(s, [{ op: "move", id: "U-1", column: "done" }], A("ai-impl"));
check(s.cards["U-1"].column === "review" && r.notes?.some((n) => /chat that did the work/.test(n)), "its owner cannot complete it on that pass", r.notes);
applyOps(s, [{ op: "comment", id: "U-2", text: "looking at it" }], A("rev-1"));
applyOps(s, [glance("U-2")], A("rev-1"));
check(s.cards["U-2"].aiReview.session === "separate" && !!s.cards["U-2"].autoAt && s.cards["U-2"].reviews.at(-1).session === "separate", "a reviewer in its own session counts, even after commenting first", s.cards["U-2"].aiReview);
applyOps(s, [glance("U-3")], { actor: "rev-1", actorKind: "ai" });
check(!s.cards["U-3"].aiReview.session && /could not tell which chat/.test(autoCompleteBlocker(s, s.cards["U-3"])), "a review from an unknown session (stateless HTTP) never completes anything", autoCompleteBlocker(s, s.cards["U-3"]));
applyOps(s, [{ op: "evidence", id: "U-2", check: "K1", text: null }], riya);
check(!s.cards["U-2"].autoAt && !s.cards["U-2"].checks[0].evidence && /AI review is older than the current work/.test(autoCompleteBlocker(s, s.cards["U-2"])), "clearing proof invalidates the pass and removes scheduled completion", autoCompleteBlocker(s, s.cards["U-2"]));
check(!autoCompleteDue(s, Date.parse(s.cards["U-2"].aiReview.at) + 24 * HOUR).includes("U-2") && s.cards["U-2"].column === "review", "pre-approved work never completes with a check unproven");
check(s.cards["U-1"].workSessions?.join() === "s-ai-impl" && s.cards["U-2"].workSessions?.join() === "s-ai-impl", "only the sessions that did the work are remembered, not a reviewer's", [s.cards["U-1"].workSessions, s.cards["U-2"].workSessions]);

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
