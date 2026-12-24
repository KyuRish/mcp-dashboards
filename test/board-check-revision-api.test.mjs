import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { applyOps, createBoard, saveBoard } from '../dist/board/board-store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const textOf = result => (result.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');

test('MCP preserves explicit check identities and requires proof for the expected current revision', async () => {
  const folder = fs.mkdtempSync(path.join(root, '.qa', 'check-api-'));
  const stateFile = path.join(folder, 'board.json');
  const state = createBoard({ boardId: 'check-api', title: 'Download checks' });
  const actor = { actor: 'planner', actorKind: 'ai' };
  const created = applyOps(state, [
    { op: 'upsert', card: { id: 'T-1', title: 'Download heading', sections: { problem: 'The download needs a heading.', solution: 'Add a readable heading.', alternatives: 'Leave the download unlabelled.', value: 'Readers recognise the download.' }, checks: ['The download includes a heading'] } },
    { op: 'claim', id: 'T-1' },
    { op: 'evidence', id: 'T-1', check: 'K1', text: 'heading browser check: pass' },
  ], actor);
  assert.equal(created.ok, true, created.message);
  await saveBoard(stateFile, state);
  const client = new Client({ name: 'check-api-test', version: '0.0.1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'dist', 'index.js'), '--stdio'], stderr: 'pipe', env: { ...process.env, MCP_DASHBOARDS_BOARD_PORT: '0', MCP_DASHBOARDS_DISABLE_PREVIEW: '1', TEMP: folder, TMP: folder, TMPDIR: folder } }));
  try {
    const call = (name, args) => client.callTool({ name, arguments: { stateFile, actor: 'planner', ...args } });
    const readBasis = async () => {
      const result = await call('get_board_state', { cards: ['T-1'] });
      assert.equal(!!result.isError, false, textOf(result));
      return textOf(result).match(/T-1~[0-9a-z]+\.[0-9a-z]+\.[0-9a-z]+/)[0];
    };
    const changed = await call('update_board', { basis: [await readBasis()], ops: [{ op: 'upsert', card: { id: 'T-1', checks: [{ id: 'K1', text: 'The download includes a readable heading' }] } }] });
    assert.equal(!!changed.isError, false, textOf(changed));
    const current = JSON.parse(fs.readFileSync(stateFile, 'utf8')).cards['T-1'];
    assert.equal(current.checks[0].id, 'K1', 'The public schema must not strip an explicit check id.');
    assert.equal(current.checks[0].revision, 2);
    assert.equal(current.checks[0].evidence, undefined);
    const basis = await readBasis();
    const stale = await call('update_board', { basis: [basis], ops: [{ op: 'evidence', id: 'T-1', check: 'K1', revision: 1, text: 'heading browser check: pass' }] });
    assert.equal(!!stale.isError, true, 'Proof for the old revision must be refused through the public tool.');
    const reproven = await call('update_board', { basis: [basis], ops: [{ op: 'evidence', id: 'T-1', check: 'K1', revision: 2, text: 'heading browser check: pass' }] });
    assert.equal(!!reproven.isError, false, textOf(reproven));
    const after = JSON.parse(fs.readFileSync(stateFile, 'utf8')).cards['T-1'];
    assert.equal(after.checks[0].evidence.revision, 2);
    assert.ok(after.checkArchive.some(k => k.id === 'K1' && k.revision === 1 && k.evidence.text === 'heading browser check: pass'));
    const displayed = textOf(await call('get_board_state', { cards: ['T-1'] }));
    assert.match(displayed, /K1.*revision 2/);
    assert.match(displayed, /K1@1/);
    const old = textOf(await call('get_board_state', { cards: ['T-1'], check: 'K1@1' }));
    assert.match(old, /Check history K1@1:/);
    assert.match(old, /"revision":1/);
    assert.ok(old.includes('The download includes a heading'));
    assert.ok(old.includes('heading browser check: pass'));
  } finally {
    await client.close();
  }
});
