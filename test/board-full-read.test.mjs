// The whole-board read over the MCP tools and how much activity it carries.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

let fails = 0;
const check = (cond, m, extra) => {
  if (cond) console.log("ok  ", m);
  else { fails++; console.error("FAIL", m, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ""); }
};
const sec = { problem: "p", solution: "s", alternatives: "a", value: "v" };
const textOf = (r) => (r.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "board-full-read-"));
const stateFile = path.join(tmp, "board-state.json");
const env = { ...process.env, MCP_DASHBOARDS_BOARD_PORT: "0", TEMP: tmp, TMP: tmp, TMPDIR: tmp };
const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, "dist", "index.js"), "--stdio"], env, stderr: "pipe" });
const client = new Client({ name: "board-full-read-test", version: "0.0.1" });
await client.connect(transport);

const base = { boardId: "fullread", stateFile, actor: "a-1" };
const read = (args) => client.callTool({ name: "get_board_state", arguments: { ...base, full: true, ...args } });

try {
  await client.callTool({ name: "render_board", arguments: { ...base, title: "Full read", cards: [{ id: "T-1", title: "First", sections: sec }] } });
  const first = await read({});
  const startV = first.structuredContent.state.version;
  check(first.structuredContent.state.activity.length < 100 && !/Activity: the newest/.test(first.structuredContent.digest), "a board under the limit shows all its activity and no note", first.structuredContent.digest);

  for (let round = 0; round < 2; round++) {
    await client.callTool({ name: "update_board", arguments: { ...base, ops: Array.from({ length: 80 }, (_, i) => ({ op: "comment", id: "T-1", text: `note ${round}-${i}` })) } });
  }

  const short = await read({});
  const list = short.structuredContent.state.activity;
  check(list.length === 100, "the default is the newest 100 entries", list.length);
  check(list.at(-1).title === "note 1-79", "the newest entry is kept", list.at(-1));
  check(/Activity: the newest 100 of \d+ entries; activity: n asks for up to 1000\./.test(short.structuredContent.digest), "the digest says entries were left out and how to ask for more", short.structuredContent.digest.slice(-200));
  check(/Activity: the newest 100/.test(textOf(short)), "so does the text");

  const more = await read({ activity: 1000 });
  check(more.structuredContent.state.activity.length > 160 && !/Activity: the newest/.test(more.structuredContent.digest), "activity: 1000 returns all of them", more.structuredContent.state.activity.length);
  const few = await read({ activity: 5 });
  check(few.structuredContent.state.activity.length === 5, "activity: 5 returns five", few.structuredContent.state.activity.length);

  const delta = await read({ sinceVersion: startV, sinceCheck: first.structuredContent.sinceCheck });
  check(delta.structuredContent.activity?.length === 100 && !delta.structuredContent.state, "a read since a version has the same limit", delta.structuredContent.activity?.length);

  const refused = await read({ activity: 1001 }).catch((e) => ({ isError: true, content: [{ type: "text", text: String(e) }] }));
  check(refused.isError, "more than 1000 is refused", textOf(refused).slice(0, 200));
} finally {
  await client.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exitCode = fails ? 1 : 0;
