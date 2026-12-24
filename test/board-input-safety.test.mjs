import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

const store = new URL("../dist/board/board-store.js", import.meta.url).href;
const reserved = ["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty", "__defineGetter__"];

function probe(op, actor = "worker") {
  const script = `
    import { applyOps, createBoard } from ${JSON.stringify(store)};
    const state = createBoard({ boardId: "input-safety", title: "Input safety", policy: { requireDescription: false } });
    const setup = applyOps(state, [{ op: "upsert", card: { id: "T-1", title: "First" } }], { actor: "worker", actorKind: "ai" });
    if (!setup.ok) throw new Error(setup.message);
    const before = JSON.stringify(state);
    const keys = Object.getOwnPropertyNames(Object.prototype);
    const functionKeys = Object.getOwnPropertyNames(Object);
    let result;
    try { result = applyOps(state, [${JSON.stringify(op)}], { actor: ${JSON.stringify(actor)}, actorKind: "ai" }); }
    catch (error) { result = { threw: String(error) }; }
    process.stdout.write(JSON.stringify({
      result,
      sameState: JSON.stringify(state) === before,
      samePrototype: JSON.stringify(Object.getOwnPropertyNames(Object.prototype)) === JSON.stringify(keys),
      sameConstructor: JSON.stringify(Object.getOwnPropertyNames(Object)) === JSON.stringify(functionKeys)
    }));
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 5000 });
  assert.equal(child.error, undefined, child.error?.message);
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

test("inherited names cannot be used as ticket or story ids", () => {
  for (const id of reserved) {
    for (const op of [
      { op: "comment", id, text: "An observation." },
      { op: "lock", id },
      { op: "upsert", card: { id, title: "Another ticket" } },
      { op: "upsert_story", story: { id, title: "A story" } },
    ]) {
      const out = probe(op);
      assert.equal(out.result.ok, false, `${op.op} ${id}: ${JSON.stringify(out.result)}`);
      assert.equal(out.result.threw, undefined, `${op.op} ${id} throws instead of refusing`);
      assert.equal(out.sameState, true, `${op.op} ${id} changes the board`);
      assert.equal(out.samePrototype, true, `${op.op} ${id} changes Object.prototype`);
      assert.equal(out.sameConstructor, true, `${op.op} ${id} changes Object`);
    }
  }
});

test("empty and inherited actor names are refused without changing the board", () => {
  for (const actor of ["", " ", ...reserved]) {
    const out = probe({ op: "comment", id: "T-1", text: "An observation." }, actor);
    assert.equal(out.result.ok, false, `actor ${JSON.stringify(actor)}: ${JSON.stringify(out.result)}`);
    assert.equal(out.result.threw, undefined, `actor ${JSON.stringify(actor)} throws instead of refusing`);
    assert.equal(out.sameState, true, `actor ${JSON.stringify(actor)} changes the board`);
    assert.equal(out.samePrototype, true, `actor ${JSON.stringify(actor)} changes Object.prototype`);
    assert.equal(out.sameConstructor, true, `actor ${JSON.stringify(actor)} changes Object`);
  }
});
