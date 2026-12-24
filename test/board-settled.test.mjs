// What an agent may do to handed-in, completed or dropped work, flags and blockers, and what hand-in replies say.
import { applyOps, createBoard } from "../dist/board/board-store.js";

let fails = 0;
const ok = (m) => console.log("ok  ", m);
const fail = (m) => { console.error("FAIL", m); fails++; };
const expect = (cond, m, extra) => (cond ? ok(m) : fail(`${m}${extra !== undefined ? " :: " + JSON.stringify(extra).slice(0, 500) : ""}`));

const WORKER = { actor: "worker-1", actorKind: "ai" };
const OTHER = { actor: "other-1", actorKind: "ai" };
const THIRD = { actor: "third-1", actorKind: "ai" };
const PERSON = { actor: "riya", actorKind: "human", deviceKey: "browser-of-riya-0123456789" };
const sections = { problem: "Totals are missing.", solution: "Add a totals row.", alternatives: "A report page; too far away.", value: "Totals visible at once." };
let recaps = 0;
const recap = (id) => ({ op: "recap", id, result: "solved", lookedFor: "What the ticket asked for.", found: `It does what was asked (recap ${++recaps}).`, next: "Nothing is left to do." });
let proofs = 0;
const proved = () => [{ text: "the totals row shows", evidence: `totals test ${++proofs}: pass` }, { text: "the totals add up", evidence: `sums test ${++proofs}: pass` }];
const pass = { op: "review", verdict: "pass", summary: "A plain summary for the person.", confidence: "medium", effort: "read", note: "read the tests" };

function board(policy) {
  const s = createBoard({ boardId: "t", title: "T", policy, columns: [
    { id: "todo", label: "To Do", kind: "unstarted" }, { id: "doing", label: "In Progress", kind: "started" },
    { id: "review", label: "Review", kind: "started", review: "human" }, { id: "approved", label: "Approved", kind: "done" },
    { id: "live", label: "Live", kind: "done" }, { id: "dropped", label: "Dropped", kind: "canceled" } ] });
  applyOps(s, [{ op: "upsert", card: { title: "person joins", column: "todo" } }, { op: "remove", id: "T-1" }], PERSON);
  return s;
}

function file(s, id, by = WORKER) {
  const r = applyOps(s, [{ op: "upsert", card: { id, title: `ticket ${id}`, sections, checks: proved() } }], by);
  if (!r.ok) throw new Error(r.message);
}

function inReview(s, id, by = WORKER) {
  file(s, id, by);
  const r = applyOps(s, [{ op: "claim", id }, recap(id), { op: "move", id, column: "approved" }], by);
  if (!r.ok || s.cards[id].column !== "review") throw new Error(r.message ?? s.cards[id].column);
}

function approved(s, id) {
  inReview(s, id);
  let r = applyOps(s, [{ op: "review", id, ...pass }], OTHER);
  if (!r.ok) throw new Error(r.message);
  r = applyOps(s, [{ op: "move", id, column: "approved" }], PERSON);
  if (!r.ok) throw new Error(r.message);
}

