import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Client as ModernClient } from '@modelcontextprotocol/client';
import { StdioClientTransport as ModernStdio } from '@modelcontextprotocol/client/stdio';
import { applyOps, createBoard, loadBoard, saveBoard } from '../dist/board/board-store.js';
import { restoreBoardFile } from '../dist/board/board-file.js';
import { boardDelta, summarizeBoard, viewFor } from '../dist/board/board-reader.js';
import { browserState, issueOwnerSetup } from '../dist/board/board-access.js';

const person = { actor: 'owner', actorKind: 'human', deviceKey: 'person-fixture-device' };
const pm = { actor: 'coordinator', actorKind: 'ai', pmPrincipal: randomBytes(32).toString('hex') };
const worker = { actor: 'worker', actorKind: 'ai' };
const outsider = { actor: pm.actor, actorKind: 'ai', pmPrincipal: randomBytes(32).toString('hex') };
const card = (id, fields = {}) => ({ op: 'upsert', card: { id, title: `Work ${id}`, ...fields } });
const drop = { op: 'pm_drop', id: 'T-1', reason: 'Duplicate; the other ticket carries the work.', supersededBy: 'T-2' };
const protect = (id, blocker, value) => ({ op: 'pm_protect', id, blocker, protect: value });

function apply(board, actor, ...ops) {
  const result = applyOps(board, ops, actor);
  assert.ok(result.ok, result.message);
  return result;
}
function refuse(board, actor, pattern, ...ops) {
  const snapshot = JSON.stringify(board);
  const result = applyOps(board, ops, actor);
  assert.equal(result.ok, false);
  assert.match(result.message, pattern);
  assert.equal(JSON.stringify(board), snapshot);
}
function setup() {
  const board = createBoard({ boardId: 'pm-fixture', title: 'Project Manager fixture', policy: { requireDescription: false } });
  apply(board, person, card('T-1'), card('T-2'), card('T-3', { blockedBy: ['T-1'] }));
  apply(board, worker, { op: 'comment', id: 'T-2', text: 'I can help.' });
  return board;
}
function appoint(board) {
  apply(board, pm, { op: 'pm_offer' });
  const offer = board.pmOffer.id;
  apply(board, person, { op: 'pm_appoint', offer });
}

test('PM reorders eleven To Do tickets without touching work or claims', () => {
  const board = setup();
  const ids = Array.from({ length: 11 }, (_, i) => `T-${i + 4}`);
  apply(board, person, ...ids.map((id) => card(id)), { op: 'hide_from_ai', id: 'T-2', hidden: true });
  appoint(board);
  const expired = ids[0];
  board.cards[expired].expired = [{ by: pm.actor, at: '2020-01-01T00:00:00.000Z', attempt: 1, reason: 'time ended', kept: true }];
  board.cards[ids[1]].queued = { by: person.actor, at: board.updatedAt, now: true, for: worker.actor };
  refuse(board, pm, /claim.*ended/i, { op: 'move', id: expired, column: board.cards[expired].column, ordinal: 100 });
  apply(board, person, { op: 'approve_ai', id: 'T-1' });
  apply(board, worker, { op: 'claim', id: 'T-1' });
  const claim = board.cards['T-1'].claim;
  claim.deadline = '2000-01-01T00:00:00.000Z';
  const before = structuredClone(board);
  const slots = ids.map((id) => before.cards[id].ordinal).sort((a, b) => a - b);
  const order = [...ids].reverse();
  const op = { op: 'pm_reorder', ids: order };
  const version = board.version;
  const result = apply(board, { ...pm, session: 'fixture-session', expectedVersion: version }, op);
  assert.equal(result.version, version + 1);
  for (const [index, id] of order.entries()) {
    const prior = before.cards[id];
    assert.deepEqual(board.cards[id], { ...prior, ordinal: slots[index], v: prior.ordinal === slots[index] ? prior.v : result.version });
  }
  for (const id of ['T-1', 'T-2', 'T-3']) assert.deepEqual(board.cards[id], before.cards[id]);
  assert.deepEqual(boardDelta(board, version).activity.map((a) => a.op), ['pm_reorder']);
  assert.deepEqual(Object.keys(viewFor(board, true).cards), Object.keys(viewFor(before, true).cards));
  const snapshot = JSON.stringify(board);
  const noOp = apply(board, { ...pm, expectedVersion: result.version }, op);
  assert.equal(noOp.version, result.version);
  assert.equal(JSON.stringify(board), snapshot);
});

