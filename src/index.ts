#!/usr/bin/env node

/**
 * Entry point for the MCP Dashboards server.
 * Run with: npx mcp-dashboards
 * Or: node dist/index.js [--stdio]
 */

import { createMcpHandler } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "./server/server.js";
import { startBoardServerIfUsed } from "./server/preview-server.js";

async function startStreamableHTTPServer(): Promise<void> {
  const port = parseInt(process.env.PORT ?? "3001", 10);
  const bindHost = process.env.MCP_HTTP_BIND_HOST || "127.0.0.1";
  const { hostHeaderValidation, toNodeHandler } = await import("@modelcontextprotocol/node");
  const handler = createMcpHandler(() => createServer());
  const handleMcp = toNodeHandler(handler, { onerror: (error) => console.error("MCP error:", error) });

  const express = await import("express");
  const cors = await import("cors");

  const app = express.default();

  // CORS: default to localhost-only to prevent drive-by attacks from any
  // webpage the user happens to visit (a malicious site could otherwise POST
  // to http://localhost:3001/mcp and invoke our tools - save_file etc.).
  // Override with MCP_CORS_ALLOWED_ORIGINS=https://your-host.com,... for
  // legitimate browser-based access from non-localhost origins.
  const defaultOrigins = [
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
  ];
  const envOrigins = (process.env.MCP_CORS_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedOrigins = envOrigins.length > 0 ? envOrigins : defaultOrigins;

  if (envOrigins.includes("*")) throw new Error("MCP_CORS_ALLOWED_ORIGINS requires explicit origins, not '*'");
  const allowedHosts = (process.env.MCP_HTTP_ALLOWED_HOSTS ?? "").split(",").map((host) => host.trim()).filter(Boolean);
  const validateHost = hostHeaderValidation(["localhost", "127.0.0.1", "[::1]", ...allowedHosts]);

  app.use("/mcp", (req, res, next) => {
    if (!validateHost(req, res)) return;
    const origin = req.get("Origin");
    if (origin !== undefined && !allowedOrigins.includes(origin)) {
      res.sendStatus(403);
      return;
    }
    next();
  });
  app.use("/mcp", cors.default({
    origin: true,
    credentials: false,
    methods: ["GET", "POST", "OPTIONS"],
  }));
  app.all("/mcp", express.default.json(), (req, res) => handleMcp(req, res, req.body));

  const httpServer = app.listen(port, bindHost, () => {
    const address = httpServer.address();
    console.log(`MCP Dashboards server listening on http://${bindHost}:${typeof address === "object" ? address?.port : port}/mcp`);
  });

  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    httpServer.close();
    void handler.close().finally(() => httpServer.closeAllConnections());
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

function startStdioServer(): void {
  const aiSession = randomUUID();
  const pmPrincipal = randomBytes(32).toString("hex");
  serveStdio(() => createServer({ aiSession, pmPrincipal }), { onerror: (error) => console.error("MCP error:", error) });
  process.stdin.on("end", () => process.exit(0));
  void startBoardServerIfUsed();
}

async function main() {
  if (process.argv[2] === "board-recover") {
    const { runBoardRecover } = await import("./board/board-recover.js");
    process.exitCode = await runBoardRecover(process.argv.slice(3));
    return;
  }
  if (process.argv[2] === "board-watch") {
    const { runBoardWatch } = await import("./board/board-watch.js");
    process.exitCode = await runBoardWatch(process.argv.slice(3));
    return;
  }
  if (process.argv.includes("--stdio")) {
    startStdioServer();
  } else {
    await startStreamableHTTPServer();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