{
  const s = board();
  inReview(s, "A");
  const before = JSON.stringify(s.cards.A.checks);
  for (const [who, name] of [[OTHER, "another agent"], [WORKER, "the agent that did the work"]]) {
    for (const [op, what] of [
      [{ op: "section", id: "A", key: "value", text: "Something else." }, "a section"],
      [{ op: "evidence", id: "A", check: "K1", text: "a new proof line: pass" }, "a proof"],
      [{ op: "evidence", id: "A", check: "K1", unproven: "could not check it" }, "a proof marked not proven"],
      [recap("A"), "the recap"],
      [{ op: "progress", id: "A", note: "still looking" }, "a progress note"],
      [{ op: "upsert", card: { id: "A", notes: "more notes" } }, "the notes"],
      [{ op: "upsert", card: { id: "A", priority: "high" } }, "the priority"],
    ]) {
      const r = applyOps(s, [op], who);
      expect(!r.ok && r.error === "forbidden" && /waits in Review, where no agent edits it/.test(r.message), `in Review, ${name} cannot change ${what}`, r);
    }
  }
  expect(JSON.stringify(s.cards.A.checks) === before, "the proofs of a ticket in Review stay as handed in");
  const r0 = applyOps(s, [{ op: "section", id: "A", key: "value", text: "Something else." }], OTHER);
  expect(/move it back to In Progress, change it and hand it in again, all in one call/.test(r0.message) && /send it back with op review, verdict "changes"/.test(r0.message), "the refusal says what each agent does instead", r0.message);

  let r = applyOps(s, [{ op: "comment", id: "A", text: "the totals look off" }], OTHER);
  expect(r.ok, "in Review, a comment stays open", r);
  r = applyOps(s, [{ op: "upsert", card: { id: "A", flag: "waits on a licence" } }], OTHER);
  expect(r.ok && s.cards.A.flag === "waits on a licence", "in Review, an agent may raise a flag", r);
  r = applyOps(s, [{ op: "upsert", card: { id: "A", decision: "Which currency do the totals use?" } }], OTHER);
  expect(r.ok && s.cards.A.decision?.ask, "in Review, an agent may ask a person to decide", r);
  r = applyOps(s, [{ op: "upsert", card: { id: "A", decision: null } }], OTHER);
  expect(r.ok && !s.cards.A.decision, "the agent that asked may clear its question", r);
  r = applyOps(s, [{ op: "upsert", card: { id: "A", title: "ticket A", sections } }], OTHER);
  expect(r.ok, "sending the ticket's own values again changes nothing and is not refused", r);
  r = applyOps(s, [{ op: "section", id: "A", key: "value", text: "A person's wording." }], PERSON);
  expect(r.ok && s.cards.A.sections.value.text === "A person's wording.", "a person still edits a ticket in Review", r);
}

{
  const s = board();
  inReview(s, "A");
  applyOps(s, [{ op: "review", id: "A", ...pass }], OTHER);
  const r = applyOps(s, [{ op: "upsert", card: { id: "A", flag: "waits on a licence" } }], THIRD);
  expect(r.ok && s.cards.A.aiReview?.status === "passed", "a flag raised in Review leaves its AI pass in place", s.cards.A.aiReview);
}

{
  const s = board();
  inReview(s, "A");
  applyOps(s, [{ op: "review", id: "A", ...pass }], OTHER);
  const r = applyOps(s, [
    { op: "move", id: "A", column: "doing" },
    { op: "evidence", id: "A", check: "K1", text: "a better proof line: pass" },
    { op: "move", id: "A", column: "approved" },
  ], WORKER);
  const c = s.cards.A;
  expect(r.ok && c.column === "review" && c.checks[0].evidence.text === "a better proof line: pass", "the worker moves it back, proves it and hands it in again in one call", r);
  expect(c.aiReview?.status === "pending", "the change needs a new AI review", c.aiReview);
  expect(!c.claim && c.handedIn?.by === "worker-1", "no claim is left behind, and the hand-in is on record", c);
}

