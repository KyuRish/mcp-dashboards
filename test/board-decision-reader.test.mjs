import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, createBoard } from '../dist/board/board-store.js';
import { viewFor, boardDelta, summarizeBoard, needsYou, unseenFor, recordSeen, statusOf } from '../dist/board/board-reader.js';

const human = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-browser-0123456789' };
const sections = { problem: 'p', solution: 's', alternatives: 'a', value: 'v' };
function fixture() {
  const state = createBoard({ boardId: 'decision-reader', title: 'Decision reader' });
  const result = applyOps(state, [
    { op: 'upsert', card: { id: 'T-1', title: 'Legend labels', sections, checks: ['The labels are readable.'] } },
    { op: 'upsert', card: { id: 'T-2', title: 'Restricted layout', hiddenFromAi: true, sections, checks: ['The layout fits.'] } },
  ], human);
  assert.equal(result.ok, true, result.message);
  const at = new Date().toISOString();
  state.decisions = {
    D1: { id: 'D1', text: 'Restricted choice content', scope: ['T-1:solution', 'T-2:solution'], source: 'human', by: 'owner', kind: 'human', at, v: state.version, status: 'governing', log: [] },
    D2: { id: 'D2', text: 'Replacement contains restricted context', scope: ['T-1:solution'], replaces: ['D1'], dropped: [{ part: 'T-2:solution', why: 'Restricted scope disposition' }], source: 'reported', maker: 'choice-maker', by: 'planner', kind: 'ai', at, v: state.version, status: 'pending', log: [] },
  };
  state.cards['T-1'].decisions = ['D1', 'D2'];
  state.cards['T-2'].decisions = ['D1'];
  state.cards['T-1'].align = [{ d: 'D1', part: 'solution', order: 1 }];
  return state;
}

test('AI full and delta reads hide mixed decision content while retaining a generic blocker', () => {
  const state = fixture();
  const view = viewFor(state, true);
  const delta = boardDelta(state, 0, true);
  for (const projected of [view, delta]) {
    const text = JSON.stringify(projected);
    assert.ok(!text.includes('Restricted choice content'), 'Mixed-scope choice text is private.');
    assert.ok(!text.includes('Replacement contains restricted context'), 'A replacement cannot expose private predecessor context.');
    assert.ok(!text.includes('Restricted scope disposition'), 'Dropped hidden scope is private.');
    assert.ok(!text.includes('T-2'), 'The hidden ticket id is private.');
    assert.equal(projected.decisions.D1.hidden, true);
    assert.equal(projected.decisions.D2.status, 'pending');
  }
  assert.equal(statusOf(view, view.cards['T-1']).phase, 'alignment');
  assert.match(summarizeBoard(state, undefined, true, 'planner'), /decision|alignment/i);
  assert.equal(state.decisions.D1.text, 'Restricted choice content', 'Projection never edits the canonical ledger.');
});

for (const initiallyHidden of [true, false]) {
  test(`answer comments follow decision visibility when scoped work ${initiallyHidden ? 'is hidden' : 'becomes hidden'}`, () => {
    const state = createBoard({ boardId: 'scoped-answer', title: 'Scoped answer' });
    const write = (ops, who = human) => {
      const result = applyOps(state, ops, who);
      assert.equal(result.ok, true, result.message);
    };
    write([
      { op: 'upsert', card: { id: 'T-1', title: 'Legend labels', sections } },
      { op: 'upsert', card: { id: 'T-2', title: 'Restricted layout', sections, hiddenFromAi: initiallyHidden } },
    ]);
    write([{ op: 'upsert', card: { id: 'T-1', decision: 'Which layout should be used?' } }], { actor: 'builder', actorKind: 'ai' });
    const answer = 'Use the narrow layout from the restricted guide.';
    write([{ op: 'decide', id: 'T-1', act: 'answer', text: answer, scope: ['T-1', 'T-2'], info: true }]);
    if (!initiallyHidden) {
      assert.ok(JSON.stringify(viewFor(state, true)).includes(answer));
      write([{ op: 'hide_from_ai', id: 'T-2', hidden: true }]);
    }
    for (const projected of [viewFor(state, true), boardDelta(state, 0, true)]) {
      assert.equal(projected.decisions.D1.hidden, true);
      assert.ok(!JSON.stringify(projected).includes(answer), 'No copied answer text may bypass the decision projection.');
    }
    const digest = summarizeBoard(state, undefined, true, 'builder');
    assert.ok(!digest.includes(answer), 'Answer notices must use the same privacy rule.');
    assert.ok(state.cards['T-1'].comments.some(c => c.text.includes(answer)), 'The canonical answer remains available to people.');
    write([{ op: 'hide_from_ai', id: 'T-2', hidden: false }]);
    assert.ok(JSON.stringify(viewFor(state, true)).includes(answer), 'Making all scoped work visible restores the original answer.');
  });
}

test('decision notices reach the relevant actor and are marked seen without human attribution', () => {
  const state = fixture();
  state.cards['T-1'].owner = 'builder';
  state.actors.builder = { id: 'builder', kind: 'ai', lastSeen: new Date().toISOString() };
  const delivered = [], shown = [];
  assert.match(needsYou(state, 'builder').join('\n'), /decision|alignment/i);
  summarizeBoard(state, undefined, true, 'builder', { delivered, shown });
  const keys = unseenFor(state, 'builder').filter(k => k.startsWith('decision:'));
  assert.ok(keys.length > 0, 'A changed decision wakes the actor even without a human comment.');
  assert.ok(shown.some(k => k.startsWith('decision:')));
  recordSeen(state, 'builder', shown);
  assert.equal(unseenFor(state, 'builder').filter(k => k.startsWith('decision:')).length, 0);
});
