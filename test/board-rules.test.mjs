// Board store rules: roles, AI approval and visibility, done gates, review redirect, AI queue, labels, lifecycle.
import { applyOps, createBoard, summarizeBoard, boardHealth, whoIs } from "../dist/board/board-store.js";
let recapNo = 0;
// A getter: every ...PLAIN gets its own found, as a real recap would.
const PLAIN = { result: "solved", lookedFor: "What the ticket asked for.", get found() { return `It does what was asked (recap ${++recapNo}).`; }, next: "Nothing is left to do." };

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { console.error("FAIL", m); fails++; };
const expect = (cond, m, extra) => cond ? ok(m) : fail(`${m}${extra ? " :: " + extra : ""}`);
const AI = { actor: "my-agent", actorKind: "ai" };
const HUMAN = { actor: "riya", actorKind: "human", deviceKey: "browser-of-riya-0123456789" };
const PEER = { actor: "other-agent", actorKind: "ai" };
const key = (actor) => ({ actor, actorKind: "human", deviceKey: `browser-of-${actor}-0123456789` });
const full = { problem: "Users cannot see totals.", solution: "Add a totals row.", alternatives: "A separate report page; too far from the data.", value: "Totals visible without scrolling." };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];

const s = createBoard({ boardId: "t", title: "T", columns: [
  { id: "todo", label: "To Do", kind: "unstarted" }, { id: "doing", label: "Doing", kind: "started" },
  { id: "review", label: "Review", kind: "started" }, { id: "done", label: "Done", kind: "done" } ] });

let r = applyOps(s, [{ op: "upsert", card: { id: "A1", title: "one" } }], AI);
expect(r.ok && r.notes?.some((n) => /before it can be started/.test(n)), "AI can jot down a ticket before filling the four sections", r);

r = applyOps(s, [{ op: "upsert", card: { id: "A1", title: "one" } }], HUMAN);
expect(r.ok, "human quick-add without description is fine");

r = applyOps(s, [{ op: "move", id: "A1", column: "doing" }], AI);
expect(!r.ok && /Fill the description/.test(r.message), "AI cannot start a ticket with empty sections", r.message);

r = applyOps(s, [{ op: "upsert", card: { id: "A1", sections: full, checks: PROVEN, priority: "high", labels: ["ui"] } }], AI);
expect(r.ok && s.cards.A1.sections.problem.text === full.problem && s.labels.ui, "AI fills sections; label joins the board list");

r = applyOps(s, [{ op: "move", id: "A1", column: "doing" }], AI);
expect(r.ok && s.cards.A1.column === "doing" && s.cards.A1.workers.includes("my-agent"), "AI starts it once described; becomes a worker");

r = applyOps(s, [{ op: "recap", id: "A1", ...PLAIN }, { op: "move", id: "A1", column: "done" }], AI);
expect(r.ok && s.cards.A1.column === "review" && s.cards.A1.aiReview?.status === "pending" && r.notes?.some((n) => /sent to Review instead of Done; another AI reviews it first/.test(n)), "AI 'done' lands in review, AI peer review pending, with a note", JSON.stringify(r));

r = applyOps(s, [{ op: "upsert", card: { id: "B1", title: "bug in A1", kind: "bug", parent: "A1", sections: full, checks: PROVEN } }], AI);
expect(r.ok && s.cards.B1.parent === "A1", "AI creates a bug under A1");
r = applyOps(s, [{ op: "move", id: "A1", column: "done" }], HUMAN);
expect(!r.ok && /open bugs/.test(r.message), "human cannot complete A1 while B1 is open", r.message);
r = applyOps(s, [{ op: "recap", id: "B1", ...PLAIN }, { op: "move", id: "B1", column: "done" }], AI);
expect(r.ok && s.cards.B1.column === "review", "AI cannot complete the bug either (review)");
r = applyOps(s, [{ op: "move", id: "B1", column: "done" }], HUMAN);
expect(!r.ok && /needs an AI peer review/.test(r.message), "human cannot complete the AI's bug fix before another AI reviews it", r.message);
r = applyOps(s, [{ op: "review", id: "B1", verdict: "pass", summary: "A plain summary for the person.", confidence: "high", note: "fix and test" }, { op: "review", id: "A1", verdict: "pass", summary: "A plain summary for the person.", confidence: "medium", note: "meets the ask" }], PEER);
expect(r.ok && s.cards.B1.aiReview?.status === "passed", "another AI passes B1 and A1");
r = applyOps(s, [{ op: "move", id: "B1", column: "done" }], HUMAN);
expect(r.ok && s.cards.B1.reviewedBy === "riya" && s.cards.B1.completedAt, "human completing a bug counts as its review");
r = applyOps(s, [{ op: "move", id: "A1", column: "done" }], HUMAN);
expect(r.ok && s.cards.A1.column === "done", "A1 completes once its bug is done");

