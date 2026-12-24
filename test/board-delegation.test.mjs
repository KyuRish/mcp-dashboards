// Multi-agent rules: queue and ownership, reviewers, delegation, renames, stale saves and hidden tickets.
import { applyOps, createBoard, summarizeBoard, viewFor, boardDelta, describeActivity, viewCheck } from "../dist/board/board-store.js";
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

let s = createBoard({ boardId: "d1", title: "D1" });
applyOps(s, [{ op: "set_policy", policy: { aiAutoPick: false } }], H("riya"));
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "one", sections: sec, checks: PROVEN } }], H("riya"));
let r = applyOps(s, [{ op: "move", id: "T-1", column: "in_progress" }], A("agent-a"));
check(!r.ok && /only lets the AI start tickets a human queued/.test(r.message), "move cannot start an unqueued ticket when auto-pick is off", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", column: "in_progress" } }], A("agent-a"));
check(!r.ok && /queued/.test(r.message), "upsert with a column cannot start it either", r.message);
applyOps(s, [{ op: "pick", id: "T-1" }], H("riya"));
r = applyOps(s, [{ op: "move", id: "T-1", column: "in_progress" }], A("agent-a"));
check(r.ok && !s.cards["T-1"].queued && s.cards["T-1"].owner === "agent-a" && r.notes?.some((n) => /taken off the AI queue/.test(n)), "once queued, a move starts it and dequeues it", r);

applyOps(s, [{ op: "set_policy", policy: { aiAutoPick: true } }], H("riya"));
applyOps(s, [{ op: "upsert", card: { id: "T-2", title: "two", owner: "agent-a", sections: sec, checks: PROVEN } }], A("agent-a"));
r = applyOps(s, [{ op: "move", id: "T-2", column: "in_progress" }], A("agent-b"));
check(!r.ok && /owned by agent-a/.test(r.message), "agent-b cannot start agent-a's ticket with a move", r.message);

applyOps(s, [{ op: "recap", id: "T-1", ...PLAIN }, { op: "move", id: "T-1", column: "done" }], A("agent-a"));
check(s.cards["T-1"].column === "review", "agent-a hands T-1 in to Review", s.cards["T-1"].column);
r = applyOps(s, [{ op: "move", id: "T-1", column: "in_progress" }], A("agent-b"));
check(!r.ok && /review it with verdict "changes"/.test(r.message), "a reviewer cannot drag the ticket back into work", r.message);
r = applyOps(s, [{ op: "review", id: "T-1", verdict: "changes", summary: "A plain summary for the person.", note: "missing test" }], A("agent-b"));
check(r.ok && !s.cards["T-1"].workers.includes("agent-b"), "a changes verdict does not enlist the reviewer", s.cards["T-1"].workers);
r = applyOps(s, [{ op: "claim", id: "T-1" }], A("agent-a"));
check(r.ok && s.cards["T-1"].claim?.by === "agent-a", "the implementer takes it back to work with a claim", r);

r = applyOps(s, [{ op: "upsert", card: { id: "T-2", owner: "agent-b" } }], A("agent-b"));
check(!r.ok && /owned by agent-a.*Project Manager or a person/.test(r.message), "an AI cannot reassign another actor's ticket", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-2", owner: "agent-b" } }], H("riya"));
check(r.ok && s.cards["T-2"].owner === "agent-b", "a human can reassign it", s.cards["T-2"].owner);

applyOps(s, [{ op: "upsert", card: { id: "T-3", title: "three", sections: sec, checks: PROVEN } }], A("agent-a"));
r = applyOps(s, [{ op: "upsert", card: { id: "T-3", title: "three, renamed" } }], A("agent-b"));
check(!r.ok && /send rename: true/.test(r.message), "a different title without rename reads as an id collision", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-3", title: "three, renamed", rename: true } }], A("agent-b"));
const renamed = (s.cards["T-3"].changes ?? []).find((c) => c.field === "title");
check(r.ok && s.cards["T-3"].title === "three, renamed" && renamed?.from === "three", "rename: true renames it and history keeps the old title", renamed);
r = applyOps(s, [{ op: "upsert", card: { id: "T-1", notes: "x" } }], A("agent-b"));
check(!r.ok && /being worked on by agent-a/.test(r.message), "an agent cannot edit a ticket another agent is working on", r.message);

const base = s.cards["T-2"].v;
applyOps(s, [{ op: "upsert", card: { id: "T-2", notes: "riya's notes" } }], H("riya"));
r = applyOps(s, [{ op: "upsert", card: { id: "T-2", notes: "agent's notes", baseV: base } }], A("agent-b"));
check(!r.ok && /Changed since you read it: notes/.test(r.message) && /by riya/.test(r.message), "stale save of notes is refused and names who changed it", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-2", priority: "high", baseV: base } }], A("agent-b"));
check(r.ok && s.cards["T-2"].priority === "high" && s.cards["T-2"].notes === "riya's notes", "a stale save of an untouched field still goes through", r);

s = createBoard({ boardId: "d2", title: "D2" });
applyOps(s, [{ op: "upsert", card: { id: "H-1", title: "riya's", owner: "riya", sections: sec, checks: PROVEN } }], H("riya"));
r = applyOps(s, [{ op: "claim", id: "H-1" }], A("agent-a"));
check(!r.ok && /has not asked an AI to do it/.test(r.message), "an agent cannot claim a human's ticket that was not queued", r.message);
r = applyOps(s, [{ op: "pick", id: "H-1", for: "agent-b" }], H("riya"));
check(r.ok && s.cards["H-1"].queued?.for === "agent-b" && s.cards["H-1"].owner === "riya", "the human queues it for agent-b and stays the owner", s.cards["H-1"]);
const dA = summarizeBoard(s, undefined, true, "agent-a");
const dB = summarizeBoard(s, undefined, true, "agent-b");
check(/H-1[^\n]*\(for agent-b\)/.test(dA) && /queued for you by riya/.test(dB), "agent-a sees it is for agent-b; agent-b sees it in its own queue", { dA: dA.split("\n").filter((l) => /H-1/.test(l)), dB: dB.split("\n").filter((l) => /H-1/.test(l)) });
r = applyOps(s, [{ op: "claim", id: "H-1" }], A("agent-a"));
check(!r.ok && /queued for agent-b/.test(r.message), "agent-a cannot claim a ticket queued for agent-b", r.message);
r = applyOps(s, [{ op: "claim", id: "H-1" }], A("agent-b"));
check(r.ok && s.cards["H-1"].owner === "riya" && s.cards["H-1"].workers.includes("agent-b") && !s.cards["H-1"].queued, "agent-b claims it as the worker; riya stays the owner", s.cards["H-1"]);
r = applyOps(s, [{ op: "pick", id: "H-1", for: "riya" }], H("riya"));
check(!r.ok, "a ticket cannot be queued for a person", r.message);

applyOps(s, [{ op: "upsert", card: { id: "H-2", title: "for agent-a", owner: "agent-a", sections: sec, checks: PROVEN } }], H("riya"));
const dA2 = summarizeBoard(s, undefined, true, "agent-a");
check(/ASSIGNED TO YOU, not started yet[^\n]*H-2/.test(dA2), "the digest lists tickets assigned to the reader that it has not started", dA2.split("\n").filter((l) => /ASSIGNED/.test(l)));

const dOld = summarizeBoard(s, s.version + 5, true, "agent-a");
check(/it was restored or replaced/.test(dOld), "reading with a sinceVersion ahead of the board says it went back", dOld.split("\n")[0]);

s = createBoard({ boardId: "d3", title: "D3" });
applyOps(s, [{ op: "upsert", card: { id: "A-1", title: "a0's", owner: "agent-a", sections: sec, checks: PROVEN } }], H("riya"));
r = applyOps(s, [{ op: "recap", id: "A-1", ...PLAIN }, { op: "move", id: "A-1", column: "review" }], A("agent-b"));
check(!r.ok && /owned by agent-a; only they or a human move it/.test(r.message), "agent-b cannot hand in agent-a's unstarted ticket", r.message);
r = applyOps(s, [{ op: "recap", id: "A-1", ...PLAIN }, { op: "move", id: "A-1", column: "done" }], A("agent-a"));
check(r.ok && s.cards["A-1"].column === "review", "its owner can hand it in", s.cards["A-1"].column);
r = applyOps(s, [{ op: "review", id: "A-1", verdict: "pass", summary: "A plain summary for the person.", confidence: "high", note: "matches the ask" }], A("agent-b"));
check(r.ok && s.cards["A-1"].column === "review", "another agent still reviews it", s.cards["A-1"].column);

r = applyOps(s, [{ op: "request", text: "Which API version?", card: "A-1" }], A("agent-a"));
check(!r.ok && /A-1 is in Review: it already waits for a person's approval/.test(r.message), "no request for work that already waits in Review", r.message);
applyOps(s, [{ op: "request", text: "Which API version?" }], A("agent-a"));
const since = summarizeBoard(s, s.version - 1, true, "agent-b");
check(/agent-a: asked the humans \(R\d+\)/.test(since), "an AI's question reads as asked the humans", since.split("\n").filter((l) => /asked/.test(l)));

s = createBoard({ boardId: "d4", title: "D4" });
r = applyOps(s, [
  { op: "upsert", card: { id: "P-1", title: "in flight", owner: "other-agent", column: "in_progress", sections: sec, checks: PROVEN } },
  { op: "upsert", card: { id: "P-2", title: "waiting review", owner: "riya", column: "review", sections: sec, checks: PROVEN } },
  { op: "upsert", card: { id: "P-3", title: "mine", column: "in_progress", sections: sec, checks: PROVEN } },
], A("planner"));
check(r.ok && s.cards["P-1"].owner === "other-agent" && !s.cards["P-1"].workers.includes("planner") && s.cards["P-3"].owner === "planner", "a plan can file tickets already in progress for other owners", r.message ?? s.cards["P-1"]);
r = applyOps(s, [{ op: "move", id: "P-1", column: "todo" }], A("planner"));
check(!r.ok && /other-agent/.test(r.message), "after filing, the owner rules apply to the planner too", r.message);

s = createBoard({ boardId: "d5", title: "D5" });
applyOps(s, [{ op: "set_policy", policy: { aiAutoPick: false } }, { op: "upsert", card: { id: "AP-4", title: "four", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "S-1", title: "assigned", owner: "c0", sections: sec, checks: PROVEN } }], H("riya"));
r = applyOps(s, [{ op: "upsert", card: { id: "AP-4", owner: "pa3-a1", column: "in_progress" } }], A("pa3-a1"));
check(!r.ok && /does not assign tickets/.test(r.message), "an agent cannot make itself owner and start that way", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "AP-4", owner: "pa3-a1" } }], A("pa3-a1"));
check(!r.ok && !s.cards["AP-4"].owner, "nor set the owner on its own", r.message);
r = applyOps(s, [{ op: "claim", id: "S-1" }], A("c0"));
check(r.ok && s.cards["S-1"].column === "in_progress", "a ticket a human assigned may be claimed with auto-pick off", r.message);
r = applyOps(s, [{ op: "upsert", card: { title: "straight in", column: "in_progress", sections: sec, checks: PROVEN } }], A("pa3-a1"));
check(!r.ok && /file .* in To Do/.test(r.message), "with auto-pick off an agent cannot create a ticket straight into In Progress", r.message);

s = createBoard({ boardId: "d6", title: "D6" });
applyOps(s, [{ op: "upsert", card: { id: "R-1", title: "one", column: "in_progress", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "R-2", title: "two", column: "in_progress", sections: sec, checks: PROVEN } }], H("riya"));
r = applyOps(s, [{ op: "move", id: "R-1", column: "in_progress", ordinal: -5 }], A("pa3-a0"));
check(r.ok && !s.cards["R-1"].owner && s.cards["R-1"].workers.length === 0 && !s.cards["R-1"].claim, "a reorder inside In Progress enlists nobody", s.cards["R-1"]);

applyOps(s, [{ op: "upsert", card: { id: "T-11", title: "eleven", sections: sec, checks: PROVEN } }, { op: "pick", id: "T-11", now: true, for: "a0" }], H("riya"));
r = applyOps(s, [{ op: "upsert", card: { id: "T-11", owner: "a1" } }], A("a1"));
check(!r.ok && s.cards["T-11"].queued?.for === "a0" && applyOps(s, [{ op: "claim", id: "T-11" }], A("a0")).ok, "the queue stays a0's and a0 can take it", r.message);

s = createBoard({ boardId: "d7", title: "D7" });
applyOps(s, [{ op: "upsert", card: { id: "CH-1", title: "charter", sections: sec, checks: PROVEN } }], H("riya"));
applyOps(s, [{ op: "claim", id: "CH-1" }, { op: "upsert", card: { title: "a bug", kind: "bug", parent: "CH-1", sections: sec, checks: PROVEN } }], A("qa-x"));
r = applyOps(s, [{ op: "recap", id: "CH-1", ...PLAIN }, { op: "move", id: "CH-1", column: "done" }], A("qa-x"));
check(r.ok && s.cards["CH-1"].column === "review" && r.notes?.some((n) => /open bugs are done/.test(n)), "an agent can hand in a parent with open bugs; the note says it waits for them", r);
applyOps(s, [{ op: "review", id: "CH-1", verdict: "pass", summary: "A plain summary for the person.", confidence: "medium", note: "charter delivered" }], A("qa-y"));
r = applyOps(s, [{ op: "move", id: "CH-1", column: "done" }], H("riya"));
check(!r.ok && /open bugs/.test(r.message), "a human still cannot complete it while a bug is open", r.message);

s = createBoard({ boardId: "d8", title: "D8", columns: [{ id: "todo", label: "To Do", kind: "unstarted" }, { id: "doing", label: "Doing", kind: "started" }, { id: "done", label: "Done", kind: "done" }] });
applyOps(s, [{ op: "upsert", card: { id: "C-1", title: "one", sections: sec, checks: PROVEN } }], H("riya"));
applyOps(s, [{ op: "claim", id: "C-1" }, { op: "recap", id: "C-1", ...PLAIN }, { op: "move", id: "C-1", column: "done" }], A("ai-impl"));
check(s.cards["C-1"].column === "doing" && s.cards["C-1"].handedIn && s.cards["C-1"].workers.length === 0 && !s.cards["C-1"].claim, "the hand-in stays in Doing, with nobody working on it and no claim left", s.cards["C-1"]);

s = createBoard({ boardId: "d9", title: "D9" });
applyOps(s, [{ op: "label_add", name: "obs" }, { op: "upsert", card: { id: "T-5", title: "five", labels: ["obs"], sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "T-6", title: "six", sections: sec, checks: PROVEN } }], H("riya"));
applyOps(s, [{ op: "label_remove", name: "obs" }, { op: "remove", id: "T-6" }], H("riya"));
check((s.cards["T-5"].changes ?? []).some((c) => c.field === "labels" && c.by === "riya"), "removing a label from the board is recorded on the tickets that had it");
r = applyOps(s, [{ op: "label_add", name: "obs" }], A("ai-impl"));
check(!r.ok && /riya removed the label "obs"/.test(r.message), "the AI cannot add back a label a human removed", r.message);
r = applyOps(s, [{ op: "upsert", card: { id: "T-5", labels: ["obs"] } }], A("ai-impl"));
check(r.ok && !s.labels.obs && !s.cards["T-5"].labels.includes("obs") && r.notes.some((n) => /riya removed the label/.test(n)), "an edit leaves off removed labels and says why", r);
r = applyOps(s, [{ op: "upsert", card: { id: "T-6", title: "six", sections: sec, checks: PROVEN } }], A("ai-impl"));
check(!r.ok && /was removed from this board/.test(r.message), "the AI cannot re-create a removed ticket under its old id", r.message);
check(applyOps(s, [{ op: "label_add", name: "obs" }], H("riya")).ok && applyOps(s, [{ op: "upsert", card: { id: "T-5", labels: ["obs"] } }], A("ai-impl")).ok, "once a human adds it back, the AI may use it again");

s = createBoard({ boardId: "d10", title: "D10" });
applyOps(s, [{ op: "upsert", card: { id: "P-13", title: "p13", sections: sec, checks: PROVEN } }, { op: "pick", id: "P-13", now: true }, { op: "move", id: "P-13", column: "review" }], H("pat"));
check(!s.cards["P-13"].queued && !/AI QUEUE[^\n]*\n[^\n]*P-13/.test(summarizeBoard(s, undefined, true, "pf-ai-3")), "moving a queued card into review takes it off the AI queue", s.cards["P-13"].queued);

applyOps(s, [{ op: "upsert", card: { id: "S-3", title: "s3", sections: sec, checks: PROVEN } }, { op: "pick", id: "S-3" }, { op: "hide_from_ai", id: "S-3", hidden: true }], H("pat"));
const hideRow = s.activity.find((x) => x.op === "hide_from_ai" && x.id === "S-3");
check(/and took it off the AI queue/.test(describeActivity(hideRow)), "the hide row says the ticket left the queue", describeActivity(hideRow));

s = createBoard({ boardId: "d11", title: "D11", mode: "shared" });
applyOps(s, [{ op: "claim_admin" }], H("dana"));
applyOps(s, [{ op: "upsert", card: { id: "C-5", title: "Secret" } }, { op: "upsert", card: { id: "C-2", title: "two" } }, { op: "upsert", card: { id: "C-7", title: "seven" } }, { op: "hide_from_ai", id: "C-5", hidden: true }], H("dana"));
const vBefore = s.version;
applyOps(s, [{ op: "upsert", card: { id: "C-2", blockedBy: ["C-5"] } }, { op: "upsert", card: { id: "C-7", parent: "C-5" } }], H("dana"));
let aiSees = JSON.stringify(viewFor(s, true)) + summarizeBoard(s, 0, true, "ai-x");
check(!/C-5/.test(aiSees), "while hidden, no other ticket's history names it", aiSees.match(/.{40}C-5.{40}/)?.[0]);
check(!boardDelta(s, vBefore - 1, true).removed.includes("C-5") && !boardDelta(s, vBefore - 1, true).cards.some((c) => c.id === "C-5"), "a ticket filed hidden is never named to a reader, not even as removed (MD-46)", boardDelta(s, vBefore - 1, true).removed);
applyOps(s, [{ op: "remove", id: "C-5" }], H("dana"));
aiSees = JSON.stringify(viewFor(s, true)) + summarizeBoard(s, 0, true, "ai-x") + JSON.stringify(boardDelta(s, 0, true));
check(!/C-5/.test(aiSees), "after it is deleted, still no trace of its id", aiSees.match(/.{40}C-5.{40}/)?.[0]);

s = createBoard({ boardId: "d12", title: "D12" });
applyOps(s, [{ op: "upsert", card: { id: "K-6", title: "k6", sections: sec, checks: PROVEN } }], H("dana"));
const read6 = s.cards["K-6"].v;
applyOps(s, [{ op: "section", id: "K-6", key: "problem", text: "dana's newer problem" }], H("dana"));
r = applyOps(s, [{ op: "section", id: "K-6", key: "problem", text: "AI text from an older read", baseV: read6 }], A("ai-x"));
check(!r.ok && /Changed since you read it: problem on K-6 \(by dana\)/.test(r.message) && s.cards["K-6"].sections.problem.text === "dana's newer problem", "a section write from an older read is refused", r.message);
const long = "word ".repeat(480).trim();
applyOps(s, [{ op: "section", id: "K-6", key: "solution", text: long }], H("dana"));
applyOps(s, [{ op: "section", id: "K-6", key: "solution", text: "short AI text" }], A("ai-x"));
const kept = (s.cards["K-6"].changes ?? []).filter((c) => c.field === "section:solution").pop();
check(kept?.from === long, "the history keeps a long section's old text whole", kept?.from?.length);
check(typeof boardDelta(s, 0).check?.h === "string" && boardDelta(s, 0).check.n === Object.keys(s.cards).length && viewCheck(s).h === boardDelta(s, 0).check.h, "every delta carries a checksum of the reader's cards (MD-40)");

s = createBoard({ boardId: "d13", title: "D13", mode: "shared" });
applyOps(s, [{ op: "claim_admin" }], H("hana"));
applyOps(s, [{ op: "upsert", card: { id: "S-1", title: "Secret one", notes: "private numbers" } }, { op: "upsert", card: { id: "S-3", title: "three" } }], H("hana"));
const seenAt = s.version;
applyOps(s, [{ op: "hide_from_ai", id: "S-1", hidden: true }], H("hana"));
applyOps(s, [{ op: "upsert", card: { id: "S-2", title: "Secret two" } }, { op: "hide_from_ai", id: "S-2", hidden: true }], H("hana"));
let d23 = boardDelta(s, seenAt, true);
let dg23 = summarizeBoard(s, seenAt, true, "agent-a");
check(d23.removed.includes("S-1") && !d23.cards.some((c) => c.id === "S-1"), "the reader who saw S-1 gets it under removed", d23.removed);
check(/NO LONGER VISIBLE TO YOU since v\d+[^\n]*S-1/.test(dg23) && !/No changes since/.test(dg23), "and its digest says to drop it, instead of 'No changes'", dg23.split("\n").slice(-3));
check(!d23.removed.includes("S-2") && !/S-2/.test(dg23), "a ticket filed and hidden after that read is never named", d23.removed);
const afterHide = s.version;
applyOps(s, [{ op: "upsert", card: { id: "S-1", notes: "more private numbers" } }], H("hana"));
check(!boardDelta(s, afterHide, true).removed.includes("S-1") && !/S-1/.test(summarizeBoard(s, afterHide, true, "agent-a")), "a human's edit of an already hidden ticket does not name it again", boardDelta(s, afterHide, true).removed);
applyOps(s, [{ op: "remove", id: "S-1" }], H("hana"));
check(boardDelta(s, seenAt, true).removed.includes("S-1"), "hidden, then deleted: a reader from before the hide is still told it is gone");
check(!boardDelta(s, afterHide, true).removed.includes("S-1") && !boardDelta(s, 0, true).removed.some((id) => id === "S-1" || id === "S-2"), "a reader that never saw it is not", boardDelta(s, 0, true).removed);

s = createBoard({ boardId: "d14", title: "D14", mode: "shared" });
applyOps(s, [{ op: "claim_admin" }], H("dana"));
applyOps(s, [{ op: "set_policy", policy: { aiNeedsApproval: false } }], H("dana"));
applyOps(s, [{ op: "upsert", card: { id: "C-5", title: "Secret blocker", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "C-4", title: "four", sections: sec, checks: PROVEN } },
  { op: "upsert", card: { id: "C-2", title: "two", sections: sec, checks: PROVEN, blockedBy: ["C-5"] } }, { op: "upsert", card: { id: "C-7", title: "seven", kind: "bug", parent: "C-5", sections: sec, checks: PROVEN } },
  { op: "hide_from_ai", id: "C-5", hidden: true }], H("dana"));
r = applyOps(s, [{ op: "claim", id: "C-2" }], A("ai-x"));
check(!r.ok && /blocked by 1 ticket hidden from you/.test(r.message) && !/C-5/.test(r.message), "the claim refusal counts the hidden blocker without naming it", r.message);
check(!/C-5/.test(summarizeBoard(s, undefined, true, "ai-x")) && !/NEXT UP[^\n]*C-2/.test(summarizeBoard(s, undefined, true, "ai-x")), "the digest neither names it nor offers the blocked ticket in NEXT UP");
r = applyOps(s, [{ op: "upsert", card: { id: "C-2", blockedBy: ["C-4"] } }], A("ai-x"));
check(r.ok && s.cards["C-2"].blockedBy.includes("C-5") && s.cards["C-2"].blockedBy.includes("C-4"), "the AI's blockedBy write keeps the hidden blocker", s.cards["C-2"].blockedBy);
r = applyOps(s, [{ op: "upsert", card: { id: "C-7", parent: null } }], A("ai-x"));
check(r.ok && s.cards["C-7"].parent === "C-5", "clearing a parent it cannot see changes nothing", s.cards["C-7"].parent);
r = applyOps(s, [{ op: "upsert", card: { id: "C-7", parent: "C-4" } }], A("ai-x"));
check(!r.ok && !/C-5/.test(r.message) && s.cards["C-7"].parent === "C-5", "moving it under another parent is refused without naming the hidden one", r.message);

s = createBoard({ boardId: "d15", title: "D15" });
applyOps(s, [{ op: "set_policy", policy: { aiAutoPick: false } }], H("riya"));
applyOps(s, [{ op: "upsert", card: { id: "AP-9", title: "nine", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "T-12", title: "twelve", sections: sec, checks: PROVEN } }, { op: "pick", id: "T-12", for: "a0" }], H("riya"));
r = applyOps(s, [{ op: "handoff", id: "AP-9", to: "a1" }], A("a1"));
check(!r.ok && /not yours to hand over/.test(r.message) && !s.cards["AP-9"].owner, "an agent cannot hand itself an unowned ticket", r.message);
r = applyOps(s, [{ op: "handoff", id: "AP-9", to: "a1" }], A("a2"));
check(!r.ok && !s.cards["AP-9"].owner, "nor hand one to another agent", r.message);
r = applyOps(s, [{ op: "handoff", id: "T-12", to: "a1" }], A("a1"));
check(!r.ok && s.cards["T-12"].queued?.for === "a0" && !s.cards["T-12"].owner, "nor take one queued for another agent", r.message);
check(applyOps(s, [{ op: "claim", id: "T-12" }], A("a0")).ok, "the agent it was queued for still gets it");
r = applyOps(s, [{ op: "handoff", id: "T-12", to: "a1", note: "yours" }], A("a0"));
check(r.ok && s.cards["T-12"].owner === "a1" && s.cards["T-12"].lastBy?.owner?.by === "a0", "the holder hands it over, and the owner change is recorded", s.cards["T-12"].lastBy?.owner);
check(applyOps(s, [{ op: "release", id: "T-12" }], A("a1")).ok, "the handoff recipient releases that work before claiming another ticket");
applyOps(s, [{ op: "upsert", card: { id: "AP-9", owner: "a1" } }], H("riya"));
check(applyOps(s, [{ op: "claim", id: "AP-9" }], A("a1")).ok, "a ticket a human assigned can still be started on a no-auto-pick board");

s = createBoard({ boardId: "d16", title: "D16" });
applyOps(s, [{ op: "upsert", card: { id: "Q-7", title: "seven", sections: sec, checks: PROVEN } }, { op: "comment", id: "Q-7", text: "@qa-design please re-check" }], H("riya"));
check(/NEW COMMENTS[\s\S]*Q-7 @you/.test(summarizeBoard(s, undefined, true, "qa-design")), "a mention shows as new");
applyOps(s, [{ op: "comment", id: "Q-7", text: "re-checked, all good" }], A("qa-design"));
check(!/NEW COMMENTS/.test(summarizeBoard(s, undefined, true, "qa-design")), "after the agent answers on the ticket it is not new any more");

s = createBoard({ boardId: "d17", title: "D17" });
applyOps(s, [{ op: "upsert", card: { id: "K-7", title: "k7", sections: sec, checks: PROVEN } }], H("dana"));
const read7 = s.cards["K-7"].v;
applyOps(s, [{ op: "section", id: "K-7", key: "problem", text: "dana's problem" }], H("dana"));
for (let i = 0; i < 61; i++) applyOps(s, [{ op: "upsert", card: { id: "K-7", priority: i % 2 ? "high" : "low" } }], H("dana"));
check(!s.cards["K-7"].changes.some((c) => c.field === "section:problem"), "dana's section change has left the history");
r = applyOps(s, [{ op: "section", id: "K-7", key: "problem", text: "AI text from the old read", baseV: read7 }], A("ai-x"));
check(!r.ok && /Changed since you read it: problem on K-7 \(by dana\)/.test(r.message), "a write from before it is still refused", r.message);

s = createBoard({ boardId: "d18", title: "D18", columns: [{ id: "todo", label: "To Do", kind: "unstarted" }, { id: "doing", label: "Doing", kind: "started" }, { id: "done", label: "Done", kind: "done" }] });
applyOps(s, [{ op: "upsert", card: { id: "D-1", title: "one", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "D-2", title: "two", sections: sec, checks: PROVEN } }], H("riya"));
check(applyOps(s, [{ op: "claim", id: "D-1" }], A("ai-impl")).ok, "one implementer takes the first ticket");
check(applyOps(s, [{ op: "claim", id: "D-2" }], A("ai-impl-two")).ok, "a separate implementer takes the second ticket");
const vHand = s.version;
r = applyOps(s, [{ op: "recap", id: "D-2", ...PLAIN }, { op: "move", id: "D-2", column: "done" }], A("ai-impl-two"));
check(r.ok && s.version === vHand + 1 && s.cards["D-2"].v === s.version && !!s.cards["D-2"].handedIn && s.activity.some((a) => a.op === "handin" && a.id === "D-2"), "a hand-in that stays in Doing bumps the version, the ticket and the history", { v: s.version, cv: s.cards["D-2"].v });
check(/handed in D-2/.test(describeActivity(s.activity.find((a) => a.op === "handin"))), "and its history row reads as a hand-in");
r = applyOps(s, [{ op: "review", id: "D-2", verdict: "changes", summary: "A plain summary for the person.", note: "edge case missing" }], A("ai-peer"));
check(r.ok && !s.cards["D-2"].handedIn, "an AI 'changes' verdict reopens it", s.cards["D-2"].handedIn);
applyOps(s, [{ op: "recap", id: "D-1", ...PLAIN }, { op: "move", id: "D-1", column: "done" }], A("ai-impl"));
r = applyOps(s, [{ op: "review", id: "D-1", verdict: "changes", summary: "A plain summary for the person.", note: "tests missing" }], H("riya"));
check(r.ok && !s.cards["D-1"].handedIn && /WAITING FOR YOUR PICKUP[\s\S]*D-1[^\n]*riya sent it back/.test(summarizeBoard(s, undefined, true, "ai-impl")), "a human's Send back reopens the work for its agent", s.cards["D-1"].handedIn);
r = applyOps(s, [{ op: "claim", id: "D-1" }], A("ai-impl"));
check(r.ok && s.cards["D-1"].claim?.by === "ai-impl" && !s.cards["D-1"].waiting, "and the agent can claim it again, which ends the wait", s.cards["D-1"].claim);

s = createBoard({ boardId: "d19", title: "D19", mode: "shared" });
applyOps(s, [{ op: "claim_admin" }], H("dana"));
r = applyOps(s, [{ op: "join" }], { actor: "Dana\u200b", actorKind: "human", deviceKey: "k-other-0123456789abcdef" });
check(!r.ok && /already on this board as "dana"/.test(r.message), "a look-alike name is refused as a twin", r.message);

s = createBoard({ boardId: "d20", title: "D20", mode: "shared" });
applyOps(s, [{ op: "claim_admin" }], H("hana"));
applyOps(s, [{ op: "upsert", card: { id: "T-1", title: "one" } }], H("hana"));
const saw30 = s.version;
applyOps(s, [{ op: "hide_from_ai", id: "T-1", hidden: true }], H("hana"));
const inside30 = s.version;
applyOps(s, [{ op: "hide_from_ai", id: "T-1", hidden: false }], H("hana"));
applyOps(s, [{ op: "hide_from_ai", id: "T-1", hidden: true }], H("hana"));
check(boardDelta(s, saw30, true).removed.includes("T-1") && /NO LONGER VISIBLE[^\n]*T-1/.test(summarizeBoard(s, saw30, true, "a")), "hide, show, hide again: the reader who saw it first is told", boardDelta(s, saw30, true).removed);
check(!boardDelta(s, inside30, true).removed.includes("T-1"), "a reader from inside the first hidden stretch never saw it and is not told", boardDelta(s, inside30, true).removed);

s = createBoard({ boardId: "d21", title: "D21", mode: "shared", policy: { aiNeedsApproval: false, aiCanDelete: true } });
applyOps(s, [{ op: "claim_admin" }], H("dana"));
applyOps(s, [{ op: "set_policy", policy: { aiNeedsApproval: false } }], H("dana"));
applyOps(s, [{ op: "upsert", card: { id: "C-5", title: "secret", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "C-4", title: "four", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "C-6", title: "six", sections: sec, checks: PROVEN } },
  { op: "upsert", card: { id: "C-8", title: "eight", sections: sec, checks: PROVEN, blockedBy: ["C-5"] } }, { op: "move", id: "C-5", column: "done" }, { op: "hide_from_ai", id: "C-5", hidden: true }], H("dana"));
const rHidden = applyOps(s, [{ op: "remove", id: "C-5" }], A("ai-x")), rMissing = applyOps(s, [{ op: "remove", id: "C-99" }], A("ai-x"));
check(!rHidden.ok && !rMissing.ok && rHidden.message.replace("C-5", "X") === rMissing.message.replace("C-99", "X") && !!s.cards["C-5"], "removing a hidden id and a missing id get the same answer", [rHidden.message, rMissing.message]);
const bHidden = applyOps(s, [{ op: "upsert", card: { id: "C-4", blockedBy: ["C-5"] } }], A("ai-x")), bMissing = applyOps(s, [{ op: "upsert", card: { id: "C-6", blockedBy: ["C-99"] } }], A("ai-x"));
const v4 = viewFor(s, true).cards["C-4"].blockedBy ?? [], v6 = viewFor(s, true).cards["C-6"].blockedBy ?? [];
check(bHidden.notes?.join().replace("C-4", "Y").replace("C-5", "X") === bMissing.notes?.join().replace("C-6", "Y").replace("C-99", "X") && !v4.length && !v6.length && !(s.cards["C-4"].blockedBy ?? []).includes("C-5"), "a blocker the AI cannot see is left out with the same note either way", { bHidden: bHidden.notes, bMissing: bMissing.notes });
check(applyOps(s, [{ op: "claim", id: "C-4" }], A("ai-x")).ok && applyOps(s, [{ op: "claim", id: "C-6" }], A("ai-y")).ok, "and neither blocks a claim");
applyOps(s, [{ op: "claim", id: "C-8" }], A("ai-z"));
check(!JSON.stringify(viewFor(s, true).cards["C-8"]).includes("C-5") && (s.cards["C-8"].claim?.snap.blockedBy ?? []).includes("C-5"), "a claim's snapshot does not show the AI a hidden blocker", viewFor(s, true).cards["C-8"].claim?.snap.blockedBy);

s = createBoard({ boardId: "d22", title: "D22" });
applyOps(s, [{ op: "upsert", card: { id: "G-1", title: "one", sections: sec, checks: PROVEN } }, { op: "upsert", card: { id: "G-2", title: "two", sections: sec, checks: PROVEN, column: "in_progress" } }], H("riya"));
applyOps(s, [{ op: "claim", id: "G-1" }, { op: "recap", id: "G-1", ...PLAIN }, { op: "move", id: "G-1", column: "done" }], A("ai-impl"));
r = applyOps(s, [{ op: "review", id: "G-1", verdict: "pass", summary: "A plain summary for the person.", confidence: "low", effort: "glance", note: "unsure" }], A("ai-rev"));
check(!r.ok && /needs effort "read"/.test(r.message), "a low-confidence pass cannot be marked for a glance", r.message);
r = applyOps(s, [{ op: "review", id: "G-1", verdict: "pass", summary: "A plain summary for the person.", confidence: "medium", effort: "glance", note: "mostly" }], A("ai-rev"));
check(!r.ok && /needs effort "read"/.test(r.message), "nor a medium one", r.message);
check(applyOps(s, [{ op: "review", id: "G-1", verdict: "pass", summary: "A plain summary for the person.", confidence: "high", effort: "read", note: "large but right" }], A("ai-rev")).ok, "a high-confidence pass may still ask for a full read");
applyOps(s, [{ op: "move", id: "G-2", column: "review" }, { op: "move", id: "G-2", column: "done" }], H("riya"));
check(!s.cards["G-2"].aiReview, "a person approving their own work before an AI got to it leaves no review waiting", s.cards["G-2"].aiReview);
r = applyOps(s, [{ op: "review", id: "G-2", verdict: "pass", summary: "A plain summary for the person.", confidence: "high", note: "late" }], A("ai-rev"));
check(!r.ok, "and an AI cannot review it after it is done", r.message);

s = createBoard({ boardId: "d23", title: "D23" });
applyOps(s, [{ op: "upsert", card: { id: "T-7", title: "seven", owner: "morgan", sections: sec, checks: PROVEN } }, { op: "pick", id: "T-7", for: "pa-a1" }], H("morgan"));
applyOps(s, [{ op: "claim", id: "T-7" }], A("pa-a1"));
r = applyOps(s, [{ op: "handoff", id: "T-7", to: "pa-a2", note: "yours" }], A("pa-a1"));
check(r.ok && s.cards["T-7"].owner === "morgan" && s.cards["T-7"].claim?.by === "pa-a2" && s.cards["T-7"].workers.join() === "pa-a2", "the worker hands on the work; the person stays the owner; the claim moves to an agent that has not written yet", s.cards["T-7"]);
applyOps(s, [{ op: "set_policy", policy: { aiAutoPick: false } }], H("morgan"));
applyOps(s, [{ op: "upsert", card: { id: "T-8", title: "eight", owner: "pa-a3", sections: sec, checks: PROVEN } }], H("morgan"));
applyOps(s, [{ op: "handoff", id: "T-8", to: "pa-a4" }], A("pa-a3"));
const dg33 = summarizeBoard(s, undefined, true, "pa-a4");
check(/HANDED TO YOU by another agent: T-8/.test(dg33) && !/ASSIGNED TO YOU[^\n]*T-8/.test(dg33), "with auto-pick off, a handed-on ticket is not offered as ready to claim", dg33.split("\n").filter((l) => /T-8/.test(l)));

s = createBoard({ boardId: "d24", title: "D24", mode: "shared", admin: "Riya" });
r = applyOps(s, [{ op: "join" }], H("riya"));
check(r.ok && s.admin === "riya" && applyOps(s, [{ op: "set_policy", policy: { aiAutoPick: false } }], H("riya")).ok, "riya joining a board reserved for Riya becomes its admin", { admin: s.admin, r });

console.log(fails ? `\n${fails} FAILED` : "\nALL PASS");
process.exitCode = fails ? 1 : 0;
