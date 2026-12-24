import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { applyOps, basisOf, createBoard, loadBoard, saveBoard } from '../dist/board/board-store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const human = { actor: 'owner', actorKind: 'human', deviceKey: 'owner-browser-0123456789' };
const agent = { actor: 'agent', actorKind: 'ai' };
const sections = { problem: 'p', solution: 's', alternatives: 'a', value: 'v' };
const textOf = result => (result.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');

function twoTickets() {
  const state = createBoard({ boardId: 'last-read-basis', title: 'Last read basis' });
  for (const id of ['T-1', 'T-2']) {
    assert.equal(applyOps(state, [{ op: 'upsert', card: { id, title: `Ticket ${id}`, sections, checks: ['it works'] } }], human).ok, true);
    assert.equal(applyOps(state, [{ op: 'decide', id, text: `Keep ${id} as built.` }], human).ok, true);
    assert.ok(state.cards[id].align?.length, 'the ticket follows a recorded decision');
  }
  return state;
}

const edit = (id, title) => [{ op: 'upsert', card: { id, title, rename: true } }];

test('store: a remembered token stands in for a missing one on a decision-sensitive ticket only', () => {
  const state = twoTickets();
  const none = applyOps(state, edit('T-1', 'Renamed'), agent);
  assert.equal(none.ok, false);
  assert.match(none.message, /send basis/);
  const remembered = applyOps(state, edit('T-1', 'Renamed'), { ...agent, lastReadBasis: [basisOf(state.cards['T-1'])] });
  assert.equal(remembered.ok, true, remembered.message);
  const unseen = applyOps(state, edit('T-2', 'Renamed'), { ...agent, lastReadBasis: [basisOf(state.cards['T-1'])] });
  assert.match(unseen.message ?? '', /send basis/, 'a token for another ticket never covers T-2');
});

test('store: a stale remembered token is refused, and an explicit token wins over a fresh remembered one', () => {
  const state = twoTickets();
  const old = basisOf(state.cards['T-1']);
  assert.equal(applyOps(state, [{ op: 'upsert', card: { id: 'T-1', sections: { solution: 'Changed.' } } }], { ...human, basis: [old] }).ok, true);
  const stale = applyOps(state, edit('T-1', 'Renamed'), { ...agent, lastReadBasis: [old] });
  assert.equal(stale.ok, false);
  assert.equal(stale.error, 'stale_version');
  const fresh = basisOf(state.cards['T-1']);
  const explicit = applyOps(state, edit('T-1', 'Renamed'), { ...agent, basis: [old], lastReadBasis: [fresh] });
  assert.equal(explicit.error, 'stale_version', 'the explicit stale token is not replaced by the remembered one');
  assert.equal(applyOps(state, edit('T-1', 'Renamed'), { ...agent, lastReadBasis: ['not a token', fresh] }).ok, true);
});

test('server: get_board_state and write replies teach the server which token this agent last saw', async () => {
  const folder = fs.mkdtempSync(path.join(root, '.qa', 'last-read-basis-'));
  const stateFile = path.join(folder, 'board.json');
  await saveBoard(stateFile, twoTickets());
  const client = new Client({ name: 'last-read-basis-test', version: '0.0.1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'dist', 'index.js'), '--stdio'], stderr: 'pipe', env: { ...process.env, MCP_DASHBOARDS_BOARD_PORT: '0', MCP_DASHBOARDS_DISABLE_PREVIEW: '1', TEMP: folder, TMP: folder, TMPDIR: folder } }));
  let nextTitle = 0;
  const write = (id, extra = {}) => client.callTool({ name: 'update_board', arguments: { stateFile, actor: 'agent', ops: edit(id, `Title ${++nextTitle}`), ...extra } });
  try {
    assert.match(textOf(await write('T-1')), /send basis/, 'nothing read yet');

    const read = textOf(await client.callTool({ name: 'get_board_state', arguments: { stateFile, actor: 'agent', cards: ['T-1'] } }));
    const first = /Read basis: (\S+~\S+?) /.exec(read)?.[1];
    assert.ok(first, read);

    const afterRead = textOf(await write('T-1'));
    assert.ok(!/send basis|stale/.test(afterRead), `the card read counts as the basis: ${afterRead}`);
    assert.match(afterRead, /Read basis: /, 'the write reply surfaces the new token');
    assert.match(textOf(await write('T-1')), /Read basis: /, 'the next write uses the basis surfaced by the prior write');

    assert.match(textOf(await write('T-2')), /send basis/, 'T-2 was never surfaced to this agent, so nothing refreshes it');

    const board = await loadBoard(stateFile);
    const seen = basisOf(board.cards['T-1']);
    assert.equal(applyOps(board, [{ op: 'upsert', card: { id: 'T-1', sections: { solution: 'Someone else.' } } }], { ...human, basis: [seen] }).ok, true);
    await saveBoard(stateFile, board);
    assert.match(textOf(await write('T-1')), /stale_version|changed since you read it/, 'the remembered token went stale');

    textOf(await client.callTool({ name: 'get_board_state', arguments: { stateFile, actor: 'agent', cards: ['T-1'] } }));
    assert.match(textOf(await write('T-1', { basis: [first] })), /stale_version|changed since you read it/, 'an explicit stale token is still refused');
  } finally {
    await client.close();
  }
});
