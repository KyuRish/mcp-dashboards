import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, createBoard, basisOf } from '../dist/board/board-store.js';

const human = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-browser-0123456789' };
const builder = { actor: 'builder', actorKind: 'ai', session: 'builder-chat' };
const sections = { problem: 'p', solution: 's', alternatives: 'a', value: 'v' };

test('an informational replacement retains an unresolved alignment until explicitly disposed', () => {
  const state = createBoard({ boardId: 'info-replacement', title: 'Informational replacement' });
  const write = (ops, who = builder) => {
    const result = applyOps(state, ops, { ...who, ...(state.cards['T-1'] ? { basis: [basisOf(state.cards['T-1'])] } : {}) });
    assert.equal(result.ok, true, result.message);
  };
  write([{ op: 'upsert', card: { id: 'T-1', title: 'Download summary', sections, checks: [{ text: 'The heading is present', evidence: 'Heading assertion passed.' }] } }], human);
  write([{ op: 'claim', id: 'T-1' }]);
  write([{ op: 'decide', id: 'T-1', text: 'Use the narrow heading layout.' }]);
  write([{ op: 'decide', id: 'T-1', text: 'The heading guidance is informational.', replaces: ['D1'], info: true }]);
  const recap = { op: 'recap', id: 'T-1', result: 'solved', lookedFor: 'What was requested.', found: 'The requested behavior works.', next: 'Nothing is left to do.' };
  const handin = { op: 'move', id: 'T-1', column: 'review' };
  const refused = applyOps(state, [recap, handin], { ...builder, basis: [basisOf(state.cards['T-1'])] });
  assert.equal(refused.ok, false, 'Marking a replacement informational cannot silently acknowledge unfinished alignment.');
  assert.match(refused.message, /aligned|alignment/);
  write([{ op: 'reconcile', id: 'T-1', decision: 'D2', parts: [{ part: '*', unchanged: 'The existing heading already uses the narrow layout.' }] }]);
  write([recap, handin]);
  assert.equal(state.cards['T-1'].column, 'review');
});