test('PM reorder validates the complete list and current board version', () => {
  const board = setup();
  apply(board, person, card('T-4', { column: 'in_progress' }), { op: 'hide_from_ai', id: 'T-3', hidden: true });
  appoint(board);
  const op = { op: 'pm_reorder', ids: ['T-2', 'T-1'] };
  const opts = () => ({ ...pm, expectedVersion: board.version });
  refuse(board, pm, /expectedVersion/, op);
  refuse(board, { ...pm, expectedVersion: board.version - 1 }, /Read the board again/, op);
  refuse(board, { ...outsider, expectedVersion: board.version }, /appointed/i, op);
  refuse(board, { ...worker, expectedVersion: board.version }, /appointed/i, op);
  refuse(board, { ...person, expectedVersion: board.version }, /appointed/i, op);
  refuse(board, opts(), /only once/, { ...op, ids: ['T-1', 'T-1'] });
  refuse(board, opts(), /same To Do/, { ...op, ids: ['T-1', 'T-4'] });
  for (const id of ['T-3', 'missing']) refuse(board, opts(), /No card .* to reorder/, { ...op, ids: ['T-1', id] });
  refuse(board, opts(), /by itself/, op, card('T-5'));
  apply(board, person, { op: 'lock', id: 'T-1' });
  refuse(board, opts(), /being moved/, op);
  board.locks['T-1'].expiresAt = '2000-01-01T00:00:00.000Z';
  const hidden = board.cards['T-3'];
  const prior = hidden.ordinal;
  hidden.ordinal = board.cards['T-1'].ordinal;
  refuse(board, opts(), /positions overlap/, op);
  hidden.ordinal = (board.cards['T-1'].ordinal + board.cards['T-2'].ordinal) / 2;
  assert.notEqual(hidden.ordinal, prior);
  const before = JSON.stringify(hidden);
  const version = board.version;
  apply(board, opts(), op);
  assert.equal(JSON.stringify(board.cards['T-3']), before);
  assert.equal(board.locks['T-1'].expiresAt, '2000-01-01T00:00:00.000Z');
  assert.deepEqual(boardDelta(board, version).cards.map((c) => c.id).sort(), ['T-1', 'T-2']);
});

test('appointment belongs to the connection and board, not the actor label', () => {
  const board = setup();
  refuse(board, { actor: pm.actor }, /local stdio/i, { op: 'pm_offer' });
  apply(board, pm, { op: 'pm_offer' });
  const offer = board.pmOffer.id;
  refuse(board, pm, /admin rights/i, { op: 'pm_appoint', offer });
  apply(board, person, { op: 'pm_appoint', offer });
  refuse(board, outsider, /Project Manager a person appointed/i, drop);
  refuse(setup(), pm, /Project Manager a person appointed/i, drop);
  apply(board, person, { op: 'pm_revoke', actor: pm.actor });
  assert.equal(boardDelta(board, 0).projectManager, null);
  refuse(board, pm, /Project Manager a person appointed/i, drop);
});

