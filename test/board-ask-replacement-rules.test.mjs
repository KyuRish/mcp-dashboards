import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, createBoard } from '../dist/board/board-store.js';
import { replacementSummary } from '../dist/board/board-model.js';

const owner = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-browser-0123456789' };
const asker = { actor: 'planner', actorKind: 'ai' };
const options = [{ id: 'keep', label: 'Keep it' }, { id: 'change', label: 'Change it' }];

function board() {
  const state = createBoard({ boardId: 'repl-rules', title: 'Replacement rules' });
  const run = (ops, who = owner) => applyOps(state, ops, who);
  const must = (ops, who) => { const r = run(ops, who); assert.equal(r.ok, true, r.message); return r; };
  must([{ op: 'upsert', card: { id: 'T-1', title: 'One' } }, { op: 'upsert', card: { id: 'T-2', title: 'Two' } }]);
  must([{ op: 'decide', id: 'T-1', text: 'Use a carousel on both pages.', scope: ['T-1', 'T-2:solution'] }]);
  return { state, run, must };
}
const ask = (extra) => ({ op: 'upsert', card: { id: 'T-1', decision: { ask: 'Which?', options, ...extra } } });
const proposal = { replaces: ['D1'], choice: 'change', detail: 'Stack the cards instead.' };

test('a proposal is validated when it is asked and a refused one changes nothing', () => {
  const { state, run } = board();
  const before = JSON.stringify(state.cards['T-1']);
  const bad = (replacement, re) => {
    const r = run([ask({ replacement })], asker);
    assert.equal(r.ok, false);
    assert.match(r.message, re);
    assert.equal(JSON.stringify(state.cards['T-1']), before);
  };
  bad({ ...proposal, replaces: ['D9'] }, /not a decision you can see/);
  bad({ ...proposal, replaces: [] }, /1 to 5/);
  bad({ ...proposal, replaces: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6'] }, /1 to 5/);
  bad({ ...proposal, choice: undefined }, /belongs to one choice/);
  bad({ ...proposal, choice: 'nope' }, /belongs to one choice/);
  bad({ ...proposal, detail: '' }, /needs a label|limit/);
  bad({ ...proposal, detail: 'x'.repeat(301) }, /limit is 300/);
  bad({ ...proposal, scope: ['T-1'] }, /takes replaces, choice and detail/);
  bad('D1', /is an object/);
  const free = run([{ op: 'upsert', card: { id: 'T-1', decision: { ask: 'Free?', replacement: { ...proposal } } } }], asker);
  assert.equal(free.ok, false);
  assert.match(free.message, /no choices/);
});

test('a proposal may only name governing decisions that cover its own ticket, and hidden ones are refused to an agent', () => {
  const { state, must, run } = board();
  must([{ op: 'upsert', card: { id: 'T-3', title: 'Three' } }]);
  must([{ op: 'decide', id: 'T-3', text: 'Unrelated.' }]);
  const unrelated = run([ask({ replacement: { ...proposal, replaces: ['D2'] } })], asker);
  assert.match(unrelated.message ?? '', /does not cover T-1/);
  state.cards['T-2'].hiddenFromAi = true;
  const hidden = run([ask({ replacement: proposal })], asker);
  assert.equal(hidden.ok, false);
  assert.match(hidden.message, /not a decision you can see/);
});

test('an accepted replacement inherits the whole scope and keeps the old record', () => {
  const { state, must, run } = board();
  must([ask({ replacement: proposal })], asker);
  const ref = state.cards['T-1'].decision.ref;
  assert.match(replacementSummary(state.cards['T-1'].decision), /D1 would be replaced if the person chooses "change"/);
  must([{ op: 'decide', id: 'T-1', act: 'answer', asked: ref, choice: 'change', acceptReplacement: true }]);
  assert.deepEqual(state.decisions.D2.scope.sort(), ['T-1', 'T-2:solution']);
  assert.equal(state.decisions.D1.status, 'superseded');
  assert.equal(state.decisions.D1.replacedBy, 'D2');
  assert.equal(state.decisions.D1.text, 'Use a carousel on both pages.');
  assert.ok(state.cards['T-2'].align.some((a) => a.d === 'D2'), 'the other ticket is asked to align');
  assert.equal(run([{ op: 'decide', id: 'T-1', act: 'answer', asked: ref, choice: 'change', acceptReplacement: true }]).ok, false);
});

test('the other choice and a written alternative leave the decision in force and take no replaces', () => {
  const { state, must, run } = board();
  must([ask({ replacement: proposal })], asker);
  const ref = state.cards['T-1'].decision.ref;
  const sent = run([{ op: 'decide', id: 'T-1', act: 'answer', asked: ref, choice: 'keep', replaces: ['D1'] }]);
  assert.equal(sent.ok, false);
  assert.equal(state.decisions.D1.status, 'governing');
  must([{ op: 'decide', id: 'T-1', act: 'answer', asked: ref, choice: 'keep' }]);
  assert.equal(state.decisions.D1.status, 'governing');
  assert.equal(state.decisions.D2.replaces, undefined);
});

test('a free-text question with a proposal replaces only with consent, and a changed proposal gets a new ref', () => {
  const { state, must, run } = board();
  must([{ op: 'upsert', card: { id: 'T-1', decision: { ask: 'Stack them?', replacement: { replaces: ['D1'], detail: 'Stack the cards.' } } } }], asker);
  const first = state.cards['T-1'].decision.ref;
  assert.equal(run([{ op: 'decide', id: 'T-1', act: 'answer', asked: first, text: 'Yes' }]).ok, false);
  assert.equal(state.decisions.D1.status, 'governing');
  must([{ op: 'upsert', card: { id: 'T-1', decision: { ask: 'Stack them?', replacement: { replaces: ['D1'], detail: 'Stack the cards, two per row.' } } } }], asker);
  assert.notEqual(state.cards['T-1'].decision.ref, first);
  must([{ op: 'decide', id: 'T-1', act: 'answer', asked: state.cards['T-1'].decision.ref, text: 'Yes', acceptReplacement: true, info: true }]);
  assert.equal(state.decisions.D2.info, true);
  assert.equal(state.decisions.D1.replacedBy, 'D2');
});
