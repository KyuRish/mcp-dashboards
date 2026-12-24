import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { browserState, firstOwnerGate, finishOwnerSetup, issueOwnerSetup } from "../dist/board/board-access.js";
import { applyOps, boardDelta, createBoard, loadBoard, saveBoard, viewFor, withBoardFile } from "../dist/board/board-store.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const person = { actor: "reader", actorKind: "human", deviceKey: "reader-browser-key-0123456789" };

test("first-person codes expire, normalize and are consumed only after a successful join", () => {
  const state = createBoard({ boardId: "setup", title: "Setup" });
  assert.equal(firstOwnerGate(state, [{ op: "join" }]).error, "setup_required");
  const code = issueOwnerSetup(state);
  assert.match(code, /^[A-F0-9]{24}$/);
  assert.ok(!JSON.stringify(state).includes(code));
  const join = [{ op: "join", setupCode: code.toLowerCase().match(/.{1,4}/g).join(" - ") }];
  assert.equal(firstOwnerGate(state, join), null);
  assert.equal(firstOwnerGate(state, [...join, { op: "claim_admin" }]).error, "setup_required");
  assert.equal(firstOwnerGate(state, [{ op: "join", setupCode: "WRONG" }]).error, "setup_invalid");
  state.ownerSetup.expiresAt = new Date(Date.now() - 1000).toISOString();
  assert.equal(firstOwnerGate(state, join).error, "setup_invalid");
  const fresh = issueOwnerSetup(state);
  assert.equal(firstOwnerGate(state, join).error, "setup_invalid");
  const good = [{ op: "join", setupCode: fresh }];
  const refused = applyOps(state, good, { ...person, actor: "" });
  assert.equal(refused.ok, false);
  assert.ok(state.ownerSetup);
  assert.equal(firstOwnerGate(state, good), null);
  assert.equal(applyOps(state, good, person).ok, true);
  finishOwnerSetup(state);
  assert.equal(state.ownerSetup, undefined);
  assert.throws(() => issueOwnerSetup(state), /already has a person/);
});

test("public and model views never carry enrollment hashes or browser bindings", () => {
  const state = createBoard({ boardId: "setup-views", title: "Setup views" });
  issueOwnerSetup(state);
  for (const view of [browserState(state, "board.json"), viewFor(state, true), boardDelta(state, 0), boardDelta(state, 0, true)]) {
    assert.ok(!JSON.stringify(view).includes(state.ownerSetup.codeHash));
    assert.equal(Object.hasOwn(view, "ownerSetup"), false);
  }
  assert.equal(browserState(state, "board.json").setupRequired, true);
});

test("the copied setup command preserves shell metacharacters as literal path text", () => {
  const state = createBoard({ boardId: "setup-command", title: "Setup command" });
  const file = "E:/folder's $(printf injected)/board.json";
  const command = browserState(state, file).setupCommand;
  let values;
  if (process.platform === "win32") {
    const parse = "$t=$null;$e=$null;$a=[System.Management.Automation.Language.Parser]::ParseInput([Console]::In.ReadToEnd(),[ref]$t,[ref]$e);if($e.Count){throw 'Invalid command'};$c=$a.EndBlock.Statements[0].PipelineElements[0];ConvertTo-Json -Compress -InputObject @($c.CommandElements | ForEach-Object { $_.SafeGetValue() })";
    const result = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", parse], { input: command, encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    values = JSON.parse(result.stdout);
  } else {
    const result = spawnSync("sh", ["-c", `set -- ${command}; printf '%s\\n' "$@"`], { encoding: "utf8", timeout: 5000 });
    assert.equal(result.status, 0, result.stderr);
    values = result.stdout.trimEnd().split("\n");
  }
  assert.equal(values.length, 6);
  assert.equal(values[0], "node");
  assert.equal(values[2], "board-recover");
  assert.equal(values.at(-1), file);
});

function request(base, token, body) {
  const url = new URL(base + (body ? "/op" : "/state"));
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port: url.port, path: url.pathname, method: body ? "POST" : "GET", headers: { host: `localhost:${url.port}`, "x-board-token": token, "content-type": "application/json" } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, ...JSON.parse(text) }));
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