{
  const s = board();
  inReview(s, "A");
  applyOps(s, [{ op: "review", id: "A", ...pass }], OTHER);
  let r = applyOps(s, [{ op: "review", id: "A", verdict: "changes", summary: "The totals are wrong on small screens.", note: "row hidden under 400px" }], THIRD);
  expect(r.ok && s.cards.A.column === "doing" && s.cards.A.aiReview?.status === "changes", "another agent sends it back even after a pass", r);
  expect(!s.cards.A.claim && s.cards.A.waiting?.to === "worker-1" && s.cards.A.owner === "worker-1", "the old worker is the one to pick it up; no claim is made for it", s.cards.A);

  const off = board({ aiPeerReview: false });
  inReview(off, "B");
  expect(off.cards.B.aiReview === undefined, "this board asks for no AI review", off.cards.B.aiReview);
  r = applyOps(off, [{ op: "review", id: "B", verdict: "changes", summary: "The totals are wrong on small screens.", note: "row hidden under 400px" }], OTHER);
  expect(r.ok && off.cards.B.column === "doing", "an agent can send it back when the board asks for no AI review", r);

  const again = board({ aiPeerReview: false });
  inReview(again, "C");
  r = applyOps(again, [{ op: "review", id: "C", ...pass }], OTHER);
  expect(!r.ok && /not waiting for an AI review/.test(r.message), "a pass still needs a ticket waiting for one", r);
  r = applyOps(again, [{ op: "review", id: "C", verdict: "changes", summary: "The totals are wrong.", note: "n" }], WORKER);
  expect(!r.ok && /a different AI has to review it\. To change it yourself, move it back/.test(r.message), "the worker cannot send its own back with a review; it is told to move it", r);
}

{
  const s = board();
  approved(s, "D");
  for (const [op, what] of [
    [{ op: "move", id: "D", column: "todo" }, "reopen it to To Do"],
    [{ op: "move", id: "D", column: "doing" }, "reopen it to In Progress"],
    [{ op: "move", id: "D", column: "review" }, "move it back to Review"],
    [{ op: "section", id: "D", key: "value", text: "Changed after approval." }, "edit a section"],
    [{ op: "evidence", id: "D", check: "K1", text: "another proof line: pass" }, "change a proof"],
    [recap("D"), "write a recap"],
    [{ op: "progress", id: "D", note: "more" }, "post progress"],
    [{ op: "upsert", card: { id: "D", flag: "looks wrong" } }, "flag it"],
    [{ op: "upsert", card: { id: "D", notes: "more" } }, "change the notes"],
    [{ op: "handoff", id: "D", to: "third-1" }, "hand it over"],
  ]) {
    const r = applyOps(s, [op], WORKER);
    expect(!r.ok && r.error === "forbidden" && /completed; only a person reopens it/.test(r.message), `an agent cannot ${what} on a completed ticket`, r);
  }
  let r = applyOps(s, [{ op: "comment", id: "D", text: "shipped in the morning" }], WORKER);
  expect(r.ok, "an agent may comment on a completed ticket", r);
  r = applyOps(s, [{ op: "move", id: "D", column: "live" }], WORKER);
  expect(r.ok && s.cards.D.column === "live", "an agent may move it to another done column", r);
  r = applyOps(s, [{ op: "move", id: "D", column: "approved" }], OTHER);
  expect(r.ok && s.cards.D.column === "approved", "and back between done columns", r);
  r = applyOps(s, [{ op: "move", id: "D", column: "doing" }], PERSON);
  expect(r.ok && s.cards.D.column === "doing", "a person reopens it", r);

  file(s, "E");
  r = applyOps(s, [{ op: "drop", id: "E", reason: "no longer needed" }], PERSON);
  expect(r.ok && s.cards.E.column === "dropped", "a person drops a ticket", r);
  for (const [op, what] of [
    [{ op: "move", id: "E", column: "todo" }, "bring it back"],
    [{ op: "upsert", card: { id: "E", notes: "more" } }, "change the notes"],
    [{ op: "section", id: "E", key: "value", text: "x y z" }, "edit a section"],
  ]) {
    const x = applyOps(s, [op], WORKER);
    expect(!x.ok && /dropped; only a person brings it back/.test(x.message), `an agent cannot ${what} on a dropped ticket`, x);
  }
  r = applyOps(s, [{ op: "comment", id: "E", text: "was this on purpose?" }], WORKER);
  expect(r.ok, "an agent may comment on a dropped ticket", r);
  r = applyOps(s, [{ op: "restore", id: "E" }], PERSON);
  expect(r.ok && s.cards.E.column === "todo", "a person brings it back", r);
}

