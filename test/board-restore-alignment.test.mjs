import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, createBoard, basisOf } from '../dist/board/board-store.js';

const human = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-browser-0123456789' };

test('restoring previously finished work cannot bypass unresolved alignment', () => {
  const state = createBoard({ boardId: 'restore-alignment', title: 'Restore alignment' });
  const write = ops => {
    const result = applyOps(state, ops, { ...human, ...(state.cards['T-1'] ? { basis: [basisOf(state.cards['T-1'])] } : {}) });
    assert.equal(result.ok, true, result.message);
  };
  write([{ op: 'upsert', card: { id: 'T-1', title: 'Download summary' } }]);
  write([{ op: 'move', id: 'T-1', column: 'done' }]);
  write([{ op: 'drop', id: 'T-1', reason: 'Not currently needed.' }]);
  write([{ op: 'decide', id: 'T-1', text: 'The summary must include the date.' }]);
  const result = applyOps(state, [{ op: 'restore', id: 'T-1' }], { ...human, basis: [basisOf(state.cards['T-1'])] });
  assert.equal(result.ok, false, 'Restoring directly to Done is still a completion route.');
  assert.match(result.message, /aligned|alignment/);
  assert.notEqual(state.cards['T-1'].column, 'done');
  write([{ op: 'reconcile', id: 'T-1', decision: 'D1', parts: [{ part: '*', unchanged: 'The saved summary already includes the date.' }] }]);
  write([{ op: 'restore', id: 'T-1' }]);
  assert.equal(state.cards['T-1'].column, 'done');
});