test('dismiss and revoke act only on the request or appointment the person saw', () => {
  const board = setup();
  apply(board, pm, { op: 'pm_offer' });
  const first = board.pmOffer.id;
  apply(board, person, { op: 'pm_dismiss', offer: first });
  assert.equal(board.pmOffer, null);
  refuse(board, person, /no longer waiting/i, { op: 'pm_dismiss', offer: first });
  apply(board, pm, { op: 'pm_offer' });
  const second = board.pmOffer.id;
  apply(board, person, { op: 'pm_appoint', offer: second });
  refuse(board, person, /no longer waiting/i, { op: 'pm_dismiss', offer: second });
  assert.equal(board.projectManager.actor, pm.actor);
  const reloaded = { ...pm, pmPrincipal: randomBytes(32).toString('hex') };
  apply(board, reloaded, { op: 'pm_offer' });
  apply(board, person, { op: 'pm_dismiss', offer: board.pmOffer.id });
  assert.equal(board.projectManager.actor, pm.actor);
  refuse(board, reloaded, /Project Manager a person appointed/i, drop);
  refuse(board, person, /worker is not the Project Manager/i, { op: 'pm_revoke', actor: worker.actor });
  refuse(board, person, /Choose the Project Manager/i, { op: 'pm_revoke' });
  apply(board, person, { op: 'lifecycle', status: 'cold' });
  apply(board, person, { op: 'pm_revoke', actor: pm.actor });
  assert.equal(board.projectManager, null);
  apply(board, person, { op: 'lifecycle', status: 'hot' });
  apply(board, person, protect('T-3', 'T-1', false));
  refuse(board, pm, /Project Manager a person appointed/i, drop);
});

test('an AI never lowers a priority a person set, and changes its own freely', () => {
  const board = setup();
  appoint(board);
  apply(board, person, card('T-2', { priority: 'high' }));
  refuse(board, pm, /set by a person/i, { op: 'pm_triage', id: 'T-2', priority: 'medium', reason: 'Less pressing now.' });
  refuse(board, worker, /set by a person/i, card('T-2', { priority: 'low' }));
  refuse(board, worker, /set by a person/i, card('T-2', { priority: null }));
  apply(board, worker, card('T-2', { priority: 'high', labels: ['release'] }));
  apply(board, pm, { op: 'pm_triage', id: 'T-2', priority: 'urgent', reason: 'It blocks the release.' });
  apply(board, pm, { op: 'pm_triage', id: 'T-2', priority: 'high', reason: 'The release moved.' });
  apply(board, person, card('T-4', { priority: 'urgent' }));
  refuse(board, worker, /set by a person/i, card('T-4', { priority: 'high' }));
  apply(board, worker, card('T-5', { priority: 'urgent' }));
  apply(board, worker, card('T-5', { priority: 'low' }));
  apply(board, pm, { op: 'pm_triage', id: 'T-5', priority: 'medium', reason: 'Routine.' });
  apply(board, person, card('T-4', { priority: 'medium' }));
  assert.equal(board.cards['T-4'].priority, 'medium');
  assert.equal(board.cards['T-5'].priority, 'medium');
});

