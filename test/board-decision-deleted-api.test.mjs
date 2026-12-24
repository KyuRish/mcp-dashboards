import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { applyOps, createBoard, saveBoard } from '../dist/board/board-store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const human = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-browser-0123456789' };
const textOf = result => (result.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');

test('deleted ticket decisions retain targeted chronological history without recreating the ticket', async () => {
  const folder = fs.mkdtempSync(path.join(root, '.qa', 'decision-history-api-'));
  const stateFile = path.join(folder, 'board.json');
  const state = createBoard({ boardId: 'decision-history-api', title: 'Decision history' });
  for (const ops of [
    [{ op: 'upsert', card: { id: 'T:1', title: 'Legend labels' } }],
    [{ op: 'decide', id: 'T:1', text: 'Use complete labels.', scope: ['T:1:solution'] }],
    [{ op: 'decide', id: 'T:1', text: 'Use complete names for the legend.', replaces: ['D1'] }],
    [{ op: 'remove', id: 'T:1' }],
  ]) {
    const result = applyOps(state, ops, human);
    assert.equal(result.ok, true, result.message);
  }
  await saveBoard(stateFile, state);
  const client = new Client({ name: 'decision-history-test', version: '0.0.1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'dist', 'index.js'), '--stdio'], stderr: 'pipe', env: { ...process.env, MCP_DASHBOARDS_BOARD_PORT: '0', MCP_DASHBOARDS_DISABLE_PREVIEW: '1', TEMP: folder, TMP: folder, TMPDIR: folder } }));
  try {
    const result = await client.callTool({ name: 'get_board_state', arguments: { stateFile, actor: 'planner', cards: ['T:1'], decision: 'D2' } });
    assert.equal(!!result.isError, false, textOf(result));
    assert.match(textOf(result), /Use complete names for the legend\./);
    assert.match(textOf(result), /History: previous D1; next none/);
    assert.ok(!textOf(result).includes('Read basis:'), 'Deleted work has history, not a writable card basis.');
    assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(stateFile, 'utf8')).cards, 'T:1'), false);
  } finally {
    await client.close();
  }
});
