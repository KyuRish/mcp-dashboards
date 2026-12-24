import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, createBoard, basisOf, alignmentOf, autoCompleteBlocker } from '../dist/board/board-store.js';

const human = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-browser-0123456789' };
const builder = { actor: 'builder', actorKind: 'ai', session: 'builder-chat' };
const sections = { problem: 'p', solution: 's', alternatives: 'a', value: 'v' };
function apply(state, ops, who) {
  const result = applyOps(state, ops, who);
  assert.equal(result.ok, true, result.message);
}

test('replacing proof after a pass requires a new review even without decision records', () => {
  const state = createBoard({ boardId: 'reviewed-proof', title: 'Reviewed proof' });
  apply(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Download summary', sections, checks: [{ text: 'The heading is present', evidence: 'Heading assertion passed.' }] } }], human);
  apply(state, [{ op: 'claim', id: 'T-1' },
    { op: 'recap', id: 'T-1', result: 'solved', lookedFor: 'What was requested.', found: 'The requested behavior works.', next: 'Nothing is left to do.' },
    { op: 'move', id: 'T-1', column: 'review' }], builder);
  apply(state, [{ op: 'review', id: 'T-1', verdict: 'pass', confidence: 'high', effort: 'read', summary: 'The heading matches the requested result.', note: 'Read the heading observation.' }], { actor: 'checker', actorKind: 'ai', session: 'checker-chat' });
  assert.equal(alignmentOf(state, state.cards['T-1']).staleReview, false);
  apply(state, [{ op: 'evidence', id: 'T-1', check: 'K1', text: 'Read the heading on the newly generated summary.' }], { ...human, basis: [basisOf(state.cards['T-1'])] });
  assert.equal(alignmentOf(state, state.cards['T-1']).staleReview, true);
  const result = applyOps(state, [{ op: 'move', id: 'T-1', column: 'done' }], { ...human, basis: [basisOf(state.cards['T-1'])] });
  assert.equal(result.ok, false);
  assert.match(result.message, /review/);
});

for (const change of ['add', 'retire']) {
  test(`a check ${change === 'add' ? 'addition' : 'retirement'} stales the earlier recap and pass without decisions`, () => {
    const state = createBoard({ boardId: `reviewed-check-${change}`, title: 'Reviewed requirements' });
    apply(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Download summary', sections, kind: 'task', estimate: 1, checks: [
      { text: 'The heading is present', evidence: 'Heading assertion passed.' },
      { text: 'The count is present', evidence: 'Count assertion passed.' },
    ] } }, { op: 'set_policy', policy: { autoComplete: true, trustedReviewers: ['checker'], autoCompleteSampleEvery: 0 } }], human);
    apply(state, [{ op: 'claim', id: 'T-1' },
      { op: 'recap', id: 'T-1', result: 'solved', lookedFor: 'What was requested.', found: 'The requested behavior works.', next: 'Nothing is left to do.' },
      { op: 'move', id: 'T-1', column: 'review' }], builder);
    apply(state, [{ op: 'review', id: 'T-1', verdict: 'pass', confidence: 'high', effort: 'glance', summary: 'The summary matches the requested result.', note: 'Read both observations.' }], { actor: 'checker', actorKind: 'ai', session: 'checker-chat' });
    assert.equal(autoCompleteBlocker(state, state.cards['T-1']), null);
    const checks = change === 'add' ? [
      { id: 'K1', text: 'The heading is present' },
      { id: 'K2', text: 'The count is present' },
      { text: 'The date is present', evidence: 'Date assertion passed.' },
    ] : [{ id: 'K1', text: 'The heading is present' }];
    apply(state, [{ op: 'upsert', card: { id: 'T-1', checks } }], human);
    const alignment = alignmentOf(state, state.cards['T-1']);
    assert.equal(alignment.staleRecap, true);
    assert.equal(alignment.staleReview, true);
    assert.ok(autoCompleteBlocker(state, state.cards['T-1']));
    assert.equal(state.cards['T-1'].autoAt, undefined);
  });

  test(`a builder read before a check is ${change === 'add' ? 'added' : 'retired'} cannot recap or hand in the changed requirements`, () => {
    const state = createBoard({ boardId: `check-${change}`, title: 'Check requirements', policy: { requireDescription: false } });
    apply(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Download summary', sections, checks: ['The heading is present', 'The count is present'] } }], human);
    apply(state, [{ op: 'claim', id: 'T-1' }], builder);
    const basis = basisOf(state.cards['T-1']);
    const checks = change === 'add' ? ['The heading is present', 'The count is present', 'The download opens offline'] : ['The heading is present'];
    apply(state, [{ op: 'upsert', card: { id: 'T-1', checks } }], human);
    const before = structuredClone(state);
    const result = applyOps(state, [
      { op: 'recap', id: 'T-1', result: 'solved', lookedFor: 'What was requested.', found: 'The requested behavior works.', next: 'Nothing is left to do.' },
      { op: 'move', id: 'T-1', column: 'review' },
    ], { ...builder, basis: [basis] });
    assert.equal(result.ok, false, 'An older requirement read must be refused even without description rules or decisions.');
    assert.equal(result.error, 'stale_version');
    assert.deepEqual(state.cards['T-1'], before.cards['T-1'], 'The refused batch changes no ticket content.');
  });
}
