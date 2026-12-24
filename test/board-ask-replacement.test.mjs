import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, createBoard } from '../dist/board/board-store.js';

const owner = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-browser-0123456789' };
const asker = { actor: 'planner', actorKind: 'ai' };
const card = 'T-1';
const choices = [{ id: 'keep', label: 'Keep the current layout' }, { id: 'change', label: 'Use a stacked layout' }];

function fixture() {
  const state = createBoard({ boardId: 'ask-replacement', title: 'Ask replacement' });
  const apply = (ops, who = owner) => applyOps(state, ops, who);
  const save = (op, who) => {
    const result = apply([op], who);
    assert.equal(result.ok, true, result.message);
  };
  save({ op: 'upsert', card: { id: card, title: 'Phone layout' } });
  save({ op: 'decide', id: card, text: 'Use a carousel.' });
  save({ op: 'upsert', card: { id: card, decision: { ask: 'Which layout now?', options: choices, replacement: { replaces: ['D1'], choice: 'change', detail: 'Show all cards without a swipe.' } } } }, asker);
  const ref = state.cards[card].decision.ref;
  const answer = (fields) => apply([{ op: 'decide', id: card, act: 'answer', asked: ref, ...fields }]);
  return { state, save, answer, ref };
}

test('a conflicting answer needs explicit consent and preserves the replaced decision', () => {
  const { state, answer, ref } = fixture();
  const version = state.version;
  assert.equal(answer({ choice: 'change' }).ok, false);
  assert.equal(answer({ choice: 'change', replaces: ['D1'] }).ok, false);
  assert.equal(answer({ choice: 'change', acceptReplacement: true, scope: [card] }).ok, false);
  assert.equal(answer({ choice: 'keep', acceptReplacement: true }).ok, false);
  assert.equal(state.version, version);
  assert.equal(state.cards[card].decision.ref, ref);
  assert.equal(state.decisions.D1.status, 'governing');
  const result = answer({ choice: 'change', acceptReplacement: true });
  assert.equal(result.ok, true, result.message);
  assert.equal(state.cards[card].decision, undefined);
  assert.equal(state.decisions.D1.replacedBy, 'D2');
  assert.deepEqual(state.decisions.D2.replaces, ['D1']);
  assert.equal(state.decisions.D1.text, 'Use a carousel.');
});

test('a written alternative leaves the current decision in force', () => {
  const { state, answer } = fixture();
  const result = answer({ text: 'Compare a third layout first.' });
  assert.equal(result.ok, true, result.message);
  assert.equal(state.decisions.D1.status, 'governing');
  assert.equal(state.decisions.D2.replaces?.length ?? 0, 0);
});

test('consent cannot replace a governing decision that changed after the question was asked', () => {
  const { state, save, answer, ref } = fixture();
  save({ op: 'decide', id: card, text: 'Use two columns.', replaces: ['D1'] });
  const version = state.version;
  assert.equal(answer({ choice: 'change', acceptReplacement: true }).ok, false);
  assert.equal(state.version, version);
  assert.equal(state.cards[card].decision.ref, ref);
  assert.equal(state.decisions.D2.status, 'governing');
});
