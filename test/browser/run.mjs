import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

if (process.argv.includes("--run")) {
  const python = process.env.PLAYWRIGHT_PYTHON || (process.platform === "win32" ? "python.exe" : "python3");
  for (const name of ["board_ui_smoke.py", "board_decisions.py", "board_checks.py", "board_collaboration.py", "board_workers.py", "board_explainer.py"]) {
    const script = fileURLToPath(new URL(`./${name}`, import.meta.url));
    const code = await new Promise((resolve) => {
      const child = spawn(python, [script], { stdio: "inherit", env: process.env });
      child.on("error", (error) => {
        console.error(`Browser checks could not start: ${error.message}. Set PLAYWRIGHT_PYTHON to a Python with Playwright installed.`);
        resolve(1);
      });
      child.on("exit", (status, signal) => {
        if (signal) console.error(`Browser checks stopped: ${signal}`);
        resolve(status ?? 1);
      });
    });
    if (code !== 0) process.exitCode = 1;
  }
}
