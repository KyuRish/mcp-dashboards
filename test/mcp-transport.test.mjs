import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const protocol = '2026-07-28';
const origin = 'https://app.example';
const env = { ...process.env, MCP_DASHBOARDS_OFFLINE: '1', MCP_DASHBOARDS_DISABLE_PREVIEW: '1', MCP_DASHBOARDS_BOARD_PORT: '0' };

async function verifyClient(t, transport, era, local) {
  const mode = era === 'modern' ? { pin: protocol } : 'legacy';
  const client = new Client({ name: 'dashboard-wire-test', version: '1.0.0' }, { versionNegotiation: { mode } });
  t.after(() => client.close());
  await client.connect(transport);
  assert.equal(client.getProtocolEra(), era);
  assert.equal(client.getServerVersion()?.version, '2.5.0');
  if (era === 'legacy') await client.ping();
  const { tools } = await client.listTools();
  const find = (name) => tools.find((tool) => tool.name === name);
  const chart = find('render_pie_chart');
  assert.ok(chart?.inputSchema.required.includes('title'));
  assert.equal(chart.annotations.readOnlyHint, true);
  for (const name of ['save_file', 'board_op']) assert.deepEqual(find(name)?._meta?.ui?.visibility, ['app']);
  assert.equal(JSON.stringify(find('update_board').inputSchema).includes('pm_reorder'), local);
  const uri = chart._meta.ui.resourceUri;
  assert.ok((await client.listResources()).resources.some((resource) => resource.uri === uri));
  const r = await client.readResource({ uri });
  assert.match(r.contents[0].mimeType, /^text\/html;profile=mcp-app/);
  assert.match(r.contents[0].text, /<html/i);
  const pie = await client.callTool({ name: chart.name, arguments: { title: 'Sample', data: [{ label: 'A', value: 1 }] } });
  assert.notEqual(pie.isError, true);
  assert.equal(pie.structuredContent.type, 'pie');
  const help = await client.callTool({ name: 'get_board_state', arguments: { help: 'pm' } });
  assert.equal(help.content[0].text.includes('This connection can request the Project Manager role'), local);
  if (!local) {
    const offer = await client.callTool({ name: 'update_board', arguments: { boardId: 'unopened-fixture', actor: 'planner', ops: [{ op: 'pm_offer' }] } });
    assert.equal(offer.isError, true);
    assert.match(offer.content[0].text, /stdio/i);
  }
}

for (const era of ['legacy', 'modern']) {
  test(`stdio serves ${era} MCP clients`, { timeout: 20000 }, (t) =>
    verifyClient(t, new StdioClientTransport({ command: process.execPath, args: [entry, '--stdio'], env, stderr: 'pipe' }), era, true));
}

test('Streamable HTTP serves both eras and enforces Host and Origin', { timeout: 30000 }, async (t) => {
  const proc = spawn(process.execPath, [entry], {
    env: { ...env, PORT: '0', MCP_HTTP_BIND_HOST: '127.0.0.1', MCP_HTTP_ALLOWED_HOSTS: '', MCP_CORS_ALLOWED_ORIGINS: origin },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(proc, 'exit');
  t.after(async () => { proc.kill(); await exited; });
  const lines = createInterface({ input: proc.stdout });
  t.after(() => lines.close());
  const url = await Promise.race([
    once(lines, 'line').then(([line]) => new URL(line.match(/http:\/\/127\.0\.0\.1:\d+\/mcp/)?.[0])),
    exited.then(([code]) => { throw new Error(`HTTP server exited: ${code}`); }),
  ]);
  for (const era of ['legacy', 'modern']) {
    await t.test(era, (sub) => verifyClient(sub, new StreamableHTTPClientTransport(url), era, false));
  }
  const headers = { accept: 'application/json, text/event-stream', 'content-type': 'application/json' };
  const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'test', version: '1' }, capabilities: {} } };
  const send = (more, body = JSON.stringify(init)) => fetch(url, { method: 'POST', headers: { ...headers, ...more }, body });
  const valid = await send({ origin });
  assert.equal(valid.status, 200);
  assert.equal(valid.headers.get('access-control-allow-origin'), origin);
  await valid.text();

  const modernList = JSON.stringify({
    jsonrpc: '2.0', id: 2, method: 'tools/list',
    params: { _meta: { 'io.modelcontextprotocol/protocolVersion': protocol, 'io.modelcontextprotocol/clientCapabilities': {} } },
  });
  const modernHeaders = { 'mcp-protocol-version': protocol, 'mcp-method': 'tools/list' };
  const discoverable = await send(modernHeaders, modernList);
  const listed = await discoverable.json();
  assert.equal(discoverable.status, 200, JSON.stringify(listed.error));
  assert.ok(listed.result.tools.some((tool) => tool.name === 'render_pie_chart'));
  const mismatch = await send({ ...modernHeaders, 'mcp-method': 'resources/list' }, modernList);
  assert.equal(mismatch.status, 400);
  assert.equal((await mismatch.json()).error.code, -32020);

  for (const more of [{ origin: 'https://different.example' }, { origin: 'null' }]) {
    const invalid = await send(more, '{');
    assert.equal(invalid.status, 403);
    await invalid.text();
  }
  const invalidHost = await new Promise((resolve, reject) => {
    const req = request(url, { method: 'POST', headers: { ...headers, host: 'different.example', 'content-length': '1' } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end('{');
  });
  assert.equal(invalidHost, 403);
  const preflight = await fetch(url, { method: 'OPTIONS', headers: { origin: 'https://different.example', 'access-control-request-method': 'POST' } });
  assert.equal(preflight.status, 403);
  await preflight.text();
});
