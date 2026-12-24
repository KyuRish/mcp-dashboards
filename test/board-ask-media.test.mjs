import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { issueOwnerSetup } from '../dist/board/board-access.js';
import { loadBoard, saveBoard, withBoardFile } from '../dist/board/board-store.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const videoUrl = 'https://example.com/demo.mp4';
const identity = { actor: 'reader', key: 'reader-browser-0123456789' };

test('both board page transports validate and save images and a video reference with the answer', async () => {
  const area = path.join(root, '.qa', 'tests');
  await fs.mkdir(area, { recursive: true });
  const tmp = await fs.mkdtemp(path.join(area, 'ask-media-'));
  const client = new Client({ name: 'ask-media-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'dist', 'index.js'), '--stdio'], env: { ...process.env, MCP_DASHBOARDS_BOARD_PORT: '0', MCP_DASHBOARDS_OFFLINE: '1', TEMP: tmp, TMP: tmp, TMPDIR: tmp }, stderr: 'pipe' }));
  try {
    for (const channel of ['http', 'app']) {
      const boardId = `ask-media-${channel}`;
      const dir = path.join(tmp, channel);
      await fs.mkdir(dir);
      const stateFile = path.join(dir, 'board.json');
      const render = await client.callTool({ name: 'render_board', arguments: { boardId, stateFile, actor: 'planner', title: 'Decision note media', cards: [{ id: 'T-1', title: 'Layout', decision: { ask: 'Which layout reads better?' } }] } });
      assert.notEqual(render.isError, true, render.content?.[0]?.text);
      const token = render._meta['mcp-dashboards/board'].token;
      const base = new URL(render.structuredContent.link);
      base.hostname = '127.0.0.1';
      const request = (suffix, init) => fetch(`${base.href}/${suffix}`, { ...init, headers: { 'X-Board-Token': token, 'Content-Type': 'application/json' } });
      const write = async (op, who = identity) => {
        const body = { ...who, ops: [op] };
        if (channel === 'http') return (await request('op', { method: 'POST', body: JSON.stringify(body) })).json();
        const result = await client.callTool({ name: 'board_op', arguments: { boardId, token, ...body } });
        return result.structuredContent ?? JSON.parse(result.content[0].text);
      };
      const code = await withBoardFile(stateFile, async () => {
        const state = await loadBoard(stateFile);
        const setupCode = issueOwnerSetup(state);
        await saveBoard(stateFile, state);
        return setupCode;
      });
      assert.equal((await write({ op: 'join', setupCode: code })).ok, true);
      const read = async () => (await (await request('state')).json()).state;
      const before = await read();
      const asked = before.cards['T-1'].decision.ref;
      const answer = { op: 'decide', id: 'T-1', act: 'answer', asked, text: 'I prefer the wider labels.', noteImages: [png], videoUrl };
      const file = `${createHash('sha256').update(Buffer.from(png, 'base64')).digest('hex').slice(0, 24)}.png`;
      const invalidAttempts = {
        'stale question': { asked: 'Q-old' },
        'invalid image': { noteImages: ['bm90IGFuIGltYWdl'] },
        'too many images': { noteImages: [png, png, png] },
        'preexisting media name': { images: [{ file, bytes: 70 }] },
        'filesystem reference': { videoUrl: 'file:///private.mp4' },
      };
      for (const [reason, fields] of Object.entries(invalidAttempts)) {
        const refused = await write({ ...answer, ...fields });
        assert.equal(refused.ok, false, `${channel} accepted an answer with ${reason}`);
        assert.equal((await read()).version, before.version);
        assert.equal((await request(`media/${file}`)).status, 404);
      }
      const refused = await write(answer, { ...identity, key: 'unpaired-browser-0123456789' });
      assert.equal(refused.ok, false);
      assert.equal((await read()).version, before.version);
      const saved = await write(answer);
      assert.equal(saved.ok, true, saved.message);
      const after = await read();
      const record = after.decisions.D1;
      assert.equal(record.answers.videoUrl, videoUrl);
      assert.equal(after.cards['T-1'].decision, undefined);
      assert.equal(record.images.length, 1);
      assert.ok(!JSON.stringify(after).includes(png));
      const image = await request(`media/${record.images[0].file}`);
      assert.equal(image.status, 200);
      assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'), png);
    }
  } finally {
    await client.close();
  }
});
