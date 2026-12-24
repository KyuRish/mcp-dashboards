import assert from 'node:assert/strict';
import test from 'node:test';
import { createBoard, applyOps, expireClaims, summarizeBoard, unseenFor, recordSeen, saveBoard, loadBoard } from '../dist/board/board-store.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const A = actor => ({ actor, actorKind: 'ai' });
const H = actor => ({ actor, actorKind: 'human', deviceKey: `key-${actor}-0123456789abcdef` });
const sections = { problem: 'Share authorised work.', solution: 'Keep responsibility separate from pickup.', alternatives: 'Use subtasks for parallel work.', value: 'Avoid conflicting implementations.' };
const must = result => assert.equal(result.ok, true, JSON.stringify(result));
const base = fileURLToPath(new URL('../.qa/collaboration-tests/', import.meta.url));
await fs.mkdir(base, { recursive: true });

test('an owner can authorise a collaborator without starting work or transferring responsibility', () => {
  const state = createBoard({ boardId: 'collaboration', title: 'Collaboration' });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner: 'owner-agent', sections } }], A('owner-agent')));
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', collaborators: ['helper-agent'] } }], A('owner-agent')));
  assert.deepEqual(state.cards['T-1'].collaborators, ['helper-agent']);
  assert.equal(state.cards['T-1'].owner, 'owner-agent');
  assert.equal(state.cards['T-1'].claim, undefined);
  assert.deepEqual(state.cards['T-1'].workers, []);
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')));
  assert.equal(state.cards['T-1'].owner, 'owner-agent');
  assert.equal(state.cards['T-1'].claim.by, 'helper-agent');
  assert.deepEqual(state.cards['T-1'].workers, ['helper-agent']);
});

test('human collaborator permission works with automatic pickup disabled without giving an unassigned owner that authority', () => {
  const state = createBoard({ boardId: 'assigned-collaboration', title: 'Assigned collaboration' });
  must(applyOps(state, [{ op: 'set_policy', policy: { aiAutoPick: false } }], H('person')));
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Assigned work', owner: 'owner-agent', sections } }], A('owner-agent')));
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', collaborators: ['helper-agent'] } }], A('owner-agent')));
  const refused = applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent'));
  assert.equal(refused.ok, false);
  assert.match(refused.message, /human queued or assigned/);
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', collaborators: ['helper-agent'] } }], H('person')));
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')));
  assert.equal(state.cards['T-1'].owner, 'owner-agent');
});

test('collaborator pickup protects the active worker while the owner can manage permission only', () => {
  const state = createBoard({ boardId: 'active-collaboration', title: 'Active collaboration' });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner: 'owner-agent', collaborators: ['helper-agent', 'other-agent'], sections } }], A('owner-agent')));
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')));
  for (const actor of ['owner-agent', 'other-agent', 'stranger-agent']) {
    const before = JSON.stringify(state);
    const refused = applyOps(state, [{ op: 'claim', id: 'T-1' }], A(actor));
    assert.equal(refused.ok, false);
    assert.equal(JSON.stringify(state), before);
    assert.equal(applyOps(state, [{ op: 'section', id: 'T-1', key: 'solution', text: 'Conflicting implementation.' }], A(actor)).ok, false);
  }
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', collaborators: ['helper-agent'] } }], A('owner-agent')));
  assert.equal(state.cards['T-1'].claim.by, 'helper-agent');
  assert.equal(state.cards['T-1'].owner, 'owner-agent');
  must(applyOps(state, [{ op: 'progress', id: 'T-1', note: 'Checking the agreed behaviour.' }], A('helper-agent')));
});

test('a collaborator hands active work back through the board without taking ownership or starting the recipient', () => {
  const state = createBoard({ boardId: 'handoff-collaboration', title: 'Handoff collaboration' });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner: 'owner-agent', collaborators: ['helper-agent'], sections } }], A('owner-agent')));
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')));
  assert.equal(applyOps(state, [{ op: 'handoff', id: 'T-1', to: 'third-agent' }], A('owner-agent')).ok, false);
  must(applyOps(state, [{ op: 'handoff', id: 'T-1', to: 'owner-agent', note: 'The next step is documented here.' }], A('helper-agent')));
  assert.equal(state.cards['T-1'].owner, 'owner-agent');
  assert.equal(state.cards['T-1'].claim, undefined);
  assert.deepEqual(state.cards['T-1'].workers, []);
  assert.equal(state.cards['T-1'].waiting.to, 'owner-agent');
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('owner-agent')));
  assert.equal(state.cards['T-1'].claim.by, 'owner-agent');
});

