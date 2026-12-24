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
const human = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-browser-0123456789' };
const sections = { problem: 'p', solution: 's', alternatives: 'a', value: 'v' };

test('MCP records decisions and targeted reads expose complete text and caller basis', async () => {
  const folder = fs.mkdtempSync(path.join(root, '.qa', 'decision-api-'));
  const stateFile = path.join(folder, 'board.json');
  const state = createBoard({ boardId: 'decision-api', title: 'Decision API' });
  const seeded = applyOps(state, [{ op: 'upsert', card: { id: 'T-1', title: 'Legend labels', sections, checks: ['The legend has readable labels.'] } }], human);
  assert.equal(seeded.ok, true, seeded.message);
  await saveBoard(stateFile, state);
  const client = new Client({ name: 'decision-api-test', version: '0.0.1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'dist', 'index.js'), '--stdio'], stderr: 'pipe', env: { ...process.env, MCP_DASHBOARDS_BOARD_PORT: '0', MCP_DASHBOARDS_DISABLE_PREVIEW: '1', TEMP: folder, TMP: folder, TMPDIR: folder } }));
  try {
    const call = (name, args) => client.callTool({ name, arguments: { stateFile, actor: 'planner', ...args } });
    const decision = 'Use full labels in the legend. ' + 'Keep each label readable without relying on colour. '.repeat(25) + 'This is the complete choice.';
    const result = await call('update_board', { ops: [{ op: 'decide', id: 'T-1', text: decision, scope: ['T-1:solution'] }] });
    assert.equal(!!result.isError, false, textOf(result));
    const read = await call('get_board_state', { cards: ['T-1'], decision: 'D1' });
    assert.equal(!!read.isError, false, textOf(read));
    assert.ok(textOf(read).includes(decision), 'The selected decision text must not be truncated.');
    assert.match(textOf(read), /D1/);
    assert.match(textOf(read), /T-1~[0-9a-z]+\.[0-9a-z]+\.[0-9a-z]+/);
    assert.match(textOf(read), /solution/);
    const long = 'Keep complete labels throughout the download view. '.repeat(90);
    for (let i = 0; i < 4; i++) {
      const saved = await call('update_board', { ops: [{ op: 'decide', id: 'T-1', text: `${long}Choice ${i + 2}.`, scope: ['T-1:solution'] }] });
      assert.equal(!!saved.isError, false, textOf(saved));
    }
    const ordinary = textOf(await call('get_board_state', { cards: ['T-1'] }));
    assert.match(ordinary, /D5/);
    assert.match(ordinary, /decision: "D\d+"/, 'Omitted decisions must carry an exact targeted-read selector.');
    assert.ok(!ordinary.includes(long), 'A default read must not accidentally dump every full long decision.');
    const selected = textOf(await call('get_board_state', { cards: ['T-1'], decision: 'D5' }));
    assert.ok(selected.includes(`${long}Choice 5.`), 'A selected long decision remains whole.');
    assert.match(selected, /D4/, 'The full selected read must name the previous chronological record.');
    const invalid = await call('get_board_state', { cards: ['T-1', 'T-2'], decision: 'D5' });
    assert.equal(!!invalid.isError, true, 'A selected record must name exactly one ticket.');
  } finally {
    await client.close();
  }
});
