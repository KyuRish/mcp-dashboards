import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyOps, createBoard, saveBoard, loadBoard } from '../dist/board/board-store.js';

const human = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-browser-0123456789' };

test('loading retained legacy check-change text reserves retired numbers', async () => {
  const state = createBoard({ boardId: 'legacy-check-history', title: 'Legacy check history' });
  assert.equal(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Download summary', checks: ['The heading is present', 'The count is present'] } }], human).ok, true);
  const card = state.cards['T-1'];
  delete card.checkSeq;
  delete card.checkArchive;
  card.checks = card.checks.map(({ revision, ...check }) => check);
  card.changes = [{ at: card.updatedAt, by: human.actor, field: 'checks', from: 'K1 "heading", K2 "count", K7 "offline copy"', to: 'K1 "heading", K2 "count"', v: state.version }];
  card.lastBy = {};
  const qa = fileURLToPath(new URL('../.qa/', import.meta.url));
  await fs.mkdir(qa, { recursive: true });
  const dir = await fs.mkdtemp(path.join(qa, 'board-check-history-'));
  const file = path.join(dir, 'board.json');
  await saveBoard(file, state);
  const loaded = await loadBoard(file);
  const result = applyOps(loaded, [{ op: 'upsert', card: { id: 'T-1', checks: ['The heading is present', 'The count is present', 'The date is present'] } }], human);
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(loaded.cards['T-1'].checks.map(k => k.id), ['K1', 'K2', 'K8']);
  assert.equal(loaded.cards['T-1'].checkSeq, 8);
});