test('collaborators discover unclaimed and expired work without appearing active', () => {
  const state = createBoard({ boardId: 'discover-collaboration', title: 'Discover collaboration' });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner: 'owner-agent', collaborators: ['helper-agent', 'other-agent'], sections } }], A('owner-agent')));
  assert.match(summarizeBoard(state, undefined, true, 'helper-agent'), /COLLABORATION FOR YOU[^\n]*T-1/);
  assert.ok(unseenFor(state, 'helper-agent').some(key => key.startsWith('collaborator:T-1:')));
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }, { op: 'progress', id: 'T-1', note: 'The agreed work is partly complete.' }], A('helper-agent')));
  expireClaims(state, Date.now() + 30 * 3_600_000);
  for (const op of [
    { op: 'progress', id: 'T-1', note: 'Resuming work.' },
    { op: 'move', id: 'T-1', column: 'in_progress' },
    { op: 'upsert', card: { id: 'T-1', column: 'in_progress' } }
  ]) {
    const before = JSON.stringify(state);
    assert.equal(applyOps(state, [op], A('other-agent')).ok, false);
    assert.equal(JSON.stringify(state), before);
  }
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('other-agent')));
  assert.equal(state.cards['T-1'].owner, 'owner-agent');
  assert.equal(state.cards['T-1'].progress.by, 'helper-agent');
  must(applyOps(state, [{ op: 'progress', id: 'T-1', note: 'Continuing from the documented work.' }], A('other-agent')));
});

test('only the owner or a human can grant collaboration and mixed edits cannot bypass an active claim', () => {
  const state = createBoard({ boardId: 'permission-collaboration', title: 'Permission collaboration' });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner: 'owner-agent', collaborators: ['helper-agent'], sections } }], A('owner-agent')));
  for (const actor of ['helper-agent', 'stranger-agent']) {
    const before = JSON.stringify(state);
    assert.equal(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', collaborators: [actor, 'third-agent'] } }], A(actor)).ok, false);
    assert.equal(JSON.stringify(state), before);
  }
  assert.equal(applyOps(state, [{ op: 'upsert', card: { id: 'T-2', title: 'Another ticket', owner: 'owner-agent', collaborators: ['stranger-agent'], sections } }], A('stranger-agent')).ok, false);
  assert.equal(state.cards['T-2'], undefined);
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')));
  const before = JSON.stringify(state);
  assert.equal(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', collaborators: [], sections: { solution: 'Different work.' } } }], A('owner-agent')).ok, false);
  assert.equal(JSON.stringify(state), before);
});

test('collaboration respects approval, blockers, questions and exclusive queue assignment across start paths', () => {
  for (const reason of ['approval', 'blocker', 'question', 'queue']) {
    for (const start of ['claim', 'move', 'upsert', 'progress']) {
      const state = createBoard({ boardId: 'gated-collaboration', title: 'Gated collaboration', policy: { aiNeedsApproval: reason === 'approval' } });
      must(applyOps(state, [{ op: 'upsert', card: { id: 'T-0', title: 'Dependency', sections } }, { op: 'upsert', card: {
        id: 'T-1', title: 'Shared work', owner: 'owner-agent', collaborators: ['helper-agent'], sections,
        ...(reason === 'blocker' ? { blockedBy: ['T-0'] } : {}),
        ...(reason === 'question' ? { decision: 'Choose the intended output.' } : {}),
        ...(start === 'progress' ? { column: 'in_progress' } : {})
      } }], H('person')));
      if (reason === 'queue') must(applyOps(state, [{ op: 'pick', id: 'T-1', for: 'other-agent' }], H('person')));
      const op = start === 'claim' ? { op: 'claim', id: 'T-1' } : start === 'move' ? { op: 'move', id: 'T-1', column: 'in_progress' }
        : start === 'upsert' ? { op: 'upsert', card: { id: 'T-1', column: 'in_progress' } } : { op: 'progress', id: 'T-1', note: 'Starting the work.' };
      const before = JSON.stringify(state);
      const result = applyOps(state, [op], A('helper-agent'));
      assert.equal(result.ok, false, `${reason}/${start}: ${JSON.stringify(result)}`);
      assert.equal(JSON.stringify(state), before);
    }
  }
});

test('human assignment to the responsible owner can be delegated without replacing that owner', () => {
  for (const humanOwner of [false, true]) {
    const state = createBoard({ boardId: 'human-collaboration', title: 'Human collaboration', policy: { aiAutoPick: false } });
    const owner = humanOwner ? 'person' : 'owner-agent';
    must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner, sections } }], H('person')));
    must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', collaborators: ['helper-agent'] } }], humanOwner ? H('person') : A(owner)));
    must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')));
    assert.equal(state.cards['T-1'].owner, owner);
    assert.equal(state.cards['T-1'].claim.by, 'helper-agent');
  }
});

