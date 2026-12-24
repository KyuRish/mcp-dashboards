import assert from "node:assert/strict";
import test from "node:test";
import { applyOps, createBoard } from "../dist/board/board-store.js";

const person = { actor: "reader", actorKind: "human", deviceKey: "reader-browser-key-0123456789" };
const ai = (actor) => ({ actor, actorKind: "ai" });
const sections = { problem: "A total is missing.", solution: "Show the total.", alternatives: "No extra report.", value: "Readers see the total." };
function fixture(policy = {}) {
  const state = createBoard({ boardId: "start-variants", title: "Start variants", policy });
  assert.equal(applyOps(state, ["A", "B"].map((id) => ({ op: "upsert", card: { id, title: id, sections } })), person).ok, true);
  return state;
}

test("new work-column tickets obey active-claim, blocker and decision checks", () => {
  for (const reason of ["claim", "blocked", "decision"]) {
    const state = fixture();
    if (reason === "claim") assert.equal(applyOps(state, [{ op: "claim", id: "A" }], ai("worker")).ok, true);
    const card = { title: "New work", column: "in_progress", sections, ...(reason === "blocked" ? { blockedBy: ["A"] } : {}), ...(reason === "decision" ? { decision: "Choose the output format." } : {}) };
    const before = JSON.stringify(state);
    const result = applyOps(state, [{ op: "upsert", card }], ai("worker"));
    assert.equal(result.ok, false, `${reason}: ${JSON.stringify(result)}`);
    assert.equal(JSON.stringify(state), before);
  }
});

test("posting progress cannot start work that a claim would refuse", () => {
  for (const reason of ["claim", "blocked", "decision", "permission"]) {
    const state = fixture({ aiAutoPick: reason !== "permission" });
    if (reason === "claim") assert.equal(applyOps(state, [{ op: "claim", id: "A" }], ai("worker")).ok, true);
    const change = { id: "B", column: "in_progress", ...(reason === "blocked" ? { blockedBy: ["A"] } : {}), ...(reason === "decision" ? { decision: "Choose the output format." } : {}) };
    assert.equal(applyOps(state, [{ op: "upsert", card: change }], person).ok, true);
    const before = JSON.stringify(state);
    const result = applyOps(state, [{ op: "progress", id: "B", note: "Working on the total." }], ai("worker"));
    assert.equal(result.ok, false, `${reason}: ${JSON.stringify(result)}`);
    assert.equal(JSON.stringify(state), before);
  }
});

test("handoffs cannot give an agent conflicting, blocked or undecided work", () => {
  for (const reason of ["claim", "blocked", "decision"]) {
    const state = fixture();
    assert.equal(applyOps(state, [{ op: "claim", id: "B" }], ai("sender")).ok, true);
    if (reason === "claim") assert.equal(applyOps(state, [{ op: "claim", id: "A" }], ai("recipient")).ok, true);
    if (reason !== "claim") assert.equal(applyOps(state, [{ op: "upsert", card: { id: "B", ...(reason === "blocked" ? { blockedBy: ["A"] } : { decision: "Choose the output format." }) } }], person).ok, true);
    const before = JSON.stringify(state);
    const result = applyOps(state, [{ op: "handoff", id: "B", to: "recipient", note: "Continue from the current total." }], ai("sender"));
    assert.equal(result.ok, false, `${reason}: ${JSON.stringify(result)}`);
    if (reason === "claim") {
      assert.match(result.message, /recipient.*already holds A/);
      assert.doesNotMatch(result.message, /claimed by you/);
    }
    assert.equal(JSON.stringify(state), before);
  }
});

test("filing work for another agent names the agent that already holds a claim", () => {
  const state = fixture();
  assert.equal(applyOps(state, [{ op: "claim", id: "A" }], ai("recipient")).ok, true);
  const before = JSON.stringify(state);
  const result = applyOps(state, [{ op: "upsert", card: { title: "Imported work", column: "in_progress", owner: "recipient", sections } }], ai("planner"));
  assert.equal(result.ok, false);
  assert.match(result.message, /recipient.*already holds A/);
  assert.doesNotMatch(result.message, /claimed by you/);
  assert.equal(JSON.stringify(state), before);
});

test("hiding a ticket ends its inaccessible claim while preserving the work", () => {
  for (const hide of [{ op: "upsert", card: { id: "A", hiddenFromAi: true } }, { op: "hide_from_ai", id: "A", hidden: true }]) {
    const state = fixture();
    assert.equal(applyOps(state, [{ op: "claim", id: "A" }, { op: "progress", id: "A", note: "The total is in place." }], ai("worker")).ok, true);
    assert.equal(applyOps(state, [hide], person).ok, true);
    assert.equal(state.cards.A.claim, undefined);
    assert.equal(state.cards.A.progress.note, "The total is in place.");
    const result = applyOps(state, [{ op: "claim", id: "B" }], ai("worker"));
    assert.equal(result.ok, true, result.message);
    assert.ok(!JSON.stringify(result).includes('"A"'));
  }
});

test("the implementer may pull back its hand-in without a new human queue permission", () => {
  const state = createBoard({ boardId: "pull-back", title: "Pull back", policy: { aiAutoPick: false, aiPeerReview: false } });
  assert.equal(applyOps(state, [{ op: "upsert", card: { id: "A", title: "A", sections } }], ai("worker")).ok, true);
  assert.equal(applyOps(state, [{ op: "pick", id: "A", for: "worker" }], person).ok, true);
  assert.equal(applyOps(state, [
    { op: "claim", id: "A" },
    { op: "upsert", card: { id: "A", checks: [{ text: "The total is visible", evidence: "total.test: visible total, pass" }] } },
    { op: "recap", id: "A", result: "solved", lookedFor: "Whether the total is visible.", found: "The total is shown under the list.", next: "Ready for review." },
    { op: "move", id: "A", column: "review" },
  ], ai("worker")).ok, true);
  const result = applyOps(state, [{ op: "move", id: "A", column: "in_progress" }], ai("worker"));
  assert.equal(result.ok, true, result.message);
});