test('the AI reads tickets by priority, a person\'s urgent first, then oldest first', () => {
  const board = createBoard({ boardId: 'order-fixture', title: 'Order fixture', policy: { requireDescription: false } });
  const made = [[worker, 'A-4', 'high'], [person, 'P-2'], [worker, 'A-1', 'urgent'], [worker, 'A-2', 'low'], [person, 'P-1', 'urgent'], [worker, 'A-3', 'high']];
  const day = { 'A-1': 1, 'A-2': 2, 'P-1': 3, 'A-3': 4, 'A-4': 5, 'P-2': 6 };
  for (const [who, id, priority] of made) apply(board, who, card(id, priority ? { priority } : {}));
  for (const [id, d] of Object.entries(day)) board.cards[id].createdAt = `2026-01-0${d}T00:00:00.000Z`;
  const expected = ['P-1', 'A-1', 'A-3', 'A-4', 'A-2', 'P-2'];
  assert.deepEqual(Object.keys(viewFor(board, true).cards), expected);
  const digest = summarizeBoard(board, undefined, true, 'worker');
  const next = digest.split('\n').find((l) => l.startsWith('NEXT UP'));
  assert.ok(next, digest);
  assert.deepEqual(next.match(/[AP]-\d(?= \[)/g), expected.slice(0, 5));
});

test('restoring the recovery copy clears any Project Manager appointment', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'board-pm-restore-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'board.json');
  const board = setup();
  appoint(board);
  await saveBoard(file, board);
  apply(board, person, { op: 'pm_revoke', actor: pm.actor });
  await saveBoard(file, board);
  const backup = await fs.readFile(`${file}.bak`, 'utf-8');
  assert.match(backup, /"grant"/);
  assert.equal(await restoreBoardFile(file), true);
  const restored = await loadBoard(file);
  assert.equal(restored.projectManager, null);
  assert.equal(restored.pmOffer, null);
  assert.equal(restored.pmBinding ?? null, null);
  apply(restored, person, protect('T-3', 'T-1', false));
  refuse(restored, pm, /Project Manager a person appointed/i, drop);
  assert.equal(await fs.readFile(`${file}.bak`, 'utf-8'), backup);
});

test('a reloaded chat keeps the role only after a person confirms it again', () => {
  const board = setup();
  appoint(board);
  const reloaded = { ...pm, pmPrincipal: randomBytes(32).toString('hex') };
  const result = apply(board, pm, { op: 'pm_offer' });
  assert.match(result.notes.join(' '), /already the Project Manager/);
  refuse(board, { ...worker, pmPrincipal: randomBytes(32).toString('hex') }, /coordinator is the Project Manager/, { op: 'pm_offer' });
  refuse(board, reloaded, /Project Manager a person appointed/i, drop);
  apply(board, reloaded, { op: 'pm_offer' });
  assert.equal(board.projectManager.actor, pm.actor);
  apply(board, person, protect('T-3', 'T-1', false));
  apply(board, pm, { op: 'pm_triage', id: 'T-2', priority: 'high', reason: 'The old chat holds the role until a person confirms the new one.' });
  apply(board, person, { op: 'pm_appoint', offer: board.pmOffer.id });
  refuse(board, pm, /Project Manager a person appointed/i, drop);
  apply(board, reloaded, drop);
  assert.equal(board.cards['T-1'].column, 'dropped');
});

test('PM drop preserves work, rewires delegated dependencies and is reversible', () => {
  const board = setup();
  appoint(board);
  refuse(board, pm, /outside.*scope/i, drop);
  apply(board, person, protect('T-3', 'T-1', false));
  refuse(board, worker, /only a person removes/i, card('T-3', { blockedBy: [] }));
  apply(board, pm, drop);
  refuse(board, worker, /only a person removes/i, card('T-3', { blockedBy: [] }));
  assert.equal(board.cards['T-1'].column, 'dropped');
  assert.deepEqual(board.cards['T-3'].blockedBy, ['T-2']);
  assert.equal(board.activity.at(-1).op, 'pm_drop');
  for (const visible of [viewFor(board, true), viewFor(board, false), boardDelta(board, 0), boardDelta(board, 0, true), browserState(board, 'fixture-board.json')]) {
    assert.doesNotMatch(JSON.stringify(visible), /pmBinding|pmDropUndo/);
    assert.equal(JSON.stringify(visible).includes(pm.pmPrincipal), false);
  }
  assert.equal(JSON.stringify(board).includes(pm.pmPrincipal), false);
  apply(board, person, { op: 'restore', id: 'T-1' });
  assert.notEqual(board.cards['T-1'].column, 'dropped');
  assert.deepEqual(board.cards['T-3'].blockedBy, ['T-1']);
  refuse(board, worker, /only a person removes/i, card('T-3', { blockedBy: [] }));
  apply(board, pm, drop);
});

