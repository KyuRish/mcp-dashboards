import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, createBoard, statusOf, boardHealth } from '../dist/board/board-store.js';

const human = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-browser-0123456789' };
const ai = actor => ({ actor, actorKind: 'ai' });
const sections = { problem: 'p', solution: 's', alternatives: 'a', value: 'v' };
const recap = { op: 'recap', id: 'T-1', result: 'solved', lookedFor: 'The missing legend.', found: 'The legend is visible.', next: 'Ready for review.' };
function write(s, ops, who) {
  const result = applyOps(s, ops, who);
  assert.equal(result.ok, true, result.message);
}
function board() {
  const s = createBoard({ boardId: 'event-order', title: 'Event order' });
  write(s, [{ op: 'upsert', card: { id: 'T-1', title: 'Chart legend', sections, checks: [{ text: 'The legend is visible.', evidence: 'Browser check passed.' }] } }], human);
  return s;
}
function frozen(run) {
  const Original = globalThis.Date;
  const instant = Original.now();
  globalThis.Date = class extends Original {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
  };
  try { run(); } finally { globalThis.Date = Original; }
}
function returnWork(s) {
  write(s, [{ op: 'claim', id: 'T-1' }, recap, { op: 'move', id: 'T-1', column: 'review' }], ai('builder'));
  write(s, [{ op: 'review', id: 'T-1', verdict: 'changes', summary: 'The legend needs larger text.', note: 'Increase the text size.' }], ai('checker'));
}

test('a fresh recap permits hand-in after a return at the same clock instant', () => frozen(() => {
  const s = board();
  returnWork(s);
  const old = applyOps(s, [{ op: 'claim', id: 'T-1' }, { op: 'move', id: 'T-1', column: 'review' }], ai('builder'));
  assert.equal(old.ok, false);
  assert.match(old.message, /from before it was sent back/);
  write(s, [{ op: 'claim', id: 'T-1' }, { ...recap, found: 'The legend now has larger text.' }, { op: 'move', id: 'T-1', column: 'review' }], ai('builder'));
  assert.equal(s.cards['T-1'].column, 'review');
}));

test('progress after pickup is current despite a same-instant review', () => frozen(() => {
  const s = board();
  write(s, [{ op: 'claim', id: 'T-1' }, { op: 'progress', id: 'T-1', note: 'Drawing the legend.' }], ai('builder'));
  write(s, [recap, { op: 'move', id: 'T-1', column: 'review' }], ai('builder'));
  write(s, [{ op: 'review', id: 'T-1', verdict: 'changes', summary: 'The legend needs larger text.', note: 'Increase the text size.' }], ai('checker'));
  write(s, [{ op: 'claim', id: 'T-1' }], ai('builder'));
  assert.equal(statusOf(s, s.cards['T-1']).now, undefined);
  write(s, [{ op: 'progress', id: 'T-1', note: 'Increasing the legend text.' }], ai('builder'));
  assert.equal(statusOf(s, s.cards['T-1']).now?.note, 'Increasing the legend text.');
  const restored = JSON.parse(JSON.stringify(s));
  assert.equal(statusOf(restored, restored.cards['T-1']).now?.note, 'Increasing the legend text.');
}));

test('a later review outranks earlier progress in the same atomic batch', () => frozen(() => {
  const s = board();
  write(s, [{ op: 'upsert', card: { id: 'T-1', owner: 'owner', column: 'in_progress' } }, { op: 'progress', id: 'T-1', note: 'Checking the legend.' }, { op: 'review', id: 'T-1', verdict: 'pass' }], human);
  assert.equal(statusOf(s, s.cards['T-1']).now, undefined);
  write(s, [{ op: 'progress', id: 'T-1', note: 'Finishing the legend.' }], human);
  assert.equal(statusOf(s, s.cards['T-1']).now?.note, 'Finishing the legend.');
}));

test('an AI assignment without a claim is not active work', () => {
  const s = board();
  write(s, [{ op: 'comment', id: 'T-1', text: 'Available for this work.' }], ai('builder'));
  write(s, [{ op: 'upsert', card: { id: 'T-1', owner: 'builder', column: 'in_progress' } }], human);
  assert.equal(s.cards['T-1'].claim, undefined);
  assert.equal(statusOf(s, s.cards['T-1']).active, false);
  assert.equal(boardHealth(s).active, 0);
});

test('a person may start unassigned work directly without an AI claim', () => {
  const s = board();
  write(s, [{ op: 'move', id: 'T-1', column: 'in_progress' }], human);
  assert.equal(s.cards['T-1'].owner, undefined);
  assert.equal(s.cards['T-1'].claim, undefined);
  assert.equal(statusOf(s, s.cards['T-1']).active, true);
  assert.equal(boardHealth(s).active, 1);
});

test('waiting for a human answer does not count as active work', () => {
  const s = board();
  write(s, [{ op: 'claim', id: 'T-1' }], ai('builder'));
  write(s, [{ op: 'upsert', card: { id: 'T-1', decision: 'Which legend labels should be used?' } }], ai('builder'));
  assert.equal(statusOf(s, s.cards['T-1']).active, false);
});
