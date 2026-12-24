import assert from "node:assert/strict";
import test from "node:test";
import { applyOps, createBoard } from "../dist/board/board-store.js";

const worker = { actor: "worker", actorKind: "ai" };
const person = { actor: "reader", actorKind: "human", deviceKey: "reader-browser-0123456789" };
const sections = { problem: "A total is missing.", solution: "Show the total.", alternatives: "A separate report is not needed.", value: "The total is visible." };
const fixture = () => {
  const board = createBoard({ boardId: "start-rules", title: "Start rules" });
  const out = applyOps(board, ["A", "B", "C"].map((id) => ({ op: "upsert", card: { id, title: id, sections } })), person);
  assert.equal(out.ok, true, out.message);
  return board;
};

test("claim, move and upsert all refuse to start blocked work", () => {
  for (const op of [
    { op: "claim", id: "B" },
    { op: "move", id: "B", column: "in_progress" },
    { op: "upsert", card: { id: "B", column: "in_progress" } },
  ]) {
    const board = fixture();
    assert.equal(applyOps(board, [{ op: "upsert", card: { id: "B", blockedBy: ["A"] } }], person).ok, true);
    const before = JSON.stringify(board);
    const result = applyOps(board, [op], worker);
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.match(result.message, /blocked/);
    assert.equal(JSON.stringify(board), before);
  }
});

test("an agent finishes or releases its existing claim before starting another", () => {
  for (const op of [
    { op: "claim", id: "B" },
    { op: "move", id: "B", column: "in_progress" },
    { op: "upsert", card: { id: "B", column: "in_progress" } },
  ]) {
    const board = fixture();
    assert.equal(applyOps(board, [{ op: "claim", id: "A" }], worker).ok, true);
    const result = applyOps(board, [op], worker);
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.match(result.message, /A.*finish|release/i);
    const afterRelease = applyOps(board, [{ op: "release", id: "A" }, op], worker);
    assert.equal(afterRelease.ok, true, afterRelease.message);
    assert.equal(board.cards.B.claim.by, "worker");
  }
});

test("comment history remains intact beyond one hundred entries", () => {
  const board = fixture();
  for (let i = 0; i < 320; i++) {
    const result = applyOps(board, [{ op: "comment", id: "A", text: `Observation ${i}` }], worker);
    assert.equal(result.ok, true, result.message);
  }
  assert.equal(board.cards.A.comments.length, 320);
  assert.equal(board.cards.A.comments[0].text, "Observation 0");
  assert.equal(board.cards.A.comments.at(-1).text, "Observation 319");
});

test("the ordinary-comment limit refuses new text without deleting earlier discussion", () => {
  const board = fixture();
  for (let batch = 0; batch < 5; batch++) {
    const result = applyOps(board, Array.from({ length: 200 }, (_, i) => ({ op: "comment", id: "A", text: `Observation ${batch * 200 + i}` })), worker);
    assert.equal(result.ok, true, result.message);
  }
  const before = JSON.stringify(board);
  const refused = applyOps(board, [{ op: "comment", id: "A", text: "One more" }], worker);
  assert.equal(refused.ok, false);
  assert.match(refused.message, /1000.*Nothing was removed/);
  assert.equal(JSON.stringify(board), before);
  assert.equal(board.cards.A.comments[0].text, "Observation 0");
  assert.equal(board.cards.A.comments.at(-1).text, "Observation 999");
});

test("only a person can override the missing peer review with a recorded reason", () => {
  const board = fixture();
  const handIn = applyOps(board, [
    { op: "claim", id: "A" },
    { op: "upsert", card: { id: "A", checks: [{ text: "The total is visible", evidence: "totals.test.mjs: visible total, pass" }] } },
    { op: "recap", id: "A", result: "solved", lookedFor: "Whether the total is visible.", found: "The total appears under the list.", next: "Ready for review." },
    { op: "move", id: "A", column: "done" },
  ], worker);
  assert.equal(handIn.ok, true, handIn.message);
  const override = { op: "move", id: "A", column: "done", overrideReason: "I reviewed the result myself." };
  const ai = applyOps(board, [override], worker);
  assert.equal(ai.ok, false);
  const missing = applyOps(board, [{ ...override, overrideReason: " " }], person);
  assert.equal(missing.ok, false);
  const approved = applyOps(board, [override], person);
  assert.equal(approved.ok, true, approved.message);
  assert.equal(board.cards.A.column, "done");
  assert.match(board.cards.A.reviews.at(-1).note, /I reviewed the result myself/);
});
