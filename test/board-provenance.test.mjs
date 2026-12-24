import assert from "node:assert/strict";
import test from "node:test";
import { applyOps, createBoard } from "../dist/board/board-store.js";

const person = { actor: "reader", actorKind: "human", deviceKey: "reader-browser-0123456789" };

test("agent labels record chat changes without blocking legitimate continuation", () => {
  const state = createBoard({ boardId: "provenance", title: "Provenance" });
  assert.equal(applyOps(state, [{ op: "upsert", card: { id: "A", title: "A" } }], person).ok, true);
  const write = (session) => applyOps(state, [{ op: "comment", id: "A", text: "A new observation" }], { actor: "worker", actorKind: "ai", session });
  assert.equal(write("chat-one").ok, true);
  const first = state.actors.worker.lastChat;
  assert.match(first, /^[a-f0-9]{8}$/);
  assert.equal(write("chat-one").ok, true);
  assert.equal(state.actors.worker.chatChanges ?? 0, 0);
  assert.equal(write("chat-two").ok, true);
  assert.notEqual(state.actors.worker.lastChat, first);
  assert.equal(state.actors.worker.chatChanges, 1);
  assert.ok(!JSON.stringify(state).includes("chat-two"));
});

test("existing discussion rooms remain usable when the new room toggle is absent", () => {
  const state = createBoard({ boardId: "existing-room", title: "Existing room", policy: { roomsEnabled: true } });
  const worker = { actor: "worker", actorKind: "ai" };
  const open = { op: "room_open", question: "Which option serves the reader?", participants: [{ actor: "one", role: "reader" }, { actor: "two", role: "maintainer" }] };
  assert.equal(applyOps(state, [open], worker).ok, true);
  delete state.policy.roomsEnabled;
  assert.equal(applyOps(state, [{ op: "room_post", room: "RM-1", text: "Keep the reader's action visible." }], { actor: "one", actorKind: "ai" }).ok, true);
  assert.equal(applyOps(state, [open], worker).ok, true);
});
