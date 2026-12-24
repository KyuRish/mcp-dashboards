// Terminal-only setup, name pairing and explicit backup restoration.
import path from "node:path";
import { issueOwnerSetup } from "./board-access.js";
import { restoreBoardFile } from "./board-file.js";
import { canonicalStateFile, loadBoard, saveBoard, startPairing, withBoardFile } from "./board-store.js";

const USAGE = "usage: mcp-dashboards board-recover --state <board-state.json> (--name <your name> | --setup | --restore-backup)";

export async function runBoardRecover(argv: string[]): Promise<number> {
  const get = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
  const file = get("--state"), name = get("--name")?.trim();
  if (!file || Number(!!name) + Number(argv.includes("--restore-backup")) + Number(argv.includes("--setup")) !== 1) { process.stderr.write(`${USAGE}\n`); return 1; }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write("Run this in your own terminal: it prints a code for a person, not for a program.\n");
    return 1;
  }
  const stateFile = await canonicalStateFile(path.resolve(file));
  try {
    if (argv.includes("--restore-backup")) {
      const pmCleared = await withBoardFile(stateFile, () => restoreBoardFile(stateFile));
      process.stdout.write(`The recovery copy was restored. The previous file was kept beside it. Reload the board to review its restored state.${pmCleared ? " The AI Project Manager appointment was cleared; appoint one again in People and settings if you still want it." : ""}\n`);
      return 0;
    }
    if (argv.includes("--setup")) {
      const code = await withBoardFile(stateFile, async () => {
        const state = await loadBoard(stateFile);
        if (!state) throw new Error(`No board at ${stateFile}`);
        const code = issueOwnerSetup(state);
        await saveBoard(stateFile, state);
        return code;
      });
      process.stdout.write(`Setup code: ${code.match(/.{1,4}/g)!.join("-")} (works once, for 10 minutes).
Enter this code beside your name on the board page.
`);
      return 0;
    }
    if (!name) return 1;
    const code = await withBoardFile(stateFile, async () => {
      const state = await loadBoard(stateFile);
      if (!state) throw new Error(`No board at ${stateFile}`);
      const bound = state.people?.[name];
      if (!bound) throw new Error(`"${name}" is not tied to any browser on this board: type it on the board page and it is yours`);
      const c = startPairing(bound, name);
      await saveBoard(stateFile, state);
      return c;
    });
    process.stdout.write(`Pairing code for ${name}: ${code.slice(0, 4)}-${code.slice(4)} (works once, for 10 minutes).\nOn the board page in the new browser, type your name, then enter this code where it asks for one.\n`);
    return 0;
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}
