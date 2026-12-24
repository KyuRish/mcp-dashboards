import assert from 'node:assert/strict';
import test from 'node:test';
import { createBoard, applyOps, expireClaims, needsYou, summarizeBoard } from '../dist/board/board-store.js';

const A = actor => ({ actor, actorKind: 'ai' });
const H = { actor: 'person', actorKind: 'human', deviceKey: 'person-key-0123456789abcdef' };
const sections = { problem: 'Coordinate shared work.', solution: 'Keep work assigned explicitly.', alternatives: 'Separate independent work into subtasks.', value: 'Avoid conflicting implementations.' };
const must = result => assert.equal(result.ok, true, JSON.stringify(result));
function fixture(policy = {}) {
  const state = createBoard({ boardId: 'collaboration-boundaries', title: 'Collaboration boundaries', policy });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner: 'owner-agent', sections } }], A('owner-agent')));
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', collaborators: ['helper-agent', 'other-agent'] } }], H));
  return state;
}

test('a collaborator cannot hand active or expired work to an unauthorised agent', () => {
  for (const aiAutoPick of [false, true]) {
    for (const expired of [false, true]) {
      const state = fixture({ aiAutoPick });
      must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')));
      if (expired) expireClaims(state, Date.now() + 30 * 3_600_000);
      const before = JSON.stringify(state);
      const result = applyOps(state, [{ op: 'handoff', id: 'T-1', to: 'stranger-agent' }], A('helper-agent'));
      assert.equal(result.ok, false);
      assert.match(result.message, /owner|collaborator|authoris/);
      assert.equal(JSON.stringify(state), before);
      assert.equal(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('stranger-agent')).ok, false);
    }
  }
});

test('a collaborator claims started unclaimed work before changing its implementation', () => {
  const state = fixture();
  must(applyOps(state, [{ op: 'move', id: 'T-1', column: 'in_progress' }], H));
  for (const op of [
    { op: 'section', id: 'T-1', key: 'solution', text: 'A different implementation.' },
    { op: 'upsert', card: { id: 'T-1', checks: ['The new condition holds.'] } }
  ]) {
    const before = JSON.stringify(state);
    assert.equal(applyOps(state, [op], A('helper-agent')).ok, false);
    assert.equal(JSON.stringify(state), before);
  }
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }, { op: 'section', id: 'T-1', key: 'solution', text: 'The assigned implementation.' }], A('helper-agent')));
});

test('an owner adding a collaborator preserves the human grant for existing collaborators', () => {
  const state = fixture({ aiAutoPick: false });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', collaborators: ['helper-agent', 'other-agent', 'new-agent'] } }], A('owner-agent')));
  const unauthorised = applyOps(state, [{ op: 'claim', id: 'T-1' }], A('new-agent'));
  assert.equal(unauthorised.ok, false);
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')));
  assert.equal(state.cards['T-1'].owner, 'owner-agent');
});

test('a previous automatic claim does not manufacture human authority for new collaborators', () => {
  const state = createBoard({ boardId: 'strict-collaboration', title: 'Strict collaboration' });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner: 'owner-agent', sections } }, { op: 'claim', id: 'T-1' }], A('owner-agent')));
  expireClaims(state, Date.now() + 30 * 3_600_000);
  must(applyOps(state, [{ op: 'set_policy', policy: { aiAutoPick: false } }], H));
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', collaborators: ['helper-agent'] } }], A('owner-agent')));
  assert.equal(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')).ok, false);
});

test('collaborator pickup recommendations explain the same gates that refuse the claim', () => {
  for (const gate of ['queue', 'blocker', 'question', 'approval', 'permission']) {
    const state = fixture({ aiAutoPick: gate !== 'permission' });
    if (gate === 'permission') {
      must(applyOps(state, [{ op: 'upsert', card: { id: 'T-2', title: 'Restricted work', owner: 'owner-agent', collaborators: ['restricted-agent'], sections } }], A('owner-agent')));
    } else {
      must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')));
      expireClaims(state, Date.now() + 30 * 3_600_000);
      if (gate === 'queue') must(applyOps(state, [{ op: 'pick', id: 'T-1', for: 'helper-agent' }], H));
      if (gate === 'question') must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', decision: 'Choose the next output.' } }], H));
      if (gate === 'approval') must(applyOps(state, [{ op: 'set_policy', policy: { aiNeedsApproval: true } }], H));
      if (gate === 'blocker') must(applyOps(state, [{ op: 'upsert', card: { id: 'T-2', title: 'Dependency', sections } }, { op: 'upsert', card: { id: 'T-1', blockedBy: ['T-2'] } }], H));
    }
    const actor = gate === 'permission' ? 'restricted-agent' : 'other-agent';
    const id = gate === 'permission' ? 'T-2' : 'T-1';
    const lines = needsYou(state, actor).filter(line => line.includes(id));
    assert.ok(lines.some(line => /not yet/.test(line)), `${gate}: ${lines.join('\n')}`);
    assert.ok(!lines.some(line => /WAITING FOR YOUR PICKUP|claim when ready/.test(line)), `${gate}: ${lines.join('\n')}`);
    assert.equal(applyOps(state, [{ op: 'claim', id }], A(actor)).ok, false);
    assert.match(summarizeBoard(state, undefined, true, actor), /not yet/);
  }
});