r = applyOps(s, [{ op: "upsert", card: { id: "E1", title: "needs proof", sections: full } }, { op: "move", id: "E1", column: "doing" }], AI);
r = applyOps(s, [{ op: "recap", id: "E1", ...PLAIN }, { op: "move", id: "E1", column: "done" }], AI);
expect(!r.ok && /it has no acceptance checks yet/.test(r.message), "AI cannot hand in without acceptance checks", r.message);
applyOps(s, [{ op: "upsert", card: { id: "E1", checks: ["the totals row shows under the table", "the totals match the column sums"] } }], AI);
r = applyOps(s, [{ op: "recap", id: "E1", ...PLAIN }, { op: "move", id: "E1", column: "done" }], AI);
expect(!r.ok && /no evidence yet for K1 .*K2/.test(r.message), "nor while a check has no evidence", r.message);
r = applyOps(s, [{ op: "evidence", id: "E1", check: "K1", text: "table.test.ts > shows totals: pass" }, { op: "evidence", id: "E1", check: "the totals match the column sums", text: "table.test.ts > sums: pass" }], AI);
expect(r.ok && s.cards.E1.checks.every((c) => c.evidence?.by === "my-agent"), "evidence attaches by check id or by its text");
r = applyOps(s, [{ op: "upsert", card: { id: "E1", checks: ["the totals row shows under the table", "the totals match the column sums to the cent"] } }], AI);
expect(r.ok && s.cards.E1.checks[0].evidence?.text === "table.test.ts > shows totals: pass" && s.cards.E1.checks[1].id === "K3" && !s.cards.E1.checks[1].evidence, "rewording one check keeps the other's evidence and needs new proof for the reworded one", s.cards.E1.checks);
applyOps(s, [{ op: "evidence", id: "E1", check: "K3", text: "table.test.ts > sums to the cent: pass" }], AI);
r = applyOps(s, [{ op: "recap", id: "E1", ...PLAIN }, { op: "move", id: "E1", column: "done" }], AI);
expect(r.ok && s.cards.E1.column === "review", "with every check proven the hand-in goes to Review", r.message);
r = applyOps(s, [{ op: "evidence", id: "E1", check: "K1", text: null }], HUMAN);
expect(!r.ok && /Say why the proof for K1/.test(r.message), "a person rejecting an agent's proof says why", r.message);
r = applyOps(s, [{ op: "evidence", id: "E1", check: "K1", text: null, reason: "the totals row is hidden on narrow screens" }], HUMAN);
expect(r.ok && !s.cards.E1.checks[0].evidence && s.cards.E1.checks[0].rejected?.reason === "the totals row is hidden on narrow screens" && s.cards.E1.checks[0].rejected.was === "table.test.ts > shows totals: pass"
  && s.cards.E1.column === "doing" && s.cards.E1.reviews.at(-1).verdict === "changes", "rejecting a proof on handed-in work clears it and sends the ticket back for that check", s.cards.E1);
