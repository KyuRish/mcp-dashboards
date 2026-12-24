import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, createBoard, basisOf } from '../dist/board/board-store.js';

const human = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-browser-0123456789' };
const builder = { actor: 'builder', actorKind: 'ai', session: 'builder-chat' };
const sections = { problem: 'p', solution: 's', alternatives: 'a', value: 'v' };
const recap = { op: 'recap', id: 'T-1', result: 'solved', lookedFor: 'What was requested.', found: 'The requested behavior works.', next: 'Nothing is left to do.' };
const apply = (state, ops, who) => {
  const result = applyOps(state, ops, who);
  assert.equal(result.ok, true, result.message);
  return result;
};

test('inline proof and hand-in in one upsert settle after the proof is recorded', () => {
  const state = createBoard({ boardId: 'inline-handin', title: 'Inline hand-in' });
  apply(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Download summary', sections, checks: ['The heading is present', 'The count is present'] } }], human);
  apply(state, [
    { op: 'claim', id: 'T-1' },
    { op: 'evidence', id: 'T-1', check: 'K1', text: 'Heading assertion: passed with the expected text.' },
    recap,
  ], builder);
  apply(state, [{ op: 'upsert', card: { id: 'T-1', column: 'review', checks: [
    { id: 'K1', text: 'The heading is present' },
    { id: 'K2', text: 'The count is present', evidence: 'Count assertion: passed with three visible rows.' },
  ] } }], { ...builder, basis: [basisOf(state.cards['T-1'])] });
  assert.equal(state.cards['T-1'].column, 'review');
  assert.match(state.cards['T-1'].checks[1].evidence.text, /three visible rows/);
});
