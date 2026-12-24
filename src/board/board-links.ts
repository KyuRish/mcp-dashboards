import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { BoardCard } from "./board-store.js";

// Finds the files a ticket's proofs name on this computer and links them: browser for pictures, videos, documents and reports, editor for code.
// Only files inside the project or the folder above it are served, never secrets; links are signed with the page token.

export type RefKind = "image" | "video" | "doc" | "data" | "code" | "folder";
export interface FileRef { match: string; name: string; kind: RefKind; line?: number; view?: string; editor?: string; }

const KINDS: Record<string, RefKind> = {
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image",
  mp4: "video", webm: "video",
  md: "doc", txt: "doc", log: "doc", pdf: "doc", html: "doc", htm: "doc",
  json: "data", csv: "data", jsonl: "data",
};
const SERVED_TYPES: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  mp4: "video/mp4", webm: "video/webm", pdf: "application/pdf", html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8",
  md: "text/plain; charset=utf-8", txt: "text/plain; charset=utf-8", log: "text/plain; charset=utf-8",
  json: "text/plain; charset=utf-8", jsonl: "text/plain; charset=utf-8", csv: "text/plain; charset=utf-8",
};
const SERVE_MAX_BYTES = 200 * 1024 * 1024;
const SECRET_DIRS = new Set([".git", ".ssh", ".aws", ".gnupg", ".claude", ".codex", ".config", ".azure", ".docker", ".kube"]);
const SECRET_NAME = /^\.|secret|credential|password|passwd|token|apikey|api_key|keys\.md$|\.(pem|key|p12|pfx|kdbx|keystore)$|^id_(rsa|ed25519|ecdsa)/i;
const SKIP_DIRS = new Set(["node_modules", ".git", ".venv", "venv", "__pycache__", "dist", "build", ".next", ".cache", "coverage", "target", ".pytest_cache", ".mypy_cache"]);
// Absolute Windows or POSIX paths (spaces allowed, trimmed later), relative paths with a folder, or a bare file name.
const TOKEN_RE = /(?:[A-Za-z]:[\\/]|(?<![\w:/\\.])\/(?!\/))[^\s'"<>|,;()`]+(?: [^\s'"<>|,;()`/\\]+(?:[\\/][^\s'"<>|,;()`]*|\.[A-Za-z0-9]{1,8}\b))*|(?:\.{0,2}[\\/])?(?:[\w.@-]+[\\/])+[\w.@-]+\.[A-Za-z0-9]{1,8}(?:::[\w.[\]-]+)?(?::\d+)?|\b[\w-][\w.@-]*\.(?:png|jpe?g|gif|webp|mp4|webm|md|json|jsonl|log|pdf|html|csv|txt|py|ts|tsx|js|jsx|mjs)\b/g;

export function editorScheme(): string | null {
  const v = (process.env.MCP_DASHBOARDS_EDITOR ?? "vscode").trim().toLowerCase();
  return v === "none" || !/^[a-z][a-z0-9+.-]{1,30}$/.test(v) ? null : v;
}

/** The project folder and the one above it: the only places the page may open files from. */
export function boardRoots(stateFile: string): string[] {
  const project = path.dirname(path.dirname(path.resolve(stateFile)));
  return [project, path.dirname(project)];
}

const inside = (p: string, root: string) => { const r = path.relative(root, p); return !!r && !r.startsWith("..") && !path.isAbsolute(r); };
const sign = (token: string, abs: string) => crypto.createHmac("sha256", token).update(abs).digest("hex").slice(0, 32);
const ext = (p: string) => path.extname(p).slice(1).toLowerCase();

/** Whether the page may show this file in the browser: inside the roots, a viewable type, nothing that holds secrets. */
export async function servable(file: string, roots: string[]): Promise<boolean> {
  // Real paths on both sides: a short Windows name or a link must not move a file in or out of the project.
  const abs = await fs.realpath(file).catch(() => file);
  const real = await Promise.all(roots.map((r) => fs.realpath(r).catch(() => r)));
  if (!SERVED_TYPES[ext(abs)] || !real.some((r) => inside(abs, r))) return false;
  const parts = path.relative(real.find((r) => inside(abs, r))!, abs).split(/[\\/]/);
  return !parts.some((s) => SECRET_DIRS.has(s.toLowerCase())) && !SECRET_NAME.test(parts[parts.length - 1]);
}

// A listing of the project's files, for names written without their folder (kept 10 minutes).
const indexes = new Map<string, { at: number; files: string[] }>();
async function projectIndex(root: string): Promise<string[]> {
  const hit = indexes.get(root);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.files;
  const files: string[] = [];
  const started = Date.now();
  const walk = async (dir: string, rel: string): Promise<void> => {
    if (files.length > 40_000 || Date.now() - started > 1500) return;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) await walk(path.join(dir, e.name), rel ? `${rel}/${e.name}` : e.name); }
      else if (e.isFile()) files.push(rel ? `${rel}/${e.name}` : e.name);
    }
  };
  await walk(root, "");
  indexes.set(root, { at: Date.now(), files });
  return files;
}

async function stat(p: string) { return fs.stat(p).catch(() => null); }

function textsOf(card: BoardCard): string[] {
  return [
    ...(card.checks ?? []).flatMap((k) => [k.text, k.evidence?.text ?? ""]),
    ...Object.values(card.sections ?? {}).map((s) => s?.text ?? ""),
    card.notes ?? "", card.progress?.note ?? "", card.aiReview?.note ?? "",
    ...(card.reviews ?? []).map((r) => r.note ?? ""), ...(card.comments ?? []).map((m) => m.text),
    ...(card.props ?? []).map((p) => p.value),
  ].filter(Boolean);
}

/** The files this ticket names that exist on this computer, with a browser link (signed) and an editor link. */
export async function cardRefs(stateFile: string, card: BoardCard, token: string, boardPath: string): Promise<FileRef[]> {
  const roots = boardRoots(stateFile);
  const scheme = editorScheme();
  const out: FileRef[] = [];
  const seen = new Set<string>();
  for (const text of textsOf(card)) {
    const dirs: string[] = [];
    for (const m of text.matchAll(TOKEN_RE)) {
      if (out.length >= 60) return out;
      let raw = m[0].replace(/[.,;:)\]'"`]+$/, "");
      if (/https?:\/\/\S*$/i.test(text.slice(0, m.index))) continue;
      const lineM = /:(\d+)(?::\d+)?$/.exec(raw.replace(/::.*$/, ""));
      const match = raw.replace(/::.*$/, "").replace(/:(\d+)(?::\d+)?$/, "");
      if (seen.has(match)) continue;
      let abs: string | null = null;
      let isDir = false;
      if (/^[A-Za-z]:[\\/]/.test(match) || match.startsWith("/")) {
        // A path with spaces: drop trailing words until it names something.
        const words = match.split(" ");
        for (let n = words.length; n > 0 && !abs; n--) {
          const cand = words.slice(0, n).join(" ");
          const st = await stat(cand);
          if (st) { abs = path.resolve(cand); isDir = st.isDirectory(); raw = cand; }
        }
      } else {
        // A path written relative to one named earlier in the same text ("out/run2/x.mp4" after "tools/capture/out/run1/y.mp4").
        const near = dirs.flatMap((d) => { const up: string[] = []; for (let x = d; x.length > roots[1].length && up.length < 8; x = path.dirname(x)) up.push(x); return up; });
        for (const r of [...roots, ...near]) {
          const st = await stat(path.join(r, match));
          if (st) { abs = path.join(r, match); isDir = st.isDirectory(); break; }
        }
        if (!abs && path.extname(match)) {
          const tail = match.replace(/\\/g, "/").replace(/^\.\//, "");
          const found = (await projectIndex(roots[0])).filter((f) => f === tail || f.endsWith(`/${tail}`));
          // Several files of that name: one in a folder the same text names, else the newest.
          let pick = found.find((f) => dirs.some((d) => path.join(roots[0], f).startsWith(d)));
          if (!pick && found.length) {
            const dated = await Promise.all(found.slice(0, 20).map(async (f) => ({ f, t: (await stat(path.join(roots[0], f)))?.mtimeMs ?? 0 })));
            pick = dated.sort((a, b) => b.t - a.t)[0].f;
          }
          if (pick) abs = path.join(roots[0], pick);
        }
      }
      if (!abs) continue;
      const key = raw.replace(/::.*$/, "").replace(/:(\d+)(?::\d+)?$/, "");
      seen.add(key);
      dirs.push(isDir ? abs : path.dirname(abs));
      const kind: RefKind = isDir ? "folder" : KINDS[ext(abs)] ?? "code";
      const st = isDir ? null : await stat(abs);
      const view = !isDir && st && st.size <= SERVE_MAX_BYTES && await servable(abs, roots)
        ? `/board/${encodeURIComponent(boardPath)}/file/${sign(token, abs)}?p=${encodeURIComponent(abs)}` : undefined;
      const editor = scheme && (kind === "code" || kind === "folder" || kind === "doc" || kind === "data")
        ? `${scheme}://file/${encodeURI(abs.replace(/\\/g, "/"))}${lineM ? `:${lineM[1]}` : ""}` : undefined;
      if (!view && !editor) continue;
      out.push({ match: key, name: path.basename(abs), kind, ...(lineM ? { line: Number(lineM[1]) } : {}), ...(view ? { view } : {}), ...(editor ? { editor } : {}) });
    }
  }
  return out;
}