const dgE = summarizeBoard(s, undefined, true, "my-agent");
expect(/K1 "the totals row shows under the table": riya rejected the proof \("table.test.ts > shows totals: pass"\): "the totals row is hidden on narrow screens"/.test(dgE), "the agent's digest names the check, the old proof and the reason", dgE.slice(0, 700));
r = applyOps(s, [{ op: "claim", id: "E1" }, { op: "evidence", id: "E1", check: "K1", text: "table.test.ts > totals at 360px: pass" }], AI);
expect(r.ok && !s.cards.E1.checks[0].rejected && !/rejected the proof/.test(summarizeBoard(s, undefined, true, "my-agent")), "proving it again clears the rejection");
r = applyOps(s, [{ op: "evidence", id: "E1", check: "K3", text: null }], { actor: "vik", actorKind: "human", deviceKey: "browser-of-vik-0123456789" });
expect(!r.ok, "someone who may not edit the board cannot touch a proof", r.message);
r = applyOps(s, [{ op: "recap", id: "E1", ...PLAIN }, { op: "move", id: "E1", column: "done" }], AI);
expect(r.ok && s.cards.E1.column === "review", "proven again, it goes back to Review", r.message);
applyOps(s, [{ op: "upsert", card: { id: "E2", title: "a person's ask", sections: full, checks: ["loads in under 1 s"] } }], HUMAN);
r = applyOps(s, [{ op: "upsert", card: { id: "E2", checks: ["something else"] } }], AI);
expect(!r.ok && /riya wrote the check K1 "loads in under 1 s"; only a person changes or removes it/.test(r.message) && s.cards.E2.checks[0].id === "K1" && s.cards.E2.checks[0].text === "loads in under 1 s", "the AI cannot drop a check a person wrote", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "E2", checks: ["loads in under 1 s", "something else"] } }], AI);
expect(r.ok && s.cards.E2.checks.length === 2 && s.cards.E2.checks[0].id === "K1" && s.cards.E2.checks[1].by === "my-agent", "it may add its own next to it");
applyOps(s, [{ op: "remove", id: "E2" }], HUMAN);
const words = "word ".repeat(520);
applyOps(s, [{ op: "upsert", card: { id: "W1", title: "words", sections: full } }], AI);
r = applyOps(s, [{ op: "section", id: "W1", key: "value", text: words }], AI);
expect(!r.ok && /words; the limit is 500/.test(r.message), "500-word cap enforced", r.message);
applyOps(s, [{ op: "remove", id: "W1" }], HUMAN);

r = applyOps(s, [
  { op: "upsert", card: { id: "C1", title: "c1", priority: "low" } },
  { op: "upsert", card: { id: "C2", title: "c2", priority: "medium" } },
  { op: "upsert", card: { id: "C3", title: "c3" } },
], HUMAN);
const order = () => Object.values(s.cards).filter((c) => c.column === "todo").sort((a, b) => a.ordinal - b.ordinal).map((c) => c.id).join(",");
expect(order() === "C2,C1,C3", "new cards land by priority band (medium above low above none)", order());
r = applyOps(s, [{ op: "upsert", card: { id: "C3", priority: "urgent" } }], HUMAN);
expect(order() === "C3,C2,C1" && r.notes?.some((n) => /top of its band/.test(n)), "raising priority snaps to the top", order());
r = applyOps(s, [{ op: "pick", id: "C3" }], AI);
expect(!r.ok && /fed by humans/.test(r.message), "AI cannot queue for itself", r.message);
r = applyOps(s, [{ op: "pick", id: "C3" }, { op: "pick", id: "C1" }], HUMAN);
expect(r.ok && s.cards.C3.queued && s.cards.C1.queued, "human queues two tickets");
const digest = summarizeBoard(s, undefined, true);
expect(/AI QUEUE/.test(digest) && digest.indexOf("C3 [urgent]") < digest.indexOf("C1 [low]"), "digest lists the queue in priority order", digest.split("\n").slice(0, 6).join(" | "));
r = applyOps(s, [{ op: "upsert", card: { id: "C3", sections: full, checks: PROVEN } }, { op: "move", id: "C3", column: "doing" }], AI);
expect(r.ok && !s.cards.C3.queued && r.notes?.some((n) => /taken off the AI queue/.test(n)), "starting a queued ticket dequeues it");