{
  const s = board();
  file(s, "F");
  applyOps(s, [{ op: "upsert", card: { id: "F", flag: "legal has to look first" } }], PERSON);
  let r = applyOps(s, [{ op: "upsert", card: { id: "F", flag: null } }], OTHER);
  expect(!r.ok && /riya flagged F; only a person clears or changes that flag/.test(r.message), "an agent cannot clear a person's flag", r);
  r = applyOps(s, [{ op: "upsert", card: { id: "F", flag: "legal said yes" } }], WORKER);
  expect(!r.ok, "nor reword it, even the ticket's creator", r);
  r = applyOps(s, [{ op: "upsert", card: { id: "F", flag: "legal has to look first" } }], OTHER);
  expect(r.ok && s.cards.F.flag === "legal has to look first", "sending the same words changes nothing", r);
  r = applyOps(s, [{ op: "upsert", card: { id: "F", flag: null } }], PERSON);
  expect(r.ok && !s.cards.F.flag, "a person clears it", r);
  r = applyOps(s, [{ op: "upsert", card: { id: "F", flag: "tests are flaky" } }], WORKER);
  expect(r.ok && s.cards.F.flag === "tests are flaky", "an agent raises a flag", r);
  r = applyOps(s, [{ op: "upsert", card: { id: "F", flag: null } }], OTHER);
  expect(r.ok && !s.cards.F.flag, "any agent clears an agent's flag", r);

  const r2 = applyOps(s, [{ op: "upsert", card: { title: "filed flagged", flag: "needs a look" } }], PERSON);
  const id = Object.values(s.cards).find((c) => c.title === "filed flagged").id;
  const r3 = applyOps(s, [{ op: "upsert", card: { id, flag: null } }], OTHER);
  expect(r2.ok && !r3.ok, "a flag a person filed the ticket with is theirs too", r3);
}

{
  const s = board();
  for (const id of ["B1", "B2", "B3", "G"]) file(s, id);
  let r = applyOps(s, [{ op: "upsert", card: { id: "G", blockedBy: ["B1"] } }], PERSON);
  expect(r.ok && s.cards.G.personBlockers.includes("B1"), "a person's blocker is recorded as theirs", s.cards.G);
  r = applyOps(s, [{ op: "upsert", card: { id: "G", blockedBy: [] } }], OTHER);
  expect(!r.ok && /A person set B1 as blocking G; only a person removes that/.test(r.message), "an agent cannot remove a person's blocker", r);
  r = applyOps(s, [{ op: "upsert", card: { id: "G", blockedBy: ["B1", "B2"] } }], OTHER);
  expect(r.ok && s.cards.G.blockedBy.join() === "B1,B2", "an agent may add one", r);
  r = applyOps(s, [{ op: "upsert", card: { id: "G", blockedBy: ["B1"] } }], WORKER);
  expect(r.ok && s.cards.G.blockedBy.join() === "B1", "any agent may remove an agent's blocker", r);
  applyOps(s, [{ op: "upsert", card: { id: "G", blockedBy: ["B1", "B2"] } }], OTHER);
  r = applyOps(s, [{ op: "upsert", card: { id: "G", blockedBy: ["B1", "B2", "B3"] } }], PERSON);
  expect(r.ok && s.cards.G.personBlockers.join() === "B1,B3", "a person saving the list does not take over an agent's blocker", s.cards.G.personBlockers);
  r = applyOps(s, [{ op: "upsert", card: { id: "G", blockedBy: ["B1", "B3"] } }], WORKER);
  expect(r.ok, "so an agent can still remove that one", r);
  r = applyOps(s, [{ op: "drop", id: "B1", supersededBy: "B2" }], PERSON);
  expect(r.ok && s.cards.G.personBlockers.includes("B2") && !s.cards.G.personBlockers.includes("B1"), "a person's blocker follows the ticket that replaces it", s.cards.G);
  r = applyOps(s, [{ op: "upsert", card: { id: "G", blockedBy: ["B3"] } }], WORKER);
  expect(!r.ok && /B2/.test(r.message), "and stays theirs", r);
  r = applyOps(s, [{ op: "upsert", card: { id: "G", blockedBy: [] } }], PERSON);
  expect(r.ok && s.cards.G.blockedBy.length === 0 && s.cards.G.personBlockers.length === 0, "a person removes them", s.cards.G);

  file(s, "H");
  applyOps(s, [{ op: "upsert", card: { id: "H", blockedBy: ["B3"] } }], PERSON);
  delete s.cards.H.personBlockers;
  r = applyOps(s, [{ op: "upsert", card: { id: "H", blockedBy: [] } }], OTHER);
  expect(!r.ok, "with no record per blocker, a list a person last set counts as theirs", r);
  applyOps(s, [{ op: "upsert", card: { id: "H", blockedBy: [] } }], PERSON);
  applyOps(s, [{ op: "upsert", card: { id: "H", blockedBy: ["B3"] } }], WORKER);
  delete s.cards.H.personBlockers;
  r = applyOps(s, [{ op: "upsert", card: { id: "H", blockedBy: [] } }], OTHER);
  expect(r.ok, "and a list an agent last set does not", r);
}