test('PM delegation does not carry over to a dependency that was removed and added again', () => {
  const board = setup();
  appoint(board);
  apply(board, person, protect('T-3', 'T-1', false));
  apply(board, person, card('T-3', { blockedBy: [] }), card('T-3', { blockedBy: ['T-1'] }));
  refuse(board, pm, /outside.*scope/i, drop);
  refuse(board, worker, /only a person removes/i, card('T-3', { blockedBy: [] }));
});

test('restoring a PM drop undoes untouched links and keeps later dependency edits', () => {
  const board = setup();
  appoint(board);
  apply(board, person, card('T-4', { blockedBy: ['T-1'] }), protect('T-3', 'T-1', false), protect('T-4', 'T-1', false));
  apply(board, pm, drop);
  assert.deepEqual(board.cards['T-4'].blockedBy, ['T-2']);
  apply(board, person, card('T-3', { blockedBy: [] }));
  const restored = apply(board, person, { op: 'restore', id: 'T-1' });
  assert.equal(board.cards['T-1'].column, board.cards['T-2'].column);
  assert.deepEqual(board.cards['T-4'].blockedBy, ['T-1']);
  assert.deepEqual(board.cards['T-3'].blockedBy, []);
  assert.match((restored.notes ?? []).join(' '), /T-3.*changed after the drop.*kept/i);
  assert.equal(board.pmDropUndo?.['T-1'], undefined);
});

test('removing a dropped ticket forgets how to undo its drop', () => {
  const board = setup();
  appoint(board);
  apply(board, person, protect('T-3', 'T-1', false));
  apply(board, pm, drop);
  assert.ok(board.pmDropUndo['T-1']);
  apply(board, person, { op: 'remove', id: 'T-1' });
  assert.equal(board.pmDropUndo['T-1'], undefined);
});

test('PM triage is audited and does not approve implementation', () => {
  const board = setup();
  appoint(board);
  apply(board, person, { op: 'set_policy', policy: { aiNeedsApproval: true, aiAutoPick: false } });
  apply(board, pm, { op: 'pm_triage', id: 'T-1', owner: worker.actor, priority: 'high', reason: 'Start with the smaller prerequisite.' });
  assert.equal(board.cards['T-1'].owner, worker.actor);
  assert.equal(board.cards['T-1'].priority, 'high');
  assert.equal(board.cards['T-1'].claim, undefined);
  refuse(board, worker, /not approved/i, { op: 'claim', id: 'T-1' });
  apply(board, person, { op: 'approve_ai', id: 'T-1' });
  apply(board, worker, { op: 'claim', id: 'T-1' });
  refuse(board, pm, /not available/i, drop);
});

test('PM changes refuse hidden dependents, cycles and protected links', () => {
  const board = setup();
  appoint(board);
  apply(board, person, protect('T-3', 'T-1', false), { op: 'hide_from_ai', id: 'T-3', hidden: true });
  refuse(board, pm, /outside.*scope/i, drop);
  apply(board, person, { op: 'hide_from_ai', id: 'T-3', hidden: false }, card('T-2', { blockedBy: ['T-3'] }));
  refuse(board, pm, /cycle/i, drop);
  apply(board, person, protect('T-3', 'T-1', true));
  refuse(board, pm, /protected/i, { op: 'pm_triage', id: 'T-3', removeBlocker: 'T-1', reason: 'This link is no longer needed.' });
});