r = applyOps(s, [{ op: "remove", id: "C1" }], AI);
expect(!r.ok && /cannot delete/.test(r.message), "AI cannot delete", r.message);
r = applyOps(s, [{ op: "lifecycle", status: "cold" }], AI);
expect(!r.ok, "AI cannot close the board");
r = applyOps(s, [{ op: "lifecycle", status: "cold" }], HUMAN);
expect(r.ok && s.lifecycle.status === "cold", "human closes the board");
r = applyOps(s, [{ op: "upsert", card: { id: "C2", title: "x" } }], HUMAN);
expect(!r.ok && /cold/.test(r.message), "closed board refuses edits", r.message);
r = applyOps(s, [{ op: "lifecycle", status: "hot" }], HUMAN);
expect(r.ok && s.lifecycle.status === "hot", "human reopens");

const sh = createBoard({ boardId: "sh", title: "Shared", mode: "shared" });
expect(sh.policy.aiNeedsApproval === true, "shared boards need AI approval by default");
applyOps(sh, [{ op: "claim_admin" }], key("alice"));
r = applyOps(sh, [{ op: "upsert", card: { id: "S1", title: "s1" } }], key("alice"));
expect(r.ok && sh.admin === "alice", "first human claims admin");
r = applyOps(sh, [{ op: "upsert", card: { id: "S2", title: "s2" } }], key("bob"));
expect(!r.ok && /Viewers can look, ask and comment/.test(r.message), "an unknown human is a viewer", r.message);
r = applyOps(sh, [{ op: "request", text: "please add me" }], key("bob"));
expect(r.ok, "a viewer can still ask");
r = applyOps(sh, [{ op: "role", actor: "bob", role: "editor" }], key("bob"));
expect(!r.ok && /Viewers can look, ask and comment/.test(r.message), "a viewer cannot promote himself", r.message);
r = applyOps(sh, [{ op: "role", actor: "bob", role: "editor" }], key("alice"));
expect(r.ok && whoIs(sh, "bob", "human").role === "editor", "admin promotes bob to editor");
r = applyOps(sh, [{ op: "upsert", card: { id: "S1", sections: full, checks: PROVEN } }], AI);
expect(!r.ok && /not approved for AI work/.test(r.message), "AI cannot touch an unapproved ticket", r.message);
r = applyOps(sh, [{ op: "approve_ai", id: "S1" }], key("bob"));
expect(r.ok && sh.cards.S1.aiApproved?.by === "bob", "editor approves S1 for AI work");
r = applyOps(sh, [{ op: "upsert", card: { id: "S1", sections: full, checks: PROVEN } }], AI);
expect(r.ok, "AI edits the approved ticket");
r = applyOps(sh, [{ op: "hide_from_ai", id: "S1", hidden: true }], key("alice"));
expect(r.ok && sh.cards.S1.hiddenFromAi, "admin hides S1 from the AI");
const d2 = summarizeBoard(sh, undefined, true);
expect(/hidden from you/.test(d2) && !/"s1"/.test(d2), "AI digest omits the hidden ticket and says so", d2.split("\n")[0]);
r = applyOps(sh, [{ op: "move", id: "S1", column: "in_progress" }], AI);
expect(!r.ok && /No card "S1"/.test(r.message), "AI cannot move a hidden ticket, and the refusal does not reveal it exists", r.message);
r = applyOps(sh, [{ op: "set_policy", policy: { aiCanComplete: true } }], key("bob"));
expect(!r.ok && /admin rights/.test(r.message), "editor cannot change policy", r.message);
r = applyOps(sh, [{ op: "set_policy", policy: { aiCanComplete: true } }], key("alice"));
expect(r.ok && sh.policy.aiCanComplete === true, "admin changes policy");

const h = boardHealth(s);
console.log("\nhealth:", JSON.stringify({ queued: h.queued, inReview: h.inReview, missingDescription: h.missingDescription, flagged: h.flagged }));
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exitCode = fails ? 1 : 0;