test("HTTP and app writes require the same first-person setup, while malformed agent calls leave the server responsive", async () => {
  const area = path.join(root, ".qa", "tests");
  await fs.mkdir(area, { recursive: true });
  const tmp = await fs.mkdtemp(path.join(area, "owner-"));
  const env = { ...process.env, MCP_DASHBOARDS_BOARD_PORT: "0", MCP_DASHBOARDS_OFFLINE: "1", TEMP: tmp, TMP: tmp, TMPDIR: tmp };
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "index.js"), "--stdio"], env, stderr: "pipe" });
  const client = new Client({ name: "owner-setup-test", version: "1.0.0" });
  await client.connect(transport);
  try {
    for (const route of ["http", "app"]) {
      const boardId = `setup-${route}`;
      const stateFile = path.join(tmp, `${route}.json`);
      const rendered = await client.callTool({ name: "render_board", arguments: { boardId, stateFile, actor: "worker", title: "Setup test", cards: [{ id: "T-1", title: "First", sections: { problem: "Missing total", solution: "Show total", alternatives: "No separate view", value: "Readable total" } }] } });
      assert.notEqual(rendered.isError, true, JSON.stringify(rendered));
      const token = rendered._meta["mcp-dashboards/board"].token;
      const base = rendered.structuredContent.link;
      const send = async (body) => {
        if (route === "http") return request(base, token, body);
        const result = await client.callTool({ name: "board_op", arguments: { boardId, token, ...body } });
        return result.structuredContent ?? JSON.parse(result.content[0].text);
      };
      const body = { actor: "reader", key: person.deviceKey, ops: [{ op: "join" }] };
      const before = await fs.readFile(stateFile, "utf8");
      assert.equal((await send(body)).error, "setup_required");
      assert.equal(await fs.readFile(stateFile, "utf8"), before);
      assert.equal((await send({ ...body, ops: [{ op: "upsert", card: { id: "T-1", notes: "change" } }] })).error, "setup_required");
      const code = await withBoardFile(stateFile, async () => {
        const state = await loadBoard(stateFile);
        const code = issueOwnerSetup(state);
        await saveBoard(stateFile, state);
        return code;
      });
      const page = await request(base, token);
      assert.equal(page.state.setupRequired, true);
      assert.equal(Object.hasOwn(page.state, "ownerSetup"), false);
      const model = await client.callTool({ name: "get_board_state", arguments: { boardId, actor: "worker", full: true } });
      assert.ok(!JSON.stringify(model).includes(code));
      assert.equal(Object.hasOwn(model.structuredContent.state, "ownerSetup"), false);
      assert.equal((await send({ ...body, ops: [{ op: "join", setupCode: "wrong" }] })).error, "setup_invalid");
      assert.equal((await send({ ...body, ops: [{ op: "join", setupCode: code.toLowerCase().match(/.{1,4}/g).join("-") }] })).ok, true);
      assert.equal(JSON.parse(await fs.readFile(stateFile, "utf8")).ownerSetup, undefined);
      assert.equal((await request(base, token)).state.setupRequired, false);
      assert.equal((await send({ ...body, key: "different-browser-key-0123456789" })).ok, false);
      const poison = await client.callTool({ name: "update_board", arguments: { boardId, actor: "worker", ops: [{ op: "comment", id: "__proto__", text: "Probe" }] } });
      assert.equal(poison.isError, true);
      const healthy = await client.callTool({ name: "get_board_state", arguments: { boardId, actor: "worker", cards: ["T-1"] } });
      assert.notEqual(healthy.isError, true);
      assert.match(healthy.content[0].text, /First/);
      const cli = spawnSync(process.execPath, [path.join(root, "dist", "index.js"), "board-recover", "--setup", "--state", stateFile], { env, encoding: "utf8", timeout: 5000 });
      assert.equal(cli.status, 1);
      assert.match(cli.stderr, /terminal/);
    }
  } finally {
    await client.close();
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