test('collaboration permission survives save, hand-in and return without making contributors independent reviewers', async () => {
  const state = createBoard({ boardId: 'retained-collaboration', title: 'Retained collaboration' });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner: 'owner-agent', collaborators: ['helper-agent', 'other-agent'], sections,
    checks: [{ text: 'The agreed work is observable.', evidence: 'Fixture check completed.' }] } }], A('owner-agent')));
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }, { op: 'recap', id: 'T-1', result: 'solved', lookedFor: 'The agreed outcome.', found: 'The agreed outcome is present.', next: 'An independent review is needed.' }, { op: 'move', id: 'T-1', column: 'done' }], A('helper-agent')));
  assert.equal(state.cards['T-1'].claim, undefined);
  assert.deepEqual(state.cards['T-1'].workers, []);
  assert.equal(applyOps(state, [{ op: 'review', id: 'T-1', verdict: 'pass', summary: 'The result meets the request.' }], A('helper-agent')).ok, false);
  const dir = await fs.mkdtemp(path.join(base, 'collaboration-persistence-'));
  const file = path.join(dir, 'board.json');
  await saveBoard(file, state);
  const loaded = await loadBoard(file);
  assert.deepEqual(loaded.cards['T-1'].collaborators, ['helper-agent', 'other-agent']);
  assert.equal(loaded.cards['T-1'].owner, 'owner-agent');
  must(applyOps(loaded, [{ op: 'review', id: 'T-1', verdict: 'changes', summary: 'The remaining condition needs checking.', note: 'Please verify the remaining condition.' }], A('reviewer-agent')));
  assert.equal(loaded.cards['T-1'].claim, undefined);
  assert.equal(applyOps(loaded, [{ op: 'progress', id: 'T-1', note: 'Starting repairs.' }], A('other-agent')).ok, false);
  must(applyOps(loaded, [{ op: 'claim', id: 'T-1' }], A('other-agent')));
  assert.equal(loaded.cards['T-1'].owner, 'owner-agent');
  assert.equal(loaded.cards['T-1'].claim.by, 'other-agent');
});

test('removing collaboration permission preserves active work but prevents another pickup', () => {
  const state = createBoard({ boardId: 'revoked-collaboration', title: 'Revoked collaboration' });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner: 'owner-agent', collaborators: ['helper-agent'], sections } }], A('owner-agent')));
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')));
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', collaborators: [] } }], A('owner-agent')));
  assert.equal(state.cards['T-1'].claim.by, 'helper-agent');
  must(applyOps(state, [{ op: 'progress', id: 'T-1', note: 'Finishing the current agreed work.' }], A('helper-agent')));
  expireClaims(state, Date.now() + 30 * 3_600_000);
  assert.equal(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')).ok, false);
  assert.equal(state.cards['T-1'].owner, 'owner-agent');
});

test('collaborator notices are durable, do not repeat on unrelated comments, and respect hidden work', () => {
  const state = createBoard({ boardId: 'notice-collaboration', title: 'Notice collaboration' });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner: 'owner-agent', collaborators: ['helper-agent'], sections } }], A('owner-agent')));
  const keys = unseenFor(state, 'helper-agent').filter(key => key.startsWith('collaborator:'));
  assert.equal(keys.length, 1);
  recordSeen(state, 'helper-agent', keys);
  must(applyOps(state, [{ op: 'comment', id: 'T-1', text: 'The current approach is still agreed.' }], A('owner-agent')));
  assert.equal(unseenFor(state, 'helper-agent').filter(key => key.startsWith('collaborator:')).length, 0);
  must(applyOps(state, [{ op: 'hide_from_ai', id: 'T-1', hidden: true }], H('person')));
  assert.doesNotMatch(summarizeBoard(state, undefined, true, 'helper-agent'), /T-1|Shared work/);
  assert.equal(unseenFor(state, 'helper-agent').filter(key => key.startsWith('collaborator:')).length, 0);
});

test('loading an older workers list does not invent collaborator permission', async () => {
  const state = createBoard({ boardId: 'legacy-collaboration', title: 'Legacy collaboration' });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner: 'owner-agent', workers: ['legacy-agent'], sections } }], A('owner-agent')));
  const dir = await fs.mkdtemp(path.join(base, 'collaboration-legacy-'));
  const file = path.join(dir, 'board.json');
  await saveBoard(file, state);
  const loaded = await loadBoard(file);
  assert.equal(loaded.cards['T-1'].collaborators, undefined);
  assert.deepEqual(loaded.cards['T-1'].workers, []);
  assert.equal(applyOps(loaded, [{ op: 'claim', id: 'T-1' }], A('legacy-agent')).ok, false);
});

test('a live claim is exclusive even when an older workers list names other collaborators', () => {
  const state = createBoard({ boardId: 'exclusive-collaboration', title: 'Exclusive collaboration' });
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Shared work', owner: 'owner-agent', collaborators: ['helper-agent'], sections } }], A('owner-agent')));
  must(applyOps(state, [{ op: 'claim', id: 'T-1' }], A('helper-agent')));
  must(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', workers: ['helper-agent', 'owner-agent'] } }], H('person')));
  const before = JSON.stringify(state);
  assert.equal(applyOps(state, [{ op: 'section', id: 'T-1', key: 'solution', text: 'A conflicting implementation.' }], A('owner-agent')).ok, false);
  assert.equal(JSON.stringify(state), before);
});
