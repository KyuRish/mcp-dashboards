// Decision alignment and read-basis tokens: reconcile, the hand-in, pass and completion gates, batch ordering and rollback.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as store from "../dist/board/board-store.js";

const { applyOps, createBoard, saveBoard, loadBoard, autoCompleteBlocker, autoCompleteDue } = store;
// Missing from an older build: its checks fail one by one instead of the whole file.
const basisOf = store.basisOf ?? (() => "");
const alignmentOf = store.alignmentOf ?? (() => ({ blocked: false, open: [], pending: [], staleChecks: [] }));

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { fails++; console.error("FAIL", m); };
const check = (cond, m, extra) => (cond ? ok(m) : fail(`${m} ${extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ""}`));
const HOUR = 3_600_000;
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
let recapNo = 0;
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };
const A = (actor, session) => ({ actor, actorKind: "ai", ...(session ? { session } : {}) });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const impl = A("impl", "chat-impl"), rev = A("rev", "chat-rev"), helper = A("helper", "chat-helper");
const withBasis = (who, ...tokens) => ({ ...who, basis: tokens });
// The caller read the ticket just now: the token of its current state.
const cur = (s, who = impl, id = "T-1") => withBasis(who, basisOf(s.cards[id]));
const PASS = { op: "review", id: "T-1", verdict: "pass", confidence: "high", effort: "read", summary: "It does what the ticket asks.", note: "checked the evidence" };
let proofNo = 0;
const prove = (id = "T-1", k = "K1") => ({ op: "evidence", id, check: k, text: `test case_${k.toLowerCase()}_${++proofNo}: pass` });

function setup(policy = {}) {
  const s = createBoard({ boardId: "basis", title: "Basis", policy });
  applyOps(s, [
    { op: "upsert", card: { id: "T-1", title: "Show the total", sections: sec, checks: ["the page shows the total", "the total matches the ledger"] } },
    { op: "upsert", card: { id: "T-2", title: "Export the total", sections: sec, checks: ["the export has the total"] } },
  ], riya);
  applyOps(s, [{ op: "claim", id: "T-1" }, prove("T-1", "K1"), prove("T-1", "K2")], impl);
  return s;
}
const handIn = (s, who = impl, extra = []) => applyOps(s, [...extra, { op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], who);
const proofOf = (s, k) => JSON.stringify(s.cards["T-1"].checks.find((c) => c.id === k)?.evidence);

let s = setup();
let r = applyOps(s, [{ op: "decide", id: "T-1", text: "Totals stay in whole units, as built." }], impl);
const k1 = proofOf(s, "K1");
r = handIn(s, cur(s));
check(!r.ok && /not aligned with D1/.test(r.message ?? "") && s.cards["T-1"].column === "in_progress", "hand-in waits for alignment", r.message);
r = applyOps(s, [{ op: "comment", id: "T-1", text: "Noted, aligned." }, { op: "heartbeat", id: "T-1" }, { op: "progress", id: "T-1", note: "aligning" }], impl);
check(r.ok && alignmentOf(s, s.cards["T-1"]).open.length === 1, "a comment, heartbeat or progress note never clears it", alignmentOf(s, s.cards["T-1"]));
r = applyOps(s, [{ op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1" }] }], cur(s));
check(!r.ok && /after/.test(r.message ?? ""), "a bare acknowledgment without a change is refused", r.message);
r = applyOps(s, [{ op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1", unchanged: "The build already uses whole units." }] }], cur(s));
check(r.ok && s.cards["T-1"].align[0].done?.unchanged === "The build already uses whole units.", "an unchanged part is kept with a reason", r.message ?? s.cards["T-1"].align);
r = handIn(s, cur(s));
check(r.ok && s.cards["T-1"].column === "review" && proofOf(s, "K1") === k1, "hand-in passes with the compatible proof it had", r.message);

s = setup();
applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], impl);
applyOps(s, [{ op: "decide", id: "T-1", text: "Show the total in tenths.", scope: ["T-1:solution"] }], impl);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", sections: { solution: "Round to tenths." } } }, { op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "solution", unchanged: "no change" }] }], cur(s));
check(!r.ok, "a part changed after the choice cannot be kept as unchanged", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", sections: { solution: "Round to tenths." } } }, { op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1:solution" }] }], cur(s));
check(r.ok && !!s.cards["T-1"].align[0].done && !s.cards["T-1"].align[0].done.unchanged, "an updated part reconciles, named with its ticket", r.message);
let a = alignmentOf(s, s.cards["T-1"]);
check(a.staleChecks.join() === "K1,K2" && a.staleRecap, "the changed requirement stales its proof and recap", a);
r = applyOps(s, [{ op: "move", id: "T-1", column: "review" }], cur(s));
check(!r.ok && /older than a change/.test(r.message ?? ""), "stale proof cannot be handed in", r.message);
r = handIn(s, cur(s), [prove("T-1", "K1"), prove("T-1", "K2")]);
check(r.ok && s.cards["T-1"].column === "review", "fresh proof and recap hand it in", r.message);

s = setup();
applyOps(s, [{ op: "decide", id: "T-1", text: "The ledger match uses the posted ledger.", scope: ["T-1:K2"] }], impl);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", checks: ["the page shows the total", "the total matches the posted ledger"] } }, { op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "K2" }] }], cur(s, riya));
a = alignmentOf(s, s.cards["T-1"]);
check(r.ok && !a.staleChecks.includes("K1") && !!s.cards["T-1"].checks.find((c) => c.id === "K1").evidence, "the unaffected check keeps its proof", r.message ?? a);
check(r.ok && !s.cards["T-1"].checks.find((c) => c.text === "the total matches the posted ledger")?.evidence, "the changed check has no proof yet", s.cards["T-1"].checks);

s = setup();
applyOps(s, [{ op: "decide", id: "T-1", text: "Use tenths." }], impl);
let v0 = s.version;
r = handIn(s, cur(s), [prove("T-1", "K1"), prove("T-1", "K2"), { op: "upsert", card: { id: "T-1", sections: { solution: "Tenths." } } }, { op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1" }] }]);
check(!r.ok && s.version === v0 && s.cards["T-1"].column === "in_progress" && s.cards["T-1"].sections.solution.text === "s", "proof written before the change in the same batch is refused, and nothing is kept", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", sections: { solution: "Tenths." } } }, { op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1" }] },
  { op: "recap", id: "T-1", ...PLAIN }, prove("T-1", "K1"), prove("T-1", "K2"), { op: "move", id: "T-1", column: "review" }], cur(s));
