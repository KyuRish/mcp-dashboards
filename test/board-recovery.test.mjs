import test, { mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readBoardFile, writeBoardFile, restoreBoardFile, recoveryBoardFile, BoardFileRecoveryError } from "../dist/board/board-file.js";

const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "mcp-dashboard-fix-test-temp");
fs.mkdirSync(base, { recursive: true });
const dir = fs.mkdtempSync(path.join(base, "recovery-"));
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); try { fs.rmdirSync(base); } catch {} });

const board = (title, eol = "\n") => JSON.stringify({ mcpDashboardsBoard: 1, boardId: "b1", title, columns: [], cards: {} }, null, 2).replace(/\n/g, eol);
const fresh = (name) => path.join(dir, name);
const leftovers = (f) => fs.readdirSync(dir).filter((n) => n.startsWith(path.basename(f)) && n.endsWith(".tmp"));

test("missing file reads null; first write has no backup", async () => {
  const f = fresh("a.json");
  assert.equal(await readBoardFile(f), null);
  await writeBoardFile(f, board("one"));
  assert.equal(await readBoardFile(f), board("one"));
  assert.equal(fs.existsSync(recoveryBoardFile(f)), false);
  assert.deepEqual(leftovers(f), []);
});

test("update keeps the exact prior bytes (CRLF) as backup", async () => {
  const f = fresh("b.json");
  const first = board("one", "\r\n");
  fs.writeFileSync(f, "﻿" + first);
  const before = fs.readFileSync(f);
  await writeBoardFile(f, board("two"));
  assert.deepEqual(fs.readFileSync(recoveryBoardFile(f)), before);
  assert.equal(fs.readFileSync(f, "utf-8"), board("two"));
});

test("corrupt main is rejected and main and backup stay unchanged", async () => {
  const f = fresh("c.json");
  await writeBoardFile(f, board("one"));
  await writeBoardFile(f, board("two"));
  fs.writeFileSync(f, '{"mcpDashboardsBoard":1,"boa');
  const main = fs.readFileSync(f), bak = fs.readFileSync(recoveryBoardFile(f));
  await assert.rejects(writeBoardFile(f, board("three")), BoardFileRecoveryError);
  await assert.rejects(readBoardFile(f), /restoreBoardFile/);
  assert.deepEqual(fs.readFileSync(f), main);
  assert.deepEqual(fs.readFileSync(recoveryBoardFile(f)), bak);
});

test("explicit restore brings back the backup and keeps the damaged file", async () => {
  const f = fresh("d.json");
  await writeBoardFile(f, board("one"));
  await writeBoardFile(f, board("two"));
  fs.writeFileSync(f, "garbage");
  await restoreBoardFile(f);
  assert.equal(await readBoardFile(f), board("one"));
  assert.equal(fs.readFileSync(recoveryBoardFile(f), "utf-8"), board("one"));
  const damaged = fs.readdirSync(dir).filter((n) => n.startsWith("d.damaged-") && n.endsWith(".json"));
  assert.equal(damaged.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, damaged[0]), "utf-8"), "garbage");
  assert.deepEqual(leftovers(f), []);
});

test("restore with no or invalid backup is refused and main is unchanged", async () => {
  const f = fresh("e.json");
  fs.writeFileSync(f, "garbage");
  await assert.rejects(restoreBoardFile(f), BoardFileRecoveryError);
  fs.writeFileSync(recoveryBoardFile(f), JSON.stringify({ mcpDashboardsBoard: 1 }));
  await assert.rejects(restoreBoardFile(f), BoardFileRecoveryError);
  assert.equal(fs.readFileSync(f, "utf-8"), "garbage");
  assert.equal(fs.readdirSync(dir).some((n) => n.startsWith("e.damaged-")), false);
});

test("unrelated JSON is never overwritten or moved", async () => {
  const f = fresh("f.json");
  fs.writeFileSync(f, '{"name":"someone else"}');
  await assert.rejects(writeBoardFile(f, board("x")), BoardFileRecoveryError);
  await assert.rejects(readBoardFile(f), BoardFileRecoveryError);
  fs.writeFileSync(recoveryBoardFile(f), board("old"));
  await assert.rejects(restoreBoardFile(f), BoardFileRecoveryError);
  assert.equal(fs.readFileSync(f, "utf-8"), '{"name":"someone else"}');
});

test("a non-board payload is refused before anything is touched", async () => {
  const f = fresh("g.json");
  await writeBoardFile(f, board("one"));
  await assert.rejects(writeBoardFile(f, '{"a":1}'), BoardFileRecoveryError);
  await assert.rejects(writeBoardFile(f, "not json"), BoardFileRecoveryError);
  assert.equal(fs.readFileSync(f, "utf-8"), board("one"));
  assert.equal(fs.existsSync(recoveryBoardFile(f)), false);
});

test("a failed main replacement leaves the original and its completed backup intact", async () => {
  const f = fresh("replace-failure.json");
  await writeBoardFile(f, board("one"));
  const rename = fs.promises.rename;
  const injected = mock.method(fs.promises, "rename", async (from, to) => {
    if (to === f) throw Object.assign(new Error("main replacement failed"), { code: "EIO" });
    return rename(from, to);
  });
  try {
    await assert.rejects(writeBoardFile(f, board("two")), /main replacement failed/);
    assert.equal(fs.readFileSync(f, "utf-8"), board("one"));
    assert.equal(fs.readFileSync(recoveryBoardFile(f), "utf-8"), board("one"));
    assert.deepEqual(leftovers(f), []);
  } finally {
    injected.mock.restore();
  }
});

test("a failed backup update leaves main unchanged and no temp files", async () => {
  const f = fresh("h.json");
  await writeBoardFile(f, board("one"));
  fs.mkdirSync(recoveryBoardFile(f));
  await assert.rejects(writeBoardFile(f, board("two")));
  assert.equal(fs.readFileSync(f, "utf-8"), board("one"));
  assert.deepEqual(leftovers(f), []);
});