for (const era of ['legacy', 'modern']) test(`an isolated board appoints, audits and revokes a ${era} stdio manager through the browser API`, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'board-pm-smoke-'));
  const stateFile = path.join(dir, 'board.json');
  const boardId = 'pm-smoke';
  const env = { ...process.env, MCP_DASHBOARDS_BOARD_PORT: '0', MCP_DASHBOARDS_OFFLINE: '1', MCP_DASHBOARDS_DISABLE_PREVIEW: '0', TEMP: dir, TMP: dir, TMPDIR: dir };
  const clients = [];
  t.after(async () => {
    await Promise.allSettled(clients.map((client) => client.close()));
    for (const file of await fs.readdir(dir, { withFileTypes: true })) {
      if (file.isFile()) await fs.unlink(path.join(dir, file.name));
    }
    if (!(await fs.readdir(dir)).length) await fs.rmdir(dir);
  });
  async function connect(name) {
    const info = { name, version: '1.0.0' };
    const client = era === 'modern' ? new ModernClient(info, { versionNegotiation: { mode: { pin: '2026-07-28' } } }) : new Client(info);
    const Transport = era === 'modern' ? ModernStdio : StdioClientTransport;
    clients.push(client);
    await client.connect(new Transport({ command: process.execPath, args: [fileURLToPath(new URL('../dist/index.js', import.meta.url)), '--stdio'], env, stderr: 'pipe' }));
    if (era === 'modern') assert.equal(client.getProtocolEra(), 'modern');
    return client;
  }
  const board = createBoard({ boardId, title: 'Planning sandbox', policy: { requireDescription: false, aiNeedsApproval: true } });
  const setupCode = issueOwnerSetup(board);
  apply(board, worker, card('T-1'), card('T-2'), card('T-3', { blockedBy: ['T-1'] }));
  await saveBoard(stateFile, board);
  const manager = await connect('pm-smoke-manager');
  const ordinary = await connect('pm-smoke-ordinary');
  const other = await connect('pm-smoke-other');
  const render = await manager.callTool({ name: 'render_board', arguments: { boardId, stateFile, actor: pm.actor, title: board.title } });
  assert.notEqual(render.isError, true);
  const url = new URL(render.structuredContent.link);
  const token = render._meta['mcp-dashboards/board'].token;
  assert.equal(url.protocol, 'http:');
  assert.ok(url.port);
  assert.match(url.hostname, /^(?:mcp-dashboards\.localhost|localhost|127\.0\.0\.1)$/);
  url.hostname = '127.0.0.1';
  const device = randomBytes(24).toString('hex');
  async function browser(route, ops, browserKey = device) {
    const response = await fetch(`${url.href}/${route}`, { headers: { 'x-board-token': token, 'content-type': 'application/json' }, ...(ops ? { method: 'POST', body: JSON.stringify({ actor: person.actor, key: browserKey, ops }) } : {}) });
    return response.json();
  }
  const update = (client, actor, ...ops) => client.callTool({ name: 'update_board', arguments: { stateFile, actor, ops } });
  const expectedError = (r) => assert.equal(r.isError, true);
  const expectedSuccess = (r) => assert.notEqual(r.isError, true, JSON.stringify(r.content));
  const browserWrite = async (...ops) => { const result = await browser('op', ops); assert.equal(result.ok, true, result.message); };
  const page = async (query = '') => (await browser(`state${query}`));
  await browserWrite({ op: 'join', setupCode });
  expectedError(await update(manager, pm.actor, drop));
  const offerReply = await update(manager, pm.actor, { op: 'pm_offer' });
  expectedSuccess(offerReply);
  expectedError(await update(ordinary, pm.actor, { op: 'pm_offer' }));
  const initial = (await page()).state;
  assert.equal(initial.pmOffer.actor, pm.actor);
  assert.match(offerReply.content[0].text, new RegExp(initial.pmOffer.id.slice(0, 8)));
  const appointment = { op: 'pm_appoint', offer: initial.pmOffer.id };
  assert.equal((await browser('op', [appointment], randomBytes(24).toString('hex'))).ok, false);
  await browserWrite(appointment);
  await browserWrite(card('T-4'), { op: 'approve_ai', id: 'T-4' }, { op: 'pick', id: 'T-4', for: worker.actor });
  expectedSuccess(await update(ordinary, worker.actor, { op: 'claim', id: 'T-4' }));
  const read = await manager.callTool({ name: 'get_board_state', arguments: { stateFile, actor: pm.actor, full: true } });
  const version = read.structuredContent.state.version;
  const order = ['T-1', 'T-2'].sort((a, b) => read.structuredContent.state.cards[b].ordinal - read.structuredContent.state.cards[a].ordinal);
  const reorder = { op: 'pm_reorder', ids: order };
  assert.equal((await browser('op', [reorder])).ok, false);
  const raw = JSON.parse(await fs.readFile(stateFile, 'utf-8'));
  raw.cards['T-4'].claim.deadline = '2000-01-01T00:00:00.000Z';
  raw.cards['T-3'].workers = [worker.actor];
  await fs.writeFile(stateFile, JSON.stringify(raw));
  const sorted = await manager.callTool({ name: 'update_board', arguments: { stateFile, actor: pm.actor, expectedVersion: version, ops: [reorder] } });
  expectedSuccess(sorted);
  assert.match(sorted.content[0].text, /reordered 2 To Do tickets/);
  const saved = JSON.parse(await fs.readFile(stateFile, 'utf-8'));
  assert.equal(saved.version, version + 1);
  assert.deepEqual(saved.cards['T-4'], raw.cards['T-4']);
  assert.deepEqual(saved.cards['T-3'], raw.cards['T-3']);
  assert.deepEqual(saved.actors, raw.actors);
  assert.ok(saved.cards[order[0]].ordinal < saved.cards[order[1]].ordinal);
  const delta = await page(`?since=${version}`);
  assert.deepEqual(delta.cards.filter((c) => order.includes(c.id)).sort((a, b) => a.ordinal - b.ordinal).map((c) => c.id), order);
  assert.equal((await page()).state.cards['T-4'].claim, undefined);
  expectedError(await update(other, pm.actor, drop));
  await browserWrite(card('T-3', { blockedBy: ['T-1'], priority: 'low' }), { op: 'approve_ai', id: 'T-3' });
  await browserWrite(protect('T-3', 'T-1', true));
  expectedError(await update(manager, pm.actor, drop));
  await browserWrite(protect('T-3', 'T-1', false));
  const ordinaryChange = await update(ordinary, worker.actor, card('T-3', { blockedBy: [] }));
  expectedError(ordinaryChange);
  assert.match(ordinaryChange.content[0].text, /only a person removes/i);
  expectedSuccess(await update(manager, pm.actor, drop));
  const dropped = (await page()).state;
  assert.equal(dropped.projectManager.actor, pm.actor);
  assert.equal(dropped.cards['T-1'].column, 'dropped');
  assert.deepEqual(dropped.cards['T-3'].blockedBy, ['T-2']);
  const activity = await manager.callTool({ name: 'get_board_activity', arguments: { stateFile } });
  expectedSuccess(activity);
  assert.match(JSON.stringify(activity), /Duplicate; the other ticket carries the work\./);
  const ai = await manager.callTool({ name: 'get_board_state', arguments: { stateFile, actor: pm.actor, full: true } });
  expectedSuccess(ai);
  const grant = JSON.parse(await fs.readFile(stateFile, 'utf-8')).pmBinding.grant;
  assert.match(grant, /^[a-f0-9]{64}$/);
  for (const projection of [initial, dropped, await page(`?since=${initial.version}`), ai, activity]) {
    const text = JSON.stringify(projection);
    assert.doesNotMatch(text, /"(?:pmBinding|pmDropUndo)"/);
    assert.ok(!text.includes(grant), 'the PM binding must stay private');
  }
  await browserWrite({ op: 'restore', id: 'T-1' });
  assert.deepEqual((await page()).state.cards['T-3'].blockedBy, ['T-1']);
  await browserWrite({ op: 'pm_revoke', actor: pm.actor });
  assert.equal((await page(`?since=${dropped.version}`)).projectManager, null);
  expectedError(await update(manager, pm.actor, drop));
});
