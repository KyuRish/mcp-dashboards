// Reviewer agents: named by a person, given waiting reviews, and named in the hand-in reply.
import { applyOps, createBoard, summarizeBoard, needsYou, unseenFor, recordSeen, peekBoard } from "../dist/board/board-store.js";
let recapNo = 0;
// A getter: every ...PLAIN gets its own found, as a real recap would.
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 500) : ""}`));
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
const H = (actor) => ({ actor, actorKind: "human", deviceKey: `k-${actor}-0123456789abcdef` });
const A = (actor) => ({ actor, actorKind: "ai" });
const handIn = (s, id, actor) => applyOps(s, [{ op: "claim", id }, { op: "recap", id, ...PLAIN }, { op: "move", id, column: "review" }], A(actor));

let s = createBoard({ boardId: "rv1", title: "RV1" });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "one", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "T-2", title: "two", sections: sec, checks: PROVEN } }], H("riya"));
let r = handIn(s, "T-1", "builder");
check(r.ok && s.cards["T-1"].column === "review" && s.cards["T-1"].aiReview?.status === "pending", "builder hands T-1 in to Review", r);
check(r.notes?.some((n) => /T-1: start its AI review now: a fresh subagent that did not do the work/.test(n) && /after 24 h a person approves/.test(n)), "the reply asks for a fresh reviewer subagent at once", r.notes);
r = applyOps(s, [{ op: "claim", id: "T-2" }, { op: "recap", id: "T-2", ...PLAIN }, { op: "move", id: "T-2", column: "done" }], A("builder"));
check(r.ok && s.cards["T-2"].column === "review" && r.notes?.some((n) => /T-2: start its AI review now/.test(n)), "a hand-in by a move to Done gets the same line", r.notes);

r = applyOps(s, [{ op: "set_policy", policy: { aiReviewers: ["checker"] } }], A("builder"));
check(!r.ok && (s.policy.aiReviewers ?? []).length === 0, "an agent cannot name a reviewer agent", r.message);
const seeded = createBoard({ boardId: "rv2", title: "RV2", policy: { aiReviewers: ["checker"] } });
check(seeded.policy.aiReviewers.length === 0, "a board's creator (the AI) cannot seed reviewer agents", seeded.policy.aiReviewers);
r = applyOps(s, [{ op: "set_policy", policy: { aiReviewers: ["checker"] } }], H("riya"));
check(r.ok && s.policy.aiReviewers.join() === "checker", "a person names checker as the reviewer agent", s.policy.aiReviewers);

const wake = unseenFor(s, "checker");
check(wake.some((k) => k.startsWith("peer:T-1:")) && wake.some((k) => k.startsWith("peer:T-2:")), "the reviewer agent's watcher sees both reviews as new", wake);
check(!unseenFor(s, "other").some((k) => k.startsWith("peer:")), "another agent is not woken for reviews", unseenFor(s, "other"));
const dg = summarizeBoard(s, undefined, true, "checker");
check(/REVIEWS FOR YOU, a person made you this board's reviewer agent/.test(dg) && /T-1 \[none\] "one"/.test(dg), "its digest lists them as REVIEWS FOR YOU", dg);
const og = summarizeBoard(s, undefined, true, "other");
check(/Reviews waiting for the board's reviewer agent \(you may take one it is slow on\): T-1, T-2\./.test(og) && !/AI PEER REVIEW NEEDED/.test(og), "other agents see them in one line of ids they may take", og);
check(!needsYou(s, "other").some((l) => /REVIEW/.test(l)) && !/review waiting/.test(peekBoard(s, "other")), "other agents' write replies and peeks do not carry them", [needsYou(s, "other"), peekBoard(s, "other")]);
check(/REVIEWS FOR YOU as the board's reviewer agent: T-1, T-2/.test(needsYou(s, "checker").join("\n")), "its write replies list them too", needsYou(s, "checker"));
check(/2 review waitings? \(T-1, T-2\)|review waiting/.test(peekBoard(s, "checker")), "peek counts them for it", peekBoard(s, "checker"));
recordSeen(s, "checker", wake);
check(!unseenFor(s, "checker").some((k) => k.startsWith("peer:")), "once a reply carried them, it is not woken for them again", unseenFor(s, "checker"));

applyOps(s, [{ op: "upsert", card: { id: "T-3", title: "three", sections: sec, checks: PROVEN } }], H("riya"));
r = handIn(s, "T-3", "builder");
check(r.ok && r.notes?.some((n) => /T-3: checker \(the board's reviewer agent\) reviews it; do not start a reviewer of your own/.test(n)) && !r.notes.some((n) => /start its AI review now/.test(n)), "the reply names the reviewer agent instead", r.notes);
check(unseenFor(s, "checker").some((k) => k.startsWith("peer:T-3:")), "and the reviewer agent is woken for the new hand-in", unseenFor(s, "checker"));

applyOps(s, [{ op: "upsert", card: { id: "T-4", title: "four", sections: sec, checks: PROVEN } }], H("riya"));
r = handIn(s, "T-4", "checker");
check(r.ok && r.notes?.some((n) => /T-4: start its AI review now/.test(n)), "the reviewer agent's own hand-in asks for a fresh subagent", r.notes);
check(!/T-4/.test(needsYou(s, "checker").join("\n")) && !unseenFor(s, "checker").some((k) => k.startsWith("peer:T-4:")), "and it is not listed or woken for its own work", needsYou(s, "checker"));
r = applyOps(s, [{ op: "review", id: "T-3", verdict: "pass", confidence: "high", effort: "read", summary: "It does what the ticket asks.", note: "checked K1 against its evidence" }], A("checker"));
check(r.ok && s.cards["T-3"].aiReview?.status === "passed", "the reviewer agent passes T-3", r);

applyOps(s, [{ op: "set_policy", policy: { aiReviewers: [] } }], H("riya"));
applyOps(s, [{ op: "upsert", card: { id: "T-5", title: "five", sections: sec, checks: PROVEN } }], H("riya"));
r = handIn(s, "T-5", "builder");
check(r.ok && r.notes?.some((n) => /T-5: start its AI review now/.test(n)) && !/REVIEWS FOR YOU/.test(summarizeBoard(s, undefined, true, "checker")), "with no reviewer agent, it is back to a subagent and checker is an ordinary agent", r.notes);

applyOps(s, [{ op: "upsert", card: { id: "T-6", title: "six", sections: sec, checks: PROVEN } }], H("riya"));
r = applyOps(s, [{ op: "recap", id: "T-6", ...PLAIN }, { op: "move", id: "T-6", column: "review" }], H("riya"));
check(r.ok && !(r.notes ?? []).some((n) => /AI review now|reviewer agent/.test(n)), "a person's hand-in is not told to start a reviewer", r.notes);
const off = createBoard({ boardId: "rv3", title: "RV3", policy: { aiPeerReview: false } });
applyOps(off, [{ op: "upsert", card: { id: "T-1", title: "one", sections: sec, checks: PROVEN } }], H("riya"));
r = handIn(off, "T-1", "builder");
check(r.ok && !(r.notes ?? []).some((n) => /AI review now|reviewer agent/.test(n)), "a board without AI review says nothing about a reviewer", r.notes);

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
