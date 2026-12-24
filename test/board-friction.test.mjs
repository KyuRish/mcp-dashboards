// Agents are refused only to protect proof or a person's decision; elsewhere the board does the step and says so.
import test from "node:test";
import assert from "node:assert/strict";
import { applyOps, createBoard, expireClaims } from "../dist/board/board-store.js";

const HOUR = 3_600_000;
const sec = { problem: "Totals are missing.", solution: "Add a totals row.", alternatives: "A separate report.", value: "Totals at a glance." };
const PROVEN = [{ text: "it does what the ticket asks", evidence: "test run: pass" }];
const RECAP = { result: "solved", lookedFor: "What the ticket asked for.", found: "The totals row shows the sum.", next: "Nothing is left to do." };
const A = (actor, session) => ({ actor, actorKind: "ai", ...(session ? { session } : {}) });
const riya = { actor: "riya", actorKind: "human", deviceKey: "k-riya-0123456789abcdef" };
const notes = (r) => (r.notes ?? []).join(" | ");

function board(boardId, policy = {}) {
  const s = createBoard({ boardId, title: boardId, policy: { aiAutoPick: true, ...policy } });
  const r = applyOps(s, [
    { op: "upsert", card: { id: "T-1", title: "Totals row", sections: sec, checks: PROVEN } },
    { op: "upsert", card: { id: "T-2", title: "Export", sections: sec, checks: PROVEN } },
  ], riya);
  assert.equal(r.ok, true, r.message);
  return s;
}

function sentBack(boardId) {
  const s = board(boardId);
  assert.equal(applyOps(s, [{ op: "claim", id: "T-1" }, { op: "recap", id: "T-1", ...RECAP }, { op: "move", id: "T-1", column: "review" }], A("helper")).ok, true);
  const r = applyOps(s, [{ op: "review", id: "T-1", verdict: "changes", summary: "The legend is missing.", note: "add the legend" }], A("reviewer"));
  assert.equal(r.ok, true, r.message);
  assert.equal(s.cards["T-1"].waiting?.to, "helper");
  return s;
}

function lapsed(boardId) {
  const s = board(boardId);
  assert.equal(applyOps(s, [{ op: "claim", id: "T-1" }, { op: "progress", id: "T-1", note: "adding the row" }], A("helper")).ok, true);
  assert.deepEqual(expireClaims(s, Date.now() + 200 * HOUR), ["T-1"]);
  assert.equal(s.cards["T-1"].claim, undefined);
  return s;
}

test("work sent back to an agent is taken back for it when it writes on the ticket", () => {
  const s = sentBack("reclaim-returned");
  const r = applyOps(s, [{ op: "progress", id: "T-1", note: "adding the legend" }], A("helper"));
  assert.equal(r.ok, true, r.message);
  assert.equal(s.cards["T-1"].claim?.by, "helper");
  assert.equal(s.cards["T-1"].waiting, undefined);
  assert.match(notes(r), /T-1: reviewer sent it back/);
  assert.match(notes(r), /claim(ed)? .*again|took .*back/i);
});

test("an ended claim is taken back for the agent when it writes on the ticket", () => {
  for (const op of [
    { op: "progress", id: "T-1", note: "still adding the row" },
    { op: "upsert", card: { id: "T-1", notes: "row goes under the table" } },
    { op: "heartbeat", id: "T-1" },
  ]) {
    const s = lapsed(`reclaim-lapsed-${op.op}`);
    const r = applyOps(s, [op], A("helper"));
    assert.equal(r.ok, true, `${op.op}: ${r.message}`);
    assert.equal(s.cards["T-1"].claim?.by, "helper", op.op);
    assert.match(notes(r), /claim on T-1 had ended/, op.op);
  }
});

test("taking a claim back still respects another agent's live claim", () => {
  const s = lapsed("reclaim-taken");
  assert.equal(applyOps(s, [{ op: "upsert", card: { id: "T-1", owner: "other" } }], riya).ok, true);
  const taken = applyOps(s, [{ op: "claim", id: "T-1" }], A("other"));
  assert.equal(taken.ok, true, taken.message);
  const before = JSON.stringify(s);
  const r = applyOps(s, [{ op: "progress", id: "T-1", note: "still adding the row" }], A("helper"));
  assert.equal(r.ok, false);
  assert.match(r.message, /other/);
  assert.equal(JSON.stringify(s), before);
});

test("an agent may create a ticket before every description section is written", () => {
  const s = board("create-loose");
  const r = applyOps(s, [{ op: "upsert", card: { title: "Idea for later", sections: { problem: "Exports are slow." } } }], A("helper"));
  assert.equal(r.ok, true, r.message);
  const id = r.notes.find((n) => n.startsWith("created ")).slice(8);
  assert.match(notes(r), new RegExp(`${id}: .*Solution finalised.*before (it can be started|starting)`));
  const c = applyOps(s, [{ op: "claim", id }], A("helper"));
  assert.equal(c.ok, false);
  assert.match(c.message, /Fill the description/);
});