check(r.ok && s.cards["T-1"].column === "review", "a recap written after the change stays valid when fresh proof follows it in the batch", r.message);
s = setup();
applyOps(s, [{ op: "decide", id: "T-1", text: "Use tenths." }], impl);
r = handIn(s, cur(s), [{ op: "upsert", card: { id: "T-1", sections: { solution: "Tenths." } } }, { op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1" }] }, prove("T-1", "K1"), prove("T-1", "K2")]);
check(r.ok && s.cards["T-1"].column === "review", "change, reconcile, proof, recap and hand-in in that order pass in one batch", r.message);
s = setup({ aiPeerReview: false });
applyOps(s, [{ op: "decide", id: "T-1", text: "Use tenths." }], impl);
handIn(s, cur(s), [{ op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1", unchanged: "already tenths" }] }]);
v0 = s.version;
r = applyOps(s, [{ op: "move", id: "T-1", column: "done" }, { op: "section", id: "T-1", key: "solution", text: "Changed after approval." }], cur(s, riya));
check(!r.ok && s.version === v0 && s.cards["T-1"].column === "review", "a change after the completion in the same batch refuses the whole batch", r.message);
r = applyOps(s, [{ op: "move", id: "T-1", column: "in_progress" }], cur(s, riya));
check(r.ok && s.cards["T-1"].column === "in_progress", "a person moves it back to work", r.message);
v0 = s.version;
r = applyOps(s, [{ op: "move", id: "T-1", column: "review" }, { op: "section", id: "T-1", key: "problem", text: "Changed after the hand-in." }], cur(s, riya));
check(!r.ok && s.version === v0, "a change after a hand-in in the same batch refuses the whole batch", r.message);

s = setup();
applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], impl);
const proofBefore = JSON.stringify(s.cards["T-1"].checks);
applyOps(s, [{ op: "decide", id: "T-1", text: "The person wants a currency sign.", maker: "riya" }], helper);
r = applyOps(s, [{ op: "move", id: "T-1", column: "review" }], cur(s));
check(!r.ok && /accept or reject the reported decision D1/.test(r.message ?? ""), "a pending report pauses the hand-in", r.message);
check(JSON.stringify(s.cards["T-1"].checks) === proofBefore, "and erases no proof");
applyOps(s, [{ op: "decide", id: "T-1", act: "reject", decision: "D1", why: "Not what I said." }], riya);
r = applyOps(s, [{ op: "move", id: "T-1", column: "review" }], cur(s));
check(r.ok && JSON.stringify(s.cards["T-1"].checks) === proofBefore, "after rejection the same proof hands it in", r.message);
s = setup();
applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], impl);
applyOps(s, [{ op: "decide", id: "T-1", text: "Maybe a sign.", maker: "riya" }], helper);
applyOps(s, [{ op: "decide", id: "T-1", act: "withdraw", decision: "D1" }], helper);
r = applyOps(s, [{ op: "move", id: "T-1", column: "review" }], cur(s));
check(r.ok, "after withdrawal too", r.message);

s = setup();
r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], impl);
check(r.ok, "a ticket without decisions takes writes without a token", r.message);
r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], withBasis(impl, "T-1~5.0.0"));
check(!r.ok && r.error === "stale_version", "but a token naming other requirements than it holds is refused", r.message);
r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], withBasis(impl, "T-1~0.0.0"));
check(r.ok, "a builder's recap compares only the requirement part of its token", r.message);
applyOps(s, [{ op: "decide", id: "T-1", text: "Use whole units." }], impl);
const read1 = basisOf(s.cards["T-1"]);
check(/^T-1~/.test(read1), "a ticket has an opaque read basis", read1);
r = applyOps(s, [{ op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1", unchanged: "already whole units" }] }], cur(s, riya));
check(r.ok, "a person reconciles with the basis they read", r.message);
r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], impl);
check(!r.ok && /basis/.test(r.message ?? ""), "missing token: decision-sensitive work needs the basis the caller read", r.message);
r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], withBasis(impl, read1));
check(!r.ok && r.error === "stale_version", "stale token: a recap from before another actor aligned the ticket is refused", r.message);
const read2 = basisOf(s.cards["T-1"]);
applyOps(s, [{ op: "comment", id: "T-1", text: "Looks good so far." }], riya);
check(basisOf(s.cards["T-1"]) === read2, "an unrelated comment leaves the basis alone", [read2, basisOf(s.cards["T-1"])]);
r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], withBasis(impl, read2));
check(r.ok && r.bases?.some((b) => b.startsWith("T-1~")), "the basis read before the comment still works, and the write returns the new one", r.message ?? r.bases);
const reviewRead = basisOf(s.cards["T-1"]);
r = applyOps(s, [{ op: "move", id: "T-1", column: "in_progress" }, prove("T-1", "K1"), { op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], cur(s));
check(r.ok, "the builder reworks and hands in again", r.message);
r = applyOps(s, [PASS], withBasis(rev, reviewRead));
check(!r.ok && r.error === "stale_version" && s.cards["T-1"].aiReview?.status === "pending", "stale token: a pass of proof that was replaced since it was read is refused", r.message);
r = applyOps(s, [PASS], rev);
check(!r.ok && /basis/.test(r.message ?? ""), "missing token: a pass on decision-sensitive work is refused", r.message);
r = applyOps(s, [PASS], cur(s, rev));
check(r.ok && s.cards["T-1"].aiReview?.status === "passed", "a pass of what it read passes", r.message);
const approveRead = basisOf(s.cards["T-1"]);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K2", text: "manual check of the ledger total: matches" }], withBasis(riya, approveRead));
check(r.ok, "a person rewrites a proof with the basis they read", r.message);
r = applyOps(s, [{ op: "move", id: "T-1", column: "done" }], withBasis(riya, approveRead));
check(!r.ok && r.error === "stale_version" && s.cards["T-1"].column === "review", "stale token: an approval of a result that changed since it was read is refused", r.message);

s = setup();
applyOps(s, [{ op: "decide", id: "T-1", text: "Use whole units." }, { op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1", unchanged: "already whole units" }] }], impl);
const tok = basisOf(s.cards["T-1"]);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-basis-test-"));
const file = path.join(tmp, "basis.json");
await saveBoard(file, s);
const back = await loadBoard(file);
r = applyOps(back, [{ op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "review" }], withBasis(A("impl"), tok));
check(r.ok && back.cards["T-1"].column === "review", "a stateless call after a restart uses the token it read", r.message);
fs.rmSync(tmp, { recursive: true, force: true });

// createBoard leaves automatic completion and trusted reviewers off; a person turns them on.
const trusted = { autoComplete: true, trustedReviewers: ["rev"], autoCompleteSampleEvery: 0, autoCompleteAfterHours: 1 };
const ready = (policy) => {
  const b = setup();
  r = applyOps(b, [{ op: "set_policy", policy }, { op: "upsert", card: { id: "T-1", kind: "task", estimate: 1 } }], riya);
  if (!r.ok) fail(`policy fixture: ${r.message}`);
  handIn(b);
  applyOps(b, [{ ...PASS, effort: "glance" }], rev);
  return b;
};
s = ready(trusted);
check(!!s.cards["T-1"].autoAt && autoCompleteBlocker(s, s.cards["T-1"]) === null, "pre-approved work qualifies before a decision", autoCompleteBlocker(s, s.cards["T-1"]));
applyOps(s, [{ op: "decide", id: "T-1", text: "A person decided on a new rounding rule." }], riya);
check(/not aligned with D1/.test(autoCompleteBlocker(s, s.cards["T-1"]) ?? "") && !s.cards["T-1"].autoAt, "an unresolved choice stops automatic completion and clears autoAt", [autoCompleteBlocker(s, s.cards["T-1"]), s.cards["T-1"].autoAt]);
check(autoCompleteDue(s, Date.now() + 48 * HOUR).length === 0 && s.cards["T-1"].column === "review", "the due sweep does not complete it");
r = applyOps(s, [{ op: "move", id: "T-1", column: "done" }], cur(s));
check(!r.ok && s.cards["T-1"].column !== "done", "the owner cannot complete it under the pre-approved rule", r.message);
r = applyOps(s, [{ op: "move", id: "T-1", column: "done", overrideReason: "I read it myself." }], cur(s, riya));
check(!r.ok && /D1/.test(r.message ?? ""), "a person's approval reason does not bypass an unresolved choice", r.message);
applyOps(s, [{ op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1", unchanged: "rounding is not used here" }] }], cur(s, riya));
r = applyOps(s, [{ op: "move", id: "T-1", column: "done" }], cur(s, riya));
check(r.ok && s.cards["T-1"].column === "done", "once reconciled unchanged, the person completes it with the same proof", r.message);
s = ready(trusted);
applyOps(s, [{ op: "decide", id: "T-1", text: "Totals use tenths." }], riya);
applyOps(s, [{ op: "move", id: "T-1", column: "in_progress" }], cur(s, riya));
applyOps(s, [{ op: "upsert", card: { id: "T-1", sections: { solution: "Tenths." } } }, { op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1" }] }, prove("T-1", "K1"), prove("T-1", "K2"), { op: "recap", id: "T-1", ...PLAIN }], cur(s, riya));
a = alignmentOf(s, s.cards["T-1"]);
check(!a.open.length && !a.staleChecks.length, "a person updates and reproves it", a);
// Fixture: the old pass is put back on the reworked ticket in Review.
s.cards["T-1"].column = "review";
s.cards["T-1"].aiReview = { ...s.cards["T-1"].reviews.findLast((x) => x.verdict === "pass"), status: "passed" };
check(/AI review is older/.test(autoCompleteBlocker(s, s.cards["T-1"]) ?? ""), "a pass older than the changed work cannot complete it automatically", autoCompleteBlocker(s, s.cards["T-1"]));
r = applyOps(s, [{ op: "move", id: "T-1", column: "done", overrideReason: "I read it myself." }], cur(s, riya));
check(!r.ok && /AI review is older/.test(r.message ?? ""), "an approval reason does not bless a stale pass", r.message);
r = applyOps(s, [PASS], cur(s, rev));
check(r.ok && s.cards["T-1"].aiReview?.status === "passed" && !alignmentOf(s, s.cards["T-1"]).staleReview, "a reviewer may pass the reworked ticket again", r.message);
s = setup({ aiPeerReview: false });
handIn(s);
applyOps(s, [{ op: "move", id: "T-1", column: "done" }], riya);
s.columns.push({ id: "live", label: "Live", kind: "done" });
applyOps(s, [{ op: "decide", id: "T-1", text: "Ship it behind a switch." }], riya);
r = applyOps(s, [{ op: "move", id: "T-1", column: "live" }], cur(s, riya));
check(!r.ok && s.cards["T-1"].column === "done", "a move between done columns waits for alignment too", r.message);
r = applyOps(s, [{ op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1", unchanged: "the switch exists" }] }], cur(s));
check(!r.ok && r.error === "forbidden" && /person reconciles settled/.test(r.message ?? ""), "an agent cannot reconcile settled work", r.message);
r = applyOps(s, [{ op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1", unchanged: "the switch exists" }] }], cur(s, riya));
check(r.ok && s.cards["T-1"].column === "done", "a person reconciles it and it stays completed, not reopened", r.message);

s = createBoard({ boardId: "loose", title: "Loose", policy: { requireDescription: false } });
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "Loose work" } }], riya);
applyOps(s, [{ op: "claim", id: "T-1" }, { op: "decide", id: "T-1", text: "Do it the simple way." }], impl);
r = applyOps(s, [{ op: "move", id: "T-1", column: "review" }], cur(s));
check(!r.ok && /not aligned/.test(r.message ?? ""), "a board without description rules still gates on alignment", r.message);

s = setup();
handIn(s);
applyOps(s, [{ op: "decide", id: "T-1", text: "A person changed the rounding." }], riya);
r = applyOps(s, [PASS], cur(s, rev));
check(!r.ok && /not aligned with D1/.test(r.message ?? ""), "a pass waits for alignment", r.message);

s = setup();
applyOps(s, [{ op: "decide", id: "T-1", text: "Use tenths." }, { op: "upsert", card: { id: "T-1", sections: { solution: "Tenths." } } }, { op: "reconcile", id: "T-1", decision: "D1", parts: [{ part: "T-1" }] }], impl);
r = applyOps(s, [{ op: "release", id: "T-1", rollback: true }], impl);
check(r.ok && s.decisions?.D1?.status === "governing" && s.cards["T-1"].sections.solution.text === "s", "rollback restores the content and keeps the decision", r.message ?? s.decisions);
check(alignmentOf(s, s.cards["T-1"]).open.length === 1, "the acknowledgment of rolled-back content is open again", s.cards["T-1"].align);
check(s.decisionSeq === 1 && (s.cards["T-1"].decisions ?? []).includes("D1"), "rollback leaves the ledger and its counter alone");

s = setup({ aiPeerReview: false });
applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: "manual check: the page shows the total" }], riya);
handIn(s);
const beforeClear = basisOf(s.cards["T-1"]);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: null }], riya);
check(r.ok && !s.cards["T-1"].checks.find((c) => c.id === "K1").evidence && s.cards["T-1"].column === "review", "a person clears their own proof on handed-in work", r.message);
check(basisOf(s.cards["T-1"]) !== beforeClear, "the clear moves the read basis", [beforeClear, basisOf(s.cards["T-1"])]);
r = applyOps(s, [{ op: "move", id: "T-1", column: "done" }], withBasis(riya, beforeClear));
check(!r.ok && r.error === "stale_version" && s.cards["T-1"].column === "review", "an approval read before the clear is refused", r.message);

s = setup({ aiPeerReview: false });
handIn(s);
const humanRead = basisOf(s.cards["T-1"]);
applyOps(s, [{ op: "evidence", id: "T-1", check: "K2", text: "manual check: the ledger total matches" }], riya);
r = applyOps(s, [{ op: "review", id: "T-1", note: "read it" }], withBasis(riya, humanRead));
check(!r.ok && r.error === "stale_version", "a verdict-less review of a result that changed since it was read is refused", r.message);
r = applyOps(s, [{ op: "review", id: "T-1", note: "read it" }], cur(s, riya));
check(r.ok, "the same review of what they read is kept", r.message);

s = ready(trusted);
const ownerRead = basisOf(s.cards["T-1"]);
r = applyOps(s, [{ op: "evidence", id: "T-1", check: "K1", text: "manual check: the total is on the page" }], riya);
check(r.ok, "a person rewrites a proof on reviewed work", r.message);
r = applyOps(s, [{ op: "move", id: "T-1", column: "done" }], withBasis(impl, ownerRead));
check(!r.ok && r.error === "stale_version" && s.cards["T-1"].column === "review", "the owner's completion read before that change is refused", r.message);

s = setup();
const good = basisOf(s.cards["T-1"]);
r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], withBasis(impl, good, "T-1~0.0.0"));
check(!r.ok && r.error === "invalid" && /two different tokens/.test(r.message ?? ""), "two different tokens for one ticket are refused", r.message);
r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], withBasis(impl, good, good));
check(r.ok, "the same token twice is fine", r.message);
r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], withBasis(impl, "T-1~zzzzzzzzzzzz.0.0"));
check(!r.ok && r.error === "invalid", "a token with an unsafe number is not a basis", r.message);
r = applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }], withBasis(impl, "not a token"));
check(!r.ok && r.error === "invalid", "a malformed token is not a basis", r.message);

if (fails) { console.error(`\n${fails} check(s) failed`); process.exitCode = 1; } else console.log("\nall decision basis checks passed");