/** Signed links for the clips of a ticket's open question, by choice id (`question` for a clip on the whole question); none for a clip that is gone or not servable. */
export async function askClips(stateFile: string, card: BoardCard, token: string, boardPath: string): Promise<{ clips?: Record<string, string>; question?: string; clipAskRef?: string }> {
  const ask = card.decision;
  if (!ask) return {};
  const roots = boardRoots(stateFile);
  const link = async (rel: string | undefined): Promise<string | undefined> => {
    if (!rel || path.isAbsolute(rel) || rel.split(/[\\/]/).includes("..") || !["mp4", "webm"].includes(ext(rel))) return undefined;
    const abs = path.resolve(roots[1], rel);
    const st = await stat(abs);
    if (!st?.isFile() || st.size > SERVE_MAX_BYTES || !(await servable(abs, roots))) return undefined;
    return `/board/${encodeURIComponent(boardPath)}/file/${sign(token, abs)}?p=${encodeURIComponent(abs)}`;
  };
  const clips: Record<string, string> = Object.create(null);
  for (const o of ask.options ?? []) { const l = await link(o.video); if (l) clips[o.id] = l; }
  const question = await link(ask.video);
  const hasOptions = Object.keys(clips).length > 0;
  if (!hasOptions && !question) return {};
  return { clipAskRef: ask.ref ?? ask.at, ...(hasOptions ? { clips: { ...clips } } : {}), ...(question ? { question } : {}) };
}

/** A signed file link back to the file, after the same checks; null when it may not be served. */
export async function servedFile(stateFile: string, token: string, sig: string, abs: string): Promise<{ path: string; type: string; size: number; sandbox: boolean } | null> {
  const want = Buffer.from(sign(token, abs));
  const got = Buffer.from(sig);
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  if (!(await servable(abs, boardRoots(stateFile)))) return null;
  const st = await stat(abs);
  if (!st?.isFile() || st.size > SERVE_MAX_BYTES) return null;
  const type = SERVED_TYPES[ext(abs)];
  return { path: abs, type, size: st.size, sandbox: type.startsWith("text/") };
}