test("a label a person removed is left off an agent's ticket with a note", () => {
  const s = board("label-removed");
  assert.equal(applyOps(s, [{ op: "label_add", name: "obs" }], riya).ok, true);
  assert.equal(applyOps(s, [{ op: "label_remove", name: "obs" }], riya).ok, true);
  const r = applyOps(s, [{ op: "upsert", card: { id: "T-2", labels: ["obs", "ui"] } }], A("helper"));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(s.cards["T-2"].labels, ["ui"]);
  assert.equal(s.labels.obs, undefined);
  assert.match(notes(r), /riya removed the label "obs"/);
});

test("an agent's workers list on an existing ticket is ignored with a note", () => {
  const s = board("workers-ignored");
  const r = applyOps(s, [{ op: "upsert", card: { id: "T-2", workers: ["someone"], notes: "export as CSV" } }], A("helper"));
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(s.cards["T-2"].workers, []);
  assert.equal(s.cards["T-2"].notes, "export as CSV");
  assert.match(notes(r), /workers/);
});

test("the one-claim refusal says how to switch, and switching in one write works", () => {
  const s = board("one-claim");
  assert.equal(applyOps(s, [{ op: "claim", id: "T-1" }], A("helper")).ok, true);
  const r = applyOps(s, [{ op: "claim", id: "T-2" }], A("helper"));
  assert.equal(r.ok, false);
  assert.match(r.message, /release.*T-1.*claim.*T-2.*one write/);
  const sw = applyOps(s, [{ op: "release", id: "T-1" }, { op: "claim", id: "T-2" }], A("helper"));
  assert.equal(sw.ok, true, sw.message);
  assert.equal(s.cards["T-2"].claim?.by, "helper");
  assert.equal(s.cards["T-1"].claim, undefined);
});

test("a ticket another agent owns names the owner and who can reassign it", () => {
  const s = board("owned");
  assert.equal(applyOps(s, [{ op: "claim", id: "T-2" }], A("helper")).ok, true);
  assert.equal(applyOps(s, [{ op: "upsert", card: { id: "T-1", owner: "helper" } }], riya).ok, true);
  const r = applyOps(s, [{ op: "claim", id: "T-1" }], A("other"));
  assert.equal(r.ok, false);
  assert.match(r.message, /owned by helper/);
  assert.match(r.message, /Project Manager or a person/);
});

test("a worker starts work for its chat and expiry routes pickup back to the chat", () => {
  const s = board("worker-expiry");
  const started = applyOps(s, [{ op: "claim", id: "T-1" }, { op: "progress", id: "T-1", note: "Adding the row" }], A("helper/worker", "implementation"));
  assert.equal(started.ok, true, started.message);
  assert.equal(s.cards["T-1"].owner, "helper");
  assert.equal(s.cards["T-1"].claim?.by, "helper/worker");
  assert.equal(s.cards["T-1"].progress?.by, "helper/worker");
  expireClaims(s, Date.now() + 200 * HOUR);
  assert.equal(s.cards["T-1"].waiting?.to, "helper");
  const next = applyOps(s, [{ op: "progress", id: "T-1", note: "Taking this over" }], A("helper"));
  assert.equal(next.ok, true, next.message);
  assert.equal(s.cards["T-1"].claim?.by, "helper");
});

test("a sibling review counts for a person, but a contributor cannot review their own work", () => {
  const s = board("worker-review");
  const handed = applyOps(s, [{ op: "claim", id: "T-1" }, { op: "recap", id: "T-1", ...RECAP }, { op: "move", id: "T-1", column: "review" }], A("helper/builder", "implementation"));
  assert.equal(handed.ok, true, handed.message);
  const pass = { op: "review", id: "T-1", verdict: "pass", summary: "The totals match.", confidence: "high", effort: "glance", note: "Checked the totals against the rows." };
  const self = applyOps(s, [pass], A("helper/builder", "changed-context"));
  assert.equal(self.ok, false);
  assert.match(self.message, /worked on T-1; a different AI has to review it/);
  const sibling = applyOps(s, [pass], A("helper/reviewer", "different-context"));
  assert.equal(sibling.ok, true, sibling.message);
  assert.equal(s.cards["T-1"].aiReview?.session, "same");
  assert.equal(s.cards["T-1"].autoAt, undefined);
  const approved = applyOps(s, [{ op: "move", id: "T-1", column: "done" }], riya);
  assert.equal(approved.ok, true, approved.message);
});

test("a worker cannot claim human-owned work by using that person's name as a prefix", () => {
  const s = board("worker-human-prefix");
  assert.equal(applyOps(s, [{ op: "upsert", card: { id: "T-1", owner: "riya" } }], riya).ok, true);
  const r = applyOps(s, [{ op: "claim", id: "T-1" }], A("riya/worker"));
  assert.equal(r.ok, false);
  assert.equal(s.cards["T-1"].claim, undefined);
});
