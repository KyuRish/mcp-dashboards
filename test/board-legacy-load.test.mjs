import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { loadBoard, saveBoard } from "../dist/board/board-store.js";

const area = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".qa", "tests");

test("supported older board shapes are normalized without losing their original bytes", async () => {
  await fs.mkdir(area, { recursive: true });
  const tmp = await fs.mkdtemp(path.join(area, "legacy-"));
  try {
    const fixtures = [
      { mcpDashboardsBoard: 1, boardId: "older", columns: [] },
      { mcpDashboardsBoard: 1, columns: [], cards: {} },
      { mcpDashboardsBoard: 1, boardId: "older", cards: {} },
      { mcpDashboardsBoard: 1, boardId: "older", columns: [
        { id: "todo", label: "To Do" },
        { id: "in_progress", label: "In Progress" },
        { id: "ai_review", label: "AI Review", review: "ai" },
        { id: "review", label: "Human Review", review: "human" },
        { id: "done", label: "Done" },
      ] },
      { mcpDashboardsBoard: 1, boardId: "older", columns: [
        { id: "todo", label: "To Do" },
        { id: "in_progress", label: "In Progress" },
        { id: "ai_review", label: "AI Review", review: "ai" },
        { id: "review", label: "Human Review", review: "human" },
        { id: "done", label: "Done" },
      ], cards: {} },
    ];
    for (const [i, fixture] of fixtures.entries()) {
      const file = path.join(tmp, `board-${i}.json`);
      const original = JSON.stringify(fixture, null, 2);
      await fs.writeFile(file, original);
      const state = await loadBoard(file);
      assert.equal(typeof state.boardId, "string");
      assert.equal(Object.keys(state.cards).length, 0);
      assert.equal(state.columns.length, 4);
      await saveBoard(file, state);
      assert.equal(await fs.readFile(`${file}.bak`, "utf8"), original);
      assert.equal((await loadBoard(file)).boardId, state.boardId);
    }
    const malformed = path.join(tmp, "wrong-shape.json");
    await fs.writeFile(malformed, JSON.stringify({ mcpDashboardsBoard: 1, boardId: "wrong", cards: [] }));
    await assert.rejects(loadBoard(malformed), /damaged/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