{
  const s = board();
  inReview(s, "A");
  const { version } = s, at = s.cards.A.handedIn.at, cardV = s.cards.A.v;
  const r = applyOps(s, [{ op: "move", id: "A", column: "live" }], WORKER);
  expect(r.ok && s.version === version && s.cards.A.v === cardV, "a repeated hand-in changes nothing", { version: s.version, was: version });
  expect(s.cards.A.handedIn.at === at, "and does not restart the AI review wait", s.cards.A.handedIn);
  expect(r.notes?.some((n) => /A already waits in Review for an AI review and then a person's approval; nothing changed/.test(n)), "and says the ticket already waits", r.notes);
  const u = applyOps(s, [{ op: "review", id: "A", ...pass }], OTHER);
  expect(u.ok, "a review passes", u);
  const r2 = applyOps(s, [{ op: "move", id: "A", column: "approved" }], WORKER);
  expect(r2.ok && r2.notes?.some((n) => /A already waits in Review for a person's approval; nothing changed/.test(n)), "after a pass it only waits for the person", r2.notes);

  const long = "the totals row shows under the table on every screen size we support, on a phone too";
  applyOps(s, [{ op: "upsert", card: { id: "P", title: "ticket P", sections, checks: [long, "the totals add up"] } }, { op: "claim", id: "P" }], WORKER);
  const p = applyOps(s, [{ op: "move", id: "P", column: "live" }], WORKER);
  expect(!p.ok && p.message.startsWith("An agent does not complete tickets on this board: moving P in Live hands it in for review. Prove P"), "the refusal leads with what the move does", p.message);
  expect(!/Add checks/.test(p.message), "it does not ask for checks the ticket already has", p.message);
  expect(p.message.includes(`K1 "${long.slice(0, 60)}..."`), "cut check text ends in dots", p.message);

  const n = applyOps(s, [{ op: "upsert", card: { title: "straight to Live", column: "live", sections } }], WORKER);
  expect(!n.ok && n.message.startsWith("An agent does not complete tickets on this board: filing") && /no acceptance checks yet\. Add checks/.test(n.message) && /file it without a column/.test(n.message), "a new ticket filed in a done column is told the same, and how to file it", n.message);

  const c = applyOps(s, [{ op: "upsert", card: { id: "P", checks: [{ text: long, evidence: "row test: pass" }, { text: "the totals add up", evidence: "sums test: pass" }] } }, { op: "move", id: "P", column: "doing" }], WORKER);
  const q = applyOps(s, [{ op: "move", id: "P", column: "live" }], WORKER);
  expect(c.ok && !q.ok && q.message.startsWith("An agent does not complete tickets on this board") && /Tell the people what P came to/.test(q.message), "a missing recap is refused the same way", q.message);
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exitCode = fails ? 1 : 0;
