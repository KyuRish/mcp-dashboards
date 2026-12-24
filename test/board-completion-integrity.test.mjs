import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, autoCompleteBlocker, autoCompleteDue, basisOf, createBoard } from '../dist/board/board-store.js';

const id = 'T-1';
const human = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-fixture-0123456789abcdef' };
const implementer = { actor: 'builder', actorKind: 'ai', session: 'builder-session' };
const reviewer = { actor: 'reviewer', actorKind: 'ai', session: 'reviewer-session' };
const move = (column) => ({ op: 'move', id, column });
const change = (fields) => ({ op: 'upsert', card: { id, ...fields } });
const evidence = (text) => ({ op: 'evidence', id, check: 'K1', text });
const recap = (found) => ({ op: 'recap', id, result: 'solved', lookedFor: 'Checked the displayed total.', found, next: 'Nothing left to do.' });
const pass = { op: 'review', id, verdict: 'pass', effort: 'glance', confidence: 'high', summary: 'The total matches the ledger.', note: 'Checked the acceptance evidence.' };

function apply(state, actor, ...ops) {
  const result = applyOps(state, ops, actor);
  assert.equal(result.ok, true, result.message);
}

function refuse(state, actor, expected, ...ops) {
  const before = JSON.stringify(state);
  const result = applyOps(state, ops, actor);
  assert.equal(result.ok, false);
  assert.match(result.message, expected);
  assert.equal(JSON.stringify(state), before);
}

function fixture() {
  const state = createBoard({ boardId: 'completion-fixture', title: 'Completion fixture' });
  apply(state, human, { op: 'set_policy', policy: { autoComplete: true, trustedReviewers: ['reviewer'], autoCompleteSampleEvery: 0, autoCompleteAfterHours: 1 } }, change({ title: 'Show the total', estimate: 1, sections: { problem: 'The total is not visible.', solution: 'Use whole units.', alternatives: 'None.', value: 'The total is visible.' }, checks: ['The total matches the ledger.'] }));
  apply(state, implementer, { op: 'claim', id }, evidence('Test: the total matches in whole units.'), recap('The whole-unit total matches.'));
  return state;
}

const question = change({ decision: 'Should the total include credits?' });
const edit = change({ sections: { solution: 'Use tenths.' } });

test('manual approval and automatic completion both wait for an answer', () => {
  const state = fixture();
  apply(state, implementer, move('review'));
  apply(state, reviewer, pass);
  assert.ok(state.cards[id].autoAt);
  apply(state, human, question);
  refuse(state, human, /answer|question/i, move('done'));
  assert.match(autoCompleteBlocker(state, state.cards[id]), /answer|question/i);
  assert.equal(state.cards[id].autoAt, undefined);
  assert.deepEqual(autoCompleteDue(state, Date.now() + 48 * 3_600_000), []);
  apply(state, human, { op: 'decide', id, act: 'answer', text: 'Yes, keep the current treatment.' });
  assert.equal(state.cards[id].column, 'review');
  const currentHuman = () => ({ ...human, basis: [basisOf(state.cards[id])] });
  apply(state, currentHuman(), { op: 'reconcile', id, decision: 'D1', parts: [{ part: id, unchanged: 'The total already includes credits.' }] });
  apply(state, currentHuman(), move('done'));
});

test('hand-in and passing review wait for an answer', () => {
  const working = fixture();
  apply(working, human, question);
  refuse(working, human, /answer|question/i, move('review'));
  const review = fixture();
  apply(review, implementer, move('review'));
  apply(review, human, question);
  refuse(review, reviewer, /answer|question/i, pass);
});

test('an agent cannot replace another person’s pending question', () => {
  const state = fixture();
  apply(state, implementer, move('review'));
  apply(state, reviewer, pass);
  apply(state, human, question);
  refuse(state, implementer, /question|decision/i, change({ decision: 'Does the display fit?' }));
  refuse(state, implementer, /question|decision/i, { op: 'drop', id, reason: 'Work is no longer needed.' });
  assert.equal(state.cards[id].decision.by, human.actor);
  assert.deepEqual(autoCompleteDue(state, Date.now() + 48 * 3_600_000), []);
  apply(state, human, change({ decision: 'Should the total include both kinds of credits?' }));
});

test('an agent can edit or withdraw its own pending question', () => {
  const state = fixture();
  apply(state, implementer, move('review'));
  apply(state, implementer, question);
  apply(state, implementer, change({ decision: 'Should both kinds of credits be included?' }));
  assert.equal(state.cards[id].decision.by, implementer.actor);
  apply(state, implementer, change({ decision: null }));
  assert.equal(state.cards[id].decision, undefined);
});

test('a changed solution needs fresh evidence, recap and independent review', () => {
  const state = fixture();
  apply(state, implementer, move('review'));
  apply(state, reviewer, pass);
  apply(state, human, edit);
  refuse(state, human, /proof.*older/i, move('done'));
  apply(state, human, evidence('Test: the total matches in tenths.'));
  refuse(state, human, /recap.*older/i, move('done'));
  apply(state, human, recap('The total matches in tenths.'));
  refuse(state, human, /review.*older/i, move('done'));
  apply(state, reviewer, pass);
  apply(state, human, { op: 'comment', id, text: 'Thanks for checking.' }, change({ priority: 'high' }));
  apply(state, human, move('done'));
});

test('inline proof in a ticket update follows the requirements in that update', () => {
  const state = fixture();
  apply(state, implementer, change({ ...edit.card, checks: [{ id: 'K1', text: 'The total matches the ledger.', evidence: 'Test: the total matches in tenths.' }] }), recap('The total matches in tenths.'), move('review'));
  assert.equal(state.cards[id].column, 'review');
});

test('material edits must precede proof and recap in the same hand-in', () => {
  const state = fixture();
  refuse(state, implementer, /proof.*older/i, evidence('Test: another check in whole units.'), edit, move('review'));
  apply(state, implementer, edit, evidence('Test: the total matches in tenths.'), recap('The total matches in tenths.'), move('review'));
  apply(state, reviewer, pass);
  refuse(state, human, /changed|older/i, move('done'), change({ sections: { solution: 'Use hundredths.' } }));
});
