import * as dagre from "@dagrejs/dagre";
import {
  escapeHtml,
  sendClickMessage,
  addHtmlExportButton,
  addRefreshButton,
  registerChart,
  sanitizeColor,
  getAppInstance,
  isStandaloneMode,
  showToast,
} from "./shared.js";
import { resolveTheme, applyTheme } from "../themes.js";

type NodeKind = "agent" | "tool" | "decision" | "data" | "input" | "output";
type NodeStatus = "queued" | "running" | "done" | "failed" | "skipped";
type Direction = "TB" | "LR";
type EdgeKind = "request" | "response" | "async" | "stream" | "error";

interface FlowNode {
  id: string;
  kind?: NodeKind;
  label: string;
  status?: NodeStatus;
  props?: { key: string; value: string }[];
  color?: string;
  icon?: string;
  x?: number;
  y?: number;
}

interface FlowEdge {
  from: string;
  to: string;
  label?: string;
  kind?: EdgeKind;
}

interface FlowchartData {
  type: "flowchart";
  title: string;
  subtitle?: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  direction?: Direction;
  interactive?: boolean;
  pollTool?: string;
  pollArgs?: Record<string, unknown>;
  statusPath?: string;
  interval?: number;
  steps?: Array<Record<string, NodeStatus>>;
  theme?: string;
  palette?: string;
  typography?: string;
  effects?: string;
}

const KIND_CONFIG: Record<NodeKind, { color: string; chip: string; icon: string }> = {
  agent:    { color: "#22d3ee", chip: "AGENT",    icon: "✨" },
  tool:     { color: "#a78bfa", chip: "TOOL",     icon: "⚙" },
  decision: { color: "#fbbf24", chip: "DECISION", icon: "?" },
  data:     { color: "#34d399", chip: "DATA",     icon: "▢" },
  input:    { color: "#94a3b8", chip: "INPUT",    icon: "→" },
  output:   { color: "#60a5fa", chip: "OUTPUT",   icon: "✓" },
};

const EDGE_KIND_STYLE: Record<EdgeKind, { stroke: string; dash: string; opacity: number }> = {
  request:  { stroke: "rgba(148,163,184,0.7)", dash: "",    opacity: 0.85 },
  response: { stroke: "#22d3ee",               dash: "",    opacity: 0.75 },
  async:    { stroke: "#a78bfa",               dash: "6,4", opacity: 0.85 },
  stream:   { stroke: "#60a5fa",               dash: "8,3", opacity: 0.9  },
  error:    { stroke: "#f43f5e",               dash: "3,3", opacity: 0.9  },
};

const NODE_WIDTH = 220;
const NODE_HEAD_HEIGHT = 28;
const NODE_NAME_HEIGHT = 26;
const NODE_PROPS_HEAD = 8;
const PROP_ROW_HEIGHT = 18;
const NODE_PAD_V = 12;
const NODE_MIN_HEIGHT = 70;
const STATUS_CLASSES = ["fc-node--queued", "fc-node--running", "fc-node--done", "fc-node--failed", "fc-node--skipped"];

interface NodePos { x: number; y: number; w: number; h: number; }

function computeHeight(node: FlowNode): number {
  const propCount = Math.min(node.props?.length ?? 0, 3);
  const propsBlock = propCount > 0 ? NODE_PROPS_HEAD + propCount * PROP_ROW_HEIGHT : 0;
  return Math.max(NODE_MIN_HEIGHT, NODE_PAD_V + NODE_HEAD_HEIGHT + NODE_NAME_HEIGHT + propsBlock + NODE_PAD_V);
}

function hexToRgba(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map(c => c + c).join("") : h;
  const r = parseInt(full.substring(0, 2), 16);
  const g = parseInt(full.substring(2, 4), 16);
  const b = parseInt(full.substring(4, 6), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function nodeKind(node: FlowNode): NodeKind {
  const k = node.kind ?? "agent";
  return KIND_CONFIG[k] ? k : "agent";
}

function layout(nodes: FlowNode[], edges: FlowEdge[], direction: Direction, pinned: Map<string, { x: number; y: number }>) {
  const g = new dagre.graphlib.Graph();
  g.setGraph({
    rankdir: direction,
    nodesep: 36,
    ranksep: 56,
    marginx: 24,
    marginy: 24,
  });
  g.setDefaultEdgeLabel(() => ({}));

  const seen = new Set<string>();
  const knownIds = new Set<string>();
  for (const n of nodes) {
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    knownIds.add(n.id);
    g.setNode(n.id, { width: NODE_WIDTH, height: computeHeight(n) });
  }
  const seenEdges = new Set<string>();
  for (const e of edges) {
    if (e.from === e.to) continue;
    if (!knownIds.has(e.from) || !knownIds.has(e.to)) continue;
    const key = `${e.from}->${e.to}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    g.setEdge(e.from, e.to);
  }

  dagre.layout(g);

  const positions = new Map<string, NodePos>();
  let maxX = 0, maxY = 0;
  const placed = new Set<string>();

  for (const n of nodes) {
    if (placed.has(n.id)) continue;
    placed.add(n.id);
    const dn = g.node(n.id);
    if (!dn) continue;
    const w = dn.width;
    const h = dn.height;
    const pin = pinned.get(n.id);
    const x = pin ? pin.x : dn.x - w / 2;
    const y = pin ? pin.y : dn.y - h / 2;
    positions.set(n.id, { x, y, w, h });
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  }

  return { positions, width: maxX + 24, height: maxY + 24 };
}

// Cubic-bezier edge geometry (React Flow's getBezierPath formula). Anchors are
// chosen from the nodes' RELATIVE position - the dominant axis decides which
// faces connect (side-to-side when horizontal, top/bottom when vertical) - so a
// dragged node never produces a backward detour. Control points push outward
// along each anchor's normal, so every edge owns a unique sweep and never shares
// a lane with another. That is what kills the "arrows tell a different story"
// ambiguity that orthogonal routing produced when nodes were moved. `spread`
// offsets parallel edges between the same pair perpendicular to their run so
// they fan out instead of overlapping. Returns the path plus its midpoint label.
const FC_CURVATURE = 0.25;
function ctrlOffset(d: number): number {
  // Forward gap: half the distance (React Flow's rule). Backward gap (a node
  // dragged to overlap its neighbor along the dominant axis): a damped, CAPPED
  // offset. The cap keeps the curve's control points - and by the cubic convex-
  // hull property the curve itself - within EXPORT_PAD of the node bbox, so the
  // PNG export never crops the bulge.
  return d >= 0 ? 0.5 * d : Math.min(24, FC_CURVATURE * 25 * Math.sqrt(-d));
}
function edgeGeometry(from: NodePos, to: NodePos, spread = 0): { d: string; lx: number; ly: number } {
  const fcx = from.x + from.w / 2, fcy = from.y + from.h / 2;
  const tcx = to.x + to.w / 2, tcy = to.y + to.h / 2;
  const dx = tcx - fcx, dy = tcy - fcy;
  let sx: number, sy: number, tx: number, ty: number, c1x: number, c1y: number, c2x: number, c2y: number;
  if (Math.abs(dx) >= Math.abs(dy)) {
    sy = fcy + spread; ty = tcy + spread;
    if (dx >= 0) {
      sx = from.x + from.w; tx = to.x;
      const o = ctrlOffset(tx - sx);
      c1x = sx + o; c2x = tx - o;
    } else {
      sx = from.x; tx = to.x + to.w;
      const o = ctrlOffset(sx - tx);
      c1x = sx - o; c2x = tx + o;
    }
    c1y = sy; c2y = ty;
  } else {
    sx = fcx + spread; tx = tcx + spread;
    if (dy >= 0) {
      sy = from.y + from.h; ty = to.y;
      const o = ctrlOffset(ty - sy);
      c1y = sy + o; c2y = ty - o;
    } else {
      sy = from.y; ty = to.y + to.h;
      const o = ctrlOffset(sy - ty);
      c1y = sy - o; c2y = ty + o;
    }
    c1x = sx; c2x = tx;
  }
  const d = `M${sx},${sy} C${c1x},${c1y} ${c2x},${c2y} ${tx},${ty}`;
  const lx = 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * tx;
  const ly = 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ty;
  return { d, lx, ly };
}

// Perpendicular offsets for parallel edges sharing the same node pair (either
// direction), so a multi-edge pair fans out instead of stacking on one line.
function edgeSpreads(edges: FlowEdge[]): number[] {
  const groups = new Map<string, number[]>();
  edges.forEach((e, i) => {
    const key = JSON.stringify(e.from < e.to ? [e.from, e.to] : [e.to, e.from]);
    const list = groups.get(key);
    if (list) list.push(i); else groups.set(key, [i]);
  });
  const spreads = new Array<number>(edges.length).fill(0);
  const GAP = 16;
  for (const idxs of groups.values()) {
    if (idxs.length < 2) continue;
    const mid = (idxs.length - 1) / 2;
    idxs.forEach((ei, j) => { spreads[ei] = (j - mid) * GAP; });
  }
  return spreads;
}

function nodeCardHtml(node: FlowNode, pos: NodePos): string {
  const kind = nodeKind(node);
  const cfg = KIND_CONFIG[kind];
  const accent = sanitizeColor(node.color, cfg.color);
  const glow = hexToRgba(accent, 0.35);
  const icon = node.icon ? escapeHtml(node.icon) : cfg.icon;
  const status = node.status ?? "queued";
  const props = (node.props ?? []).slice(0, 3);
  const propsHtml = props.length
    ? `<div class="fc-node__props">${props.map(p => `
        <div class="fc-node__prop">
          <span class="fc-node__prop-k">${escapeHtml(p.key)}</span>
          <span class="fc-node__prop-v">${escapeHtml(p.value)}</span>
        </div>`).join("")}</div>`
    : "";

  return `
    <div class="fc-node fc-node--${kind} fc-node--${status}"
         data-id="${escapeHtml(node.id)}"
         style="left:${pos.x}px;top:${pos.y}px;width:${pos.w}px;min-height:${pos.h}px;--fc-accent:${accent};--fc-glow:${glow};">
      <div class="fc-node__head">
        <span class="fc-node__icon">${icon}</span>
        <span class="fc-node__chip">${cfg.chip}</span>
        <span class="fc-node__status-dot"></span>
      </div>
      <div class="fc-node__name">${escapeHtml(node.label)}</div>
      ${propsHtml}
    </div>`;
}

function edgeSvg(edges: FlowEdge[], positions: Map<string, NodePos>): string {
  const markers = new Map<EdgeKind, string>();
  const paths: string[] = [];
  const labels: string[] = [];
  const spreads = edgeSpreads(edges);

  edges.forEach((e, i) => {
    const from = positions.get(e.from);
    const to = positions.get(e.to);
    if (!from || !to) return;
    const kind: EdgeKind = (e.kind && EDGE_KIND_STYLE[e.kind]) ? e.kind : "request";
    const style = EDGE_KIND_STYLE[kind];
    if (!markers.has(kind)) {
      markers.set(kind, `<marker id="fc-arrow-${kind}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${style.stroke}" opacity="${style.opacity}"/></marker>`);
    }
    const g = edgeGeometry(from, to, spreads[i]);
    paths.push(`<path class="fc-edge fc-edge--${kind}" data-idx="${i}" data-from="${escapeHtml(e.from)}" data-to="${escapeHtml(e.to)}" d="${g.d}" stroke="${style.stroke}" stroke-width="1.5" stroke-dasharray="${style.dash}" opacity="${style.opacity}" fill="none" marker-end="url(#fc-arrow-${kind})"/>`);
    if (e.label) {
      labels.push(`<text class="fc-edge__label" data-idx="${i}" x="${g.lx}" y="${g.ly}" dy="-3" text-anchor="middle">${escapeHtml(e.label)}</text>`);
    }
  });

  return `<defs>${[...markers.values()].join("")}</defs>${paths.join("")}${labels.join("")}`;
}

function walkPath(obj: any, dotPath: string): any {
  if (obj == null || !dotPath) return null;
  const parts = dotPath.split(".");
  let cur = obj;
  for (const p of parts) {
    if (cur == null) return null;
    cur = cur[p];
  }
  return cur ?? null;
}

function extractStatusMap(result: any, statusPath?: string): Record<string, NodeStatus> | null {
  const candidates: any[] = [];
  if (statusPath) {
    candidates.push(walkPath(result, statusPath));
    candidates.push(walkPath(result?.structuredContent, statusPath));
  } else {
    candidates.push(result);
    candidates.push(result?.structuredContent);
  }
  const texts = result?.content?.filter((c: any) => c.type === "text") ?? [];
  for (const t of texts) {
    try {
      const parsed = JSON.parse(t.text);
      candidates.push(statusPath ? walkPath(parsed, statusPath) : parsed);
    } catch { /* skip */ }
  }
  for (const c of candidates) {
    if (c && typeof c === "object" && !Array.isArray(c)) {
      const out: Record<string, NodeStatus> = {};
      let any = false;
      for (const [k, v] of Object.entries(c)) {
        if (typeof v === "string" && (STATUS_CLASSES.includes(`fc-node--${v}`))) {
          out[k] = v as NodeStatus;
          any = true;
        }
      }
      if (any) return out;
    }
  }
  return null;
}

function applyStatusMap(container: HTMLElement, statusMap: Record<string, NodeStatus>) {
  for (const [id, status] of Object.entries(statusMap)) {
    const el = container.querySelector<HTMLElement>(`.fc-node[data-id="${CSS.escape(id)}"]`);
    if (!el) continue;
    for (const cls of STATUS_CLASSES) el.classList.remove(cls);
    el.classList.add(`fc-node--${status}`);
  }
}

function redrawEdges(svg: SVGSVGElement, edges: FlowEdge[], positions: Map<string, NodePos>) {
  const spreads = edgeSpreads(edges);
  edges.forEach((e, i) => {
    const from = positions.get(e.from);
    const to = positions.get(e.to);
    if (!from || !to) return;
    const g = edgeGeometry(from, to, spreads[i]);
    const path = svg.querySelector<SVGPathElement>(`.fc-edge[data-idx="${i}"]`);
    if (path) path.setAttribute("d", g.d);
    if (!e.label) return;
    const labelEl = svg.querySelector<SVGTextElement>(`.fc-edge__label[data-idx="${i}"]`);
    if (!labelEl) return;
    labelEl.setAttribute("x", String(g.lx));
    labelEl.setAttribute("y", String(g.ly));
  });
}

type Tool = "pan" | "select";
interface ViewState {
  scale: number; tx: number; ty: number; userInteracted: boolean; tool: Tool;
  apply?: () => void;        // re-applies the transform (set by wirePanZoom)
  onChange?: () => void;     // fired after every transform change (minimap hook)
}

type Selection = Set<string>;

interface EditCache {
  nodeLabels: Map<string, string>;
  nodeProps: Map<string, Map<string, string>>;
  edgeLabels: Map<string, string>;
  // Original (pre-edit) values, captured once per key, so Reset edits can revert.
  origNodeLabels: Map<string, string>;
  origNodeProps: Map<string, Map<string, string>>;
  origEdgeLabels: Map<string, string>;
}

function newEditCache(): EditCache {
  return {
    nodeLabels: new Map(), nodeProps: new Map(), edgeLabels: new Map(),
    origNodeLabels: new Map(), origNodeProps: new Map(), origEdgeLabels: new Map(),
  };
}

function editCacheEmpty(e: EditCache): boolean {
  return e.nodeLabels.size === 0 && e.nodeProps.size === 0 && e.edgeLabels.size === 0;
}

function edgeKey(e: FlowEdge): string { return JSON.stringify([e.from, e.to]); }

function applyEdits(payload: FlowchartData, edits: EditCache): void {
  for (const node of payload.nodes) {
    const newLabel = edits.nodeLabels.get(node.id);
    if (newLabel !== undefined) node.label = newLabel;
    const propEdits = edits.nodeProps.get(node.id);
    if (propEdits && node.props) {
      for (const p of node.props) {
        const v = propEdits.get(p.key);
        if (v !== undefined) p.value = v;
      }
    }
  }
  for (const edge of payload.edges) {
    const newLabel = edits.edgeLabels.get(edgeKey(edge));
    if (newLabel !== undefined) edge.label = newLabel;
  }
}

function resetEdits(payload: FlowchartData, edits: EditCache): void {
  for (const node of payload.nodes) {
    const orig = edits.origNodeLabels.get(node.id);
    if (orig !== undefined) node.label = orig;
    const origProps = edits.origNodeProps.get(node.id);
    if (origProps && node.props) {
      for (const p of node.props) {
        const v = origProps.get(p.key);
        if (v !== undefined) p.value = v;
      }
    }
  }
  for (const edge of payload.edges) {
    const orig = edits.origEdgeLabels.get(edgeKey(edge));
    if (orig !== undefined) edge.label = orig;
  }
  edits.nodeLabels.clear(); edits.nodeProps.clear(); edits.edgeLabels.clear();
  edits.origNodeLabels.clear(); edits.origNodeProps.clear(); edits.origEdgeLabels.clear();
}

function syncSelectionUI(container: HTMLElement, selection: Selection): void {
  container.querySelectorAll<HTMLElement>(".fc-node").forEach((el) => {
    el.classList.toggle("fc-node--selected", selection.has(el.dataset.id!));
  });
}

function selectGraphRelated(rootId: string, edges: FlowEdge[], direction: "up" | "down" | "both"): Set<string> {
  const adj = new Map<string, string[]>();
  const radj = new Map<string, string[]>();
  for (const e of edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from)!.push(e.to);
    if (!radj.has(e.to)) radj.set(e.to, []);
    radj.get(e.to)!.push(e.from);
  }
  const result = new Set<string>([rootId]);
  const queue: string[] = [rootId];
  while (queue.length) {
    const id = queue.shift()!;
    const nexts: string[] = [];
    if (direction === "down" || direction === "both") nexts.push(...(adj.get(id) ?? []));
    if (direction === "up" || direction === "both") nexts.push(...(radj.get(id) ?? []));
    for (const n of nexts) {
      if (!result.has(n)) {
        result.add(n);
        queue.push(n);
      }
    }
  }
  return result;
}

function startInlineEdit(
  el: HTMLElement,
  currentValue: string,
  onCommit: (next: string) => void,
): void {
  try {
    el.contentEditable = "plaintext-only";
    if (el.contentEditable !== "plaintext-only") el.contentEditable = "true";
  } catch {
    el.contentEditable = "true";
  }
  el.textContent = currentValue;
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);

  let resolved = false;

  const cleanup = () => {
    el.contentEditable = "false";
    el.removeEventListener("keydown", onKey);
    el.removeEventListener("blur", onBlur);
  };

  const commit = () => {
    if (resolved) return;
    resolved = true;
    const next = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    cleanup();
    if (next && next !== currentValue) onCommit(next);
    else el.textContent = currentValue;
  };

  const cancel = () => {
    if (resolved) return;
    resolved = true;
    el.textContent = currentValue;
    cleanup();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    }
  };
  const onBlur = () => commit();

  el.addEventListener("keydown", onKey);
  el.addEventListener("blur", onBlur);
}

interface MenuItem { label: string; hint?: string; disabled?: boolean; onClick?: () => void; separator?: boolean; }
interface MenuState { el: HTMLElement | null; cleanup: (() => void) | null; }

function createMenuController(): { show: (x: number, y: number, items: MenuItem[]) => void; close: () => void; isOpen: () => boolean; } {
  const state: MenuState = { el: null, cleanup: null };

  const close = () => {
    if (state.el) { state.el.remove(); state.el = null; }
    if (state.cleanup) { state.cleanup(); state.cleanup = null; }
  };

  const show = (x: number, y: number, items: MenuItem[]) => {
    close();
    const menu = document.createElement("div");
    menu.className = "fc-menu";
    for (const it of items) {
      if (it.separator) {
        const sep = document.createElement("div");
        sep.className = "fc-menu__sep";
        menu.appendChild(sep);
        continue;
      }
      const row = document.createElement("div");
      row.className = "fc-menu__item" + (it.disabled ? " fc-menu__item--disabled" : "");
      row.textContent = it.label;
      if (it.hint) {
        const hint = document.createElement("span");
        hint.className = "fc-menu__hint";
        hint.textContent = it.hint;
        row.appendChild(hint);
      }
      if (!it.disabled && it.onClick) {
        const handler = it.onClick;
        row.addEventListener("click", (ev) => {
          ev.stopPropagation();
          handler();
          close();
        });
      }
      menu.appendChild(row);
    }
    document.body.appendChild(menu);
    const r = menu.getBoundingClientRect();
    const px = Math.min(x, window.innerWidth - r.width - 8);
    const py = Math.min(y, window.innerHeight - r.height - 8);
    menu.style.left = `${Math.max(8, px)}px`;
    menu.style.top = `${Math.max(8, py)}px`;

    const onDocClick = (e: Event) => {
      if (menu && !menu.contains(e.target as Node)) close();
    };
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    state.el = menu;
    state.cleanup = () => {
      document.removeEventListener("click", onDocClick, true);
      document.removeEventListener("keydown", onDocKey, true);
    };
    setTimeout(() => {
      document.addEventListener("click", onDocClick, true);
      document.addEventListener("keydown", onDocKey, true);
    }, 0);
  };

  return { show, close, isOpen: () => !!state.el };
}

function wirePanZoom(card: HTMLElement, viewport: HTMLElement, canvas: HTMLElement, canvasW: number, canvasH: number): ViewState {
  const state: ViewState = { scale: 1, tx: 0, ty: 0, userInteracted: false, tool: "pan" };
  const infoEl = card.querySelector<HTMLElement>(".fc-ctrl--info");
  const toolBtn = card.querySelector<HTMLElement>(".fc-ctrl--tool");

  const HAND_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 11V6a2 2 0 0 0-4 0v5"/><path d="M14 10V4a2 2 0 1 0-4 0v6"/><path d="M10 10.5V6a2 2 0 1 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/></svg>`;
  const SELECT_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3h4"/><path d="M3 9v4"/><path d="M3 17v4h4"/><path d="M11 21h4"/><path d="M17 3h4v4"/><path d="M21 11v4"/><path d="M21 17v4h-4"/></svg>`;

  const setTool = (t: Tool) => {
    state.tool = t;
    if (toolBtn) {
      toolBtn.innerHTML = t === "pan" ? HAND_SVG : SELECT_SVG;
      toolBtn.title = t === "pan" ? "Pan tool (click for Select)" : "Select tool (click for Pan)";
    }
    viewport.classList.toggle("fc-viewport--select-tool", t === "select");
  };
  setTool("pan");
  toolBtn?.addEventListener("click", () => setTool(state.tool === "pan" ? "select" : "pan"));

  const apply = () => {
    canvas.style.transform = `translate(${state.tx}px, ${state.ty}px) scale(${state.scale})`;
    if (infoEl) infoEl.textContent = `${Math.round(state.scale * 100)}%`;
    state.onChange?.();
  };
  state.apply = apply;

  const fitToViewport = (markInteraction: boolean) => {
    const r = viewport.getBoundingClientRect();
    if (r.width < 50 || r.height < 50) return;
    const pad = 24;
    const sx = (r.width - pad * 2) / canvasW;
    const sy = (r.height - pad * 2) / canvasH;
    state.scale = Math.max(0.05, Math.min(1.5, sx, sy));
    state.tx = (r.width - canvasW * state.scale) / 2;
    state.ty = Math.max(pad, (r.height - canvasH * state.scale) / 2);
    if (markInteraction) state.userInteracted = true;
    apply();
  };

  const reset100 = () => {
    state.scale = 1;
    const r = viewport.getBoundingClientRect();
    state.tx = Math.max(24, (r.width - canvasW) / 2);
    state.ty = 24;
    state.userInteracted = true;
    apply();
  };

  // Initial fit (two rAFs so layout settles)
  requestAnimationFrame(() => requestAnimationFrame(() => fitToViewport(false)));

  // Re-fit on viewport resize if user hasn't manually positioned
  const ro = new ResizeObserver(() => {
    if (!state.userInteracted) fitToViewport(false);
  });
  ro.observe(viewport);

  // Wheel zoom centered on cursor
  viewport.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = viewport.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const cx = (px - state.tx) / state.scale;
    const cy = (py - state.ty) / state.scale;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    state.scale = Math.max(0.1, Math.min(3, state.scale * factor));
    state.tx = px - cx * state.scale;
    state.ty = py - cy * state.scale;
    state.userInteracted = true;
    apply();
  }, { passive: false });

  // Drag background to pan (nodes/controls intercept earlier; shift or Select tool = marquee)
  let panning: { sx: number; sy: number; tx: number; ty: number } | null = null;
  viewport.addEventListener("pointerdown", (e) => {
    if (e.shiftKey || state.tool === "select") return;
    const tgt = e.target as HTMLElement;
    if (tgt.closest(".fc-node") || tgt.closest(".fc-controls") || tgt.closest(".fc-edge") || tgt.closest(".fc-sidebar") || tgt.closest(".fc-minimap") || tgt.closest(".fc-playback")) return;
    panning = { sx: e.clientX, sy: e.clientY, tx: state.tx, ty: state.ty };
    viewport.setPointerCapture(e.pointerId);
    viewport.classList.add("fc-viewport--panning");
  });
  viewport.addEventListener("pointermove", (e) => {
    if (!panning) return;
    state.tx = panning.tx + (e.clientX - panning.sx);
    state.ty = panning.ty + (e.clientY - panning.sy);
    state.userInteracted = true;
    apply();
  });
  viewport.addEventListener("pointerup", (e) => {
    if (!panning) return;
    viewport.releasePointerCapture(e.pointerId);
    viewport.classList.remove("fc-viewport--panning");
    panning = null;
  });

  card.querySelector(".fc-ctrl--fit")?.addEventListener("click", () => fitToViewport(true));
  card.querySelector(".fc-ctrl--reset")?.addEventListener("click", reset100);

  return state;
}

function wireDrag(container: HTMLElement, positions: Map<string, NodePos>, pinned: Map<string, { x: number; y: number }>, edges: FlowEdge[], viewState: ViewState, selection: Selection) {
  const svg = container.querySelector<SVGSVGElement>(".fc-edges");
  if (!svg) return;

  let active: { primaryEl: HTMLElement; primaryId: string; group: Map<string, { startX: number; startY: number; el: HTMLElement }>; startCursorX: number; startCursorY: number; moved: boolean } | null = null;

  const endDrag = (el: HTMLElement, commit: boolean) => {
    if (!active || active.primaryEl !== el) return;
    for (const [gid, info] of active.group) {
      info.el.classList.remove("fc-node--dragging");
      if (commit && active.moved) {
        const gpos = positions.get(gid);
        if (gpos) pinned.set(gid, { x: gpos.x, y: gpos.y });
      }
    }
    if (commit && active.moved) {
      el.dataset.dragged = "1";
      setTimeout(() => { delete el.dataset.dragged; }, 0);
    }
    active = null;
  };

  container.querySelectorAll<HTMLElement>(".fc-node").forEach((el) => {
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const id = el.dataset.id!;
      const pos = positions.get(id);
      if (!pos) return;

      const ids = selection.has(id) && selection.size > 1
        ? Array.from(selection)
        : [id];

      const group = new Map<string, { startX: number; startY: number; el: HTMLElement }>();
      for (const gid of ids) {
        const gpos = positions.get(gid);
        const gel = container.querySelector<HTMLElement>(`.fc-node[data-id="${CSS.escape(gid)}"]`);
        if (gpos && gel) {
          group.set(gid, { startX: gpos.x, startY: gpos.y, el: gel });
          gel.classList.add("fc-node--dragging");
        }
      }

      active = {
        primaryEl: el,
        primaryId: id,
        group,
        startCursorX: e.clientX,
        startCursorY: e.clientY,
        moved: false,
      };
      el.setPointerCapture(e.pointerId);
    });

    el.addEventListener("pointermove", (e) => {
      if (!active || active.primaryEl !== el) return;
      const dx = (e.clientX - active.startCursorX) / viewState.scale;
      const dy = (e.clientY - active.startCursorY) / viewState.scale;
      if (Math.abs(dx) + Math.abs(dy) > 2) active.moved = true;
      for (const [gid, info] of active.group) {
        const newX = info.startX + dx;
        const newY = info.startY + dy;
        const gpos = positions.get(gid);
        if (!gpos) continue;
        gpos.x = newX;
        gpos.y = newY;
        info.el.style.left = `${newX}px`;
        info.el.style.top = `${newY}px`;
      }
      redrawEdges(svg, edges, positions);
      (container as HTMLElement & { __fcMinimapSync?: () => void }).__fcMinimapSync?.();
    });

    el.addEventListener("pointerup", (e) => {
      try { el.releasePointerCapture(e.pointerId); } catch { /* ignored */ }
      endDrag(el, true);
    });
    el.addEventListener("pointercancel", (e) => {
      try { el.releasePointerCapture(e.pointerId); } catch { /* ignored */ }
      endDrag(el, false);
    });
  });
}

function wireMarquee(container: HTMLElement, viewport: HTMLElement, positions: Map<string, NodePos>, viewState: ViewState, selection: Selection, teardowns: Array<() => void>) {
  let activeCtrl: AbortController | null = null;
  let activeMarquee: HTMLElement | null = null;

  viewport.addEventListener("pointerdown", (e) => {
    if (!e.shiftKey && viewState.tool !== "select") return;
    const tgt = e.target as HTMLElement;
    if (tgt.closest(".fc-node") || tgt.closest(".fc-controls") || tgt.closest(".fc-sidebar") || tgt.closest(".fc-minimap") || tgt.closest(".fc-playback")) return;
    e.preventDefault();
    e.stopPropagation();

    const vRect = viewport.getBoundingClientRect();
    const startX = e.clientX - vRect.left;
    const startY = e.clientY - vRect.top;

    const marquee = document.createElement("div");
    marquee.className = "fc-marquee";
    marquee.style.left = `${startX}px`;
    marquee.style.top = `${startY}px`;
    marquee.style.width = "0";
    marquee.style.height = "0";
    viewport.appendChild(marquee);
    activeMarquee = marquee;

    activeCtrl = new AbortController();
    const signal = activeCtrl.signal;

    document.addEventListener("pointermove", (ev: PointerEvent) => {
      const cx = ev.clientX - vRect.left;
      const cy = ev.clientY - vRect.top;
      const left = Math.min(startX, cx);
      const top = Math.min(startY, cy);
      const w = Math.abs(cx - startX);
      const h = Math.abs(cy - startY);
      marquee.style.left = `${left}px`;
      marquee.style.top = `${top}px`;
      marquee.style.width = `${w}px`;
      marquee.style.height = `${h}px`;
    }, { signal });

    document.addEventListener("pointerup", () => {
      const mLeft = parseFloat(marquee.style.left);
      const mTop = parseFloat(marquee.style.top);
      const mW = parseFloat(marquee.style.width);
      const mH = parseFloat(marquee.style.height);
      marquee.remove();
      activeMarquee = null;

      const x1 = (mLeft - viewState.tx) / viewState.scale;
      const y1 = (mTop - viewState.ty) / viewState.scale;
      const x2 = (mLeft + mW - viewState.tx) / viewState.scale;
      const y2 = (mTop + mH - viewState.ty) / viewState.scale;

      for (const [id, p] of positions) {
        if (p.x + p.w >= x1 && p.x <= x2 && p.y + p.h >= y1 && p.y <= y2) {
          selection.add(id);
        }
      }
      syncSelectionUI(container, selection);
      activeCtrl?.abort();
      activeCtrl = null;
    }, { signal });
  });

  teardowns.push(() => {
    activeCtrl?.abort();
    activeCtrl = null;
    activeMarquee?.remove();
    activeMarquee = null;
  });
}

function wireShiftClick(container: HTMLElement, selection: Selection) {
  container.querySelectorAll<HTMLElement>(".fc-node").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (!e.shiftKey) return;
      e.preventDefault();
      e.stopPropagation();
      const id = el.dataset.id!;
      if (selection.has(id)) selection.delete(id);
      else selection.add(id);
      syncSelectionUI(container, selection);
    }, true);
  });
}

function wireEscClearSelection(container: HTMLElement, selection: Selection, menuCtrl: { isOpen: () => boolean }, teardowns: Array<() => void>) {
  const ctrl = new AbortController();
  document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    if (selection.size === 0) return;
    if (menuCtrl.isOpen()) return;
    selection.clear();
    syncSelectionUI(container, selection);
  }, { signal: ctrl.signal });
  teardowns.push(() => ctrl.abort());
}

function commitNodeLabel(payload: FlowchartData, edits: EditCache, nodeId: string, oldLabel: string, newLabel: string): void {
  const node = payload.nodes.find(n => n.id === nodeId);
  if (!node) return;
  if (!edits.origNodeLabels.has(nodeId)) edits.origNodeLabels.set(nodeId, oldLabel);
  node.label = newLabel;
  edits.nodeLabels.set(nodeId, newLabel);
  sendClickMessage(`[Flowchart Edit] "${payload.title}" - renamed node "${oldLabel}" to "${newLabel}"`);
}

function commitPropValue(payload: FlowchartData, edits: EditCache, nodeId: string, propKey: string, oldVal: string, newVal: string): void {
  const node = payload.nodes.find(n => n.id === nodeId);
  if (!node || !node.props) return;
  const prop = node.props.find(p => p.key === propKey);
  if (!prop) return;
  prop.value = newVal;
  let propMap = edits.nodeProps.get(nodeId);
  if (!propMap) {
    propMap = new Map<string, string>();
    edits.nodeProps.set(nodeId, propMap);
  }
  propMap.set(propKey, newVal);
  let origMap = edits.origNodeProps.get(nodeId);
  if (!origMap) {
    origMap = new Map<string, string>();
    edits.origNodeProps.set(nodeId, origMap);
  }
  if (!origMap.has(propKey)) origMap.set(propKey, oldVal);
  sendClickMessage(`[Flowchart Edit] "${payload.title}" - ${node.label}.${propKey}: "${oldVal}" -> "${newVal}"`);
}

function commitEdgeLabel(payload: FlowchartData, edits: EditCache, edgeIdx: number, oldLabel: string | undefined, newLabel: string): void {
  const edge = payload.edges[edgeIdx];
  if (!edge) return;
  const k = edgeKey(edge);
  if (!edits.origEdgeLabels.has(k)) edits.origEdgeLabels.set(k, oldLabel ?? "");
  edge.label = newLabel;
  edits.edgeLabels.set(k, newLabel);
  const from = payload.nodes.find(n => n.id === edge.from)?.label ?? edge.from;
  const to = payload.nodes.find(n => n.id === edge.to)?.label ?? edge.to;
  sendClickMessage(`[Flowchart Edit] "${payload.title}" - edge ${from} -> ${to} label: "${oldLabel ?? ""}" -> "${newLabel}"`);
}

function wireContextMenus(container: HTMLElement, payload: FlowchartData, positions: Map<string, NodePos>, selection: Selection, edges: FlowEdge[], menuCtrl: { show: (x: number, y: number, items: MenuItem[]) => void; close: () => void; isOpen: () => boolean }, edits: EditCache) {
  container.querySelectorAll<HTMLElement>(".fc-node").forEach((el) => {
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = el.dataset.id!;
      const node = payload.nodes.find(n => n.id === id);
      if (!node) return;
      const nameEl = el.querySelector<HTMLElement>(".fc-node__name");
      const propEls = el.querySelectorAll<HTMLElement>(".fc-node__prop");
      const hasProps = (node.props ?? []).length > 0;
      const inSel = selection.has(id);

      const items: MenuItem[] = [
        {
          label: "Edit label",
          hint: "Enter",
          onClick: () => {
            if (!nameEl) return;
            startInlineEdit(nameEl, node.label, (newLabel) => {
              commitNodeLabel(payload, edits, id, node.label, newLabel);
            });
          },
        },
      ];

      if (hasProps) {
        items.push({ separator: true });
        (node.props ?? []).slice(0, 3).forEach((p, i) => {
          items.push({
            label: `Edit "${p.key}" value`,
            onClick: () => {
              const propEl = propEls[i];
              const valEl = propEl?.querySelector<HTMLElement>(".fc-node__prop-v");
              if (!valEl) return;
              startInlineEdit(valEl, p.value, (newVal) => {
                commitPropValue(payload, edits, id, p.key, p.value, newVal);
              });
            },
          });
        });
      }

      items.push({ separator: true });
      items.push({
        label: inSel ? "Remove from selection" : "Add to selection",
        hint: "Shift+Click",
        onClick: () => {
          if (inSel) selection.delete(id);
          else selection.add(id);
          syncSelectionUI(container, selection);
        },
      });
      items.push({
        label: "Select downstream",
        onClick: () => {
          const reached = selectGraphRelated(id, edges, "down");
          reached.forEach(r => selection.add(r));
          syncSelectionUI(container, selection);
        },
      });
      items.push({
        label: "Select upstream",
        onClick: () => {
          const reached = selectGraphRelated(id, edges, "up");
          reached.forEach(r => selection.add(r));
          syncSelectionUI(container, selection);
        },
      });
      items.push({
        label: "Select connected",
        onClick: () => {
          const reached = selectGraphRelated(id, edges, "both");
          reached.forEach(r => selection.add(r));
          syncSelectionUI(container, selection);
        },
      });
      items.push({ separator: true });
      items.push({
        label: "Clear selection",
        hint: "Esc",
        disabled: selection.size === 0,
        onClick: () => {
          selection.clear();
          syncSelectionUI(container, selection);
        },
      });

      menuCtrl.show(e.clientX, e.clientY, items);
    });
  });

  const svg = container.querySelector<SVGSVGElement>(".fc-edges");
  svg?.addEventListener("contextmenu", (e) => {
    const tgt = e.target as Element;
    const path = tgt.closest(".fc-edge") as SVGPathElement | null;
    if (!path) return;
    e.preventDefault();
    e.stopPropagation();
    const idx = parseInt(path.dataset.idx ?? "-1", 10);
    if (idx < 0) return;
    const edge = payload.edges[idx];
    if (!edge) return;

    const items: MenuItem[] = [
      {
        label: edge.label ? "Edit label" : "Add label",
        onClick: () => {
          let labelEl = svg.querySelector<SVGTextElement>(`.fc-edge__label[data-idx="${idx}"]`);
          if (!labelEl) {
            const from = positions.get(edge.from);
            const to = positions.get(edge.to);
            if (!from || !to) return;
            const xmlns = "http://www.w3.org/2000/svg";
            const newLabel = document.createElementNS(xmlns, "text");
            newLabel.setAttribute("class", "fc-edge__label");
            newLabel.setAttribute("data-idx", String(idx));
            newLabel.setAttribute("dy", "-3");
            newLabel.setAttribute("text-anchor", "middle");
            const g = edgeGeometry(from, to, edgeSpreads(edges)[idx]);
            newLabel.setAttribute("x", String(g.lx));
            newLabel.setAttribute("y", String(g.ly));
            newLabel.textContent = edge.label ?? "label";
            svg.appendChild(newLabel);
            labelEl = newLabel;
          }
          const oldLabel = labelEl.textContent ?? "";
          const editor = labelEl as unknown as HTMLElement;
          editor.classList.add("fc-edge__label--editing");
          startInlineEdit(editor, oldLabel || "label", (newVal) => {
            editor.classList.remove("fc-edge__label--editing");
            commitEdgeLabel(payload, edits, idx, edge.label, newVal);
          });
        },
      },
    ];

    menuCtrl.show((e as MouseEvent).clientX, (e as MouseEvent).clientY, items);
  });
}

function wireAILayoutButton(card: HTMLElement, payload: FlowchartData, containerAny: { __fcPinned?: Map<string, { x: number; y: number }> }): void {
  card.querySelector(".fc-ctrl--ai")?.addEventListener("click", () => {
    containerAny.__fcPinned = new Map();
    const n = payload.nodes.length;
    const m = payload.edges.length;
    const altDir = payload.direction === "LR" ? "TB (top-bottom)" : "LR (left-right)";
    sendClickMessage(`[Flowchart] "${payload.title}" - Rebalance this ${n}-node, ${m}-edge layout. Try direction ${altDir} or restructure to fill horizontal space. Call render_flowchart with the optimized arrangement.`);
  });
}

// Build the full render_flowchart args from current live state: edits are
// already folded into payload (applyEdits ran at render), positions carry the
// live drag coordinates. This is what makes a user's layout + edits survive
// across sessions: the AI re-renders from these exact args.
function buildSyncArgs(payload: FlowchartData, positions: Map<string, NodePos>): Record<string, unknown> {
  return {
    title: payload.title,
    subtitle: payload.subtitle,
    direction: payload.direction === "LR" ? "LR" : "TB",
    nodes: payload.nodes.map((n) => {
      const p = positions.get(n.id);
      const out: Record<string, unknown> = { id: n.id, label: n.label };
      if (n.kind) out.kind = n.kind;
      if (n.status) out.status = n.status;
      if (n.props && n.props.length) out.props = n.props;
      if (n.color) out.color = n.color;
      if (n.icon) out.icon = n.icon;
      if (p) { out.x = Math.round(p.x); out.y = Math.round(p.y); }
      return out;
    }),
    edges: payload.edges.map((e) => {
      const out: Record<string, unknown> = { from: e.from, to: e.to };
      if (e.label) out.label = e.label;
      if (e.kind) out.kind = e.kind;
      return out;
    }),
  };
}

function wireSyncButton(card: HTMLElement, payload: FlowchartData, positions: Map<string, NodePos>): void {
  card.querySelector(".fc-ctrl--sync")?.addEventListener("click", () => {
    const args = buildSyncArgs(payload, positions);
    const json = JSON.stringify(args, null, 2);
    const message = `[Flowchart Sync] "${payload.title}" - this is my current layout and edits (node positions, renames, labels included). Save it: call render_flowchart with these exact args so it persists.\n\n\`\`\`json\n${json}\n\`\`\``;

    if (isStandaloneMode()) {
      navigator.clipboard?.writeText(message)
        .then(() => showToast("Flowchart state copied - paste into your AI chat to save"))
        .catch(() => showToast("Clipboard blocked - select text manually", true));
      return;
    }

    const app = getAppInstance();
    if (!app) { showToast("Not connected to chat", true); return; }
    app.sendMessage({ role: "user", content: [{ type: "text", text: message }] })
      .then(() => showToast("Synced to chat - ask the AI to save it"))
      .catch((e: unknown) => { console.warn("Sync failed:", e); showToast("Sync failed", true); });
  });
}

function wireDirectionToggle(card: HTMLElement, payload: FlowchartData, containerAny: { __fcPinned?: Map<string, { x: number; y: number }> }, rerender: () => void): void {
  card.querySelector(".fc-ctrl--dir")?.addEventListener("click", () => {
    payload.direction = payload.direction === "LR" ? "TB" : "LR";
    // Old pins were for the old axis; clear so the new direction lays out cleanly.
    containerAny.__fcPinned = new Map();
    rerender();
  });
}

function wireHoverHighlight(container: HTMLElement): void {
  const canvas = container.querySelector<HTMLElement>(".fc-canvas");
  if (!canvas) return;
  container.querySelectorAll<HTMLElement>(".fc-node").forEach((el) => {
    el.addEventListener("mouseenter", () => {
      if (el.classList.contains("fc-node--dragging")) return;
      const id = el.dataset.id!;
      canvas.classList.add("fc-hovering");
      el.classList.add("fc-node--hi");
      container.querySelectorAll<SVGPathElement>(".fc-edge").forEach((p) => {
        if (p.dataset.from === id || p.dataset.to === id) {
          p.classList.add("fc-edge--hi");
          const other = p.dataset.from === id ? p.dataset.to : p.dataset.from;
          if (other) container.querySelector<HTMLElement>(`.fc-node[data-id="${CSS.escape(other)}"]`)?.classList.add("fc-node--hi");
        }
      });
    });
    el.addEventListener("mouseleave", () => {
      canvas.classList.remove("fc-hovering");
      container.querySelectorAll<HTMLElement>(".fc-node--hi").forEach((n) => n.classList.remove("fc-node--hi"));
      container.querySelectorAll<SVGPathElement>(".fc-edge--hi").forEach((p) => p.classList.remove("fc-edge--hi"));
    });
  });
}

function topoOrder(nodes: FlowNode[], edges: FlowEdge[]): FlowNode[] {
  const ids = new Set(nodes.map(n => n.id));
  const indeg = new Map<string, number>(nodes.map(n => [n.id, 0]));
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (e.from === e.to || !ids.has(e.from) || !ids.has(e.to)) continue;
    adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }
  const queue = nodes.filter(n => (indeg.get(n.id) ?? 0) === 0).map(n => n.id);
  const order: string[] = [];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    order.push(id);
    for (const nx of (adj.get(id) ?? [])) {
      indeg.set(nx, (indeg.get(nx) ?? 1) - 1);
      if ((indeg.get(nx) ?? 0) <= 0) queue.push(nx);
    }
  }
  for (const n of nodes) if (!seen.has(n.id)) order.push(n.id); // cycle remnants
  const byId = new Map(nodes.map(n => [n.id, n]));
  return order.map(id => byId.get(id)!).filter(Boolean);
}

function centerOnNode(container: HTMLElement, viewport: HTMLElement, positions: Map<string, NodePos>, viewState: ViewState, id: string): void {
  const p = positions.get(id);
  if (!p) return;
  // Bump to a readable zoom so the focus is always a visible movement, even
  // when the whole graph already fits in view.
  viewState.scale = Math.min(2, Math.max(viewState.scale, 0.9));
  const rv = viewport.getBoundingClientRect();
  const cx = p.x + p.w / 2;
  const cy = p.y + p.h / 2;
  viewState.tx = rv.width / 2 - cx * viewState.scale;
  viewState.ty = rv.height / 2 - cy * viewState.scale;
  viewState.userInteracted = true;
  viewState.apply?.();
  const el = container.querySelector<HTMLElement>(`.fc-node[data-id="${CSS.escape(id)}"]`);
  if (el) {
    el.classList.remove("fc-node--flash");
    void el.offsetWidth; // restart the animation if re-clicked
    el.classList.add("fc-node--flash");
    setTimeout(() => el.classList.remove("fc-node--flash"), 900);
  }
}

function wirePlayback(card: HTMLElement, container: HTMLElement, viewport: HTMLElement, payload: FlowchartData, teardowns: Array<() => void>): void {
  const playBtnEl = card.querySelector<HTMLElement>(".fc-ctrl--play");
  const ordered = topoOrder(payload.nodes, payload.edges);
  // Live polling owns statuses; a tiny graph has nothing to step through.
  if (payload.pollTool || ordered.length < 2) {
    if (playBtnEl) playBtnEl.style.display = "none";
    return;
  }

  // Steps: explicit author-provided sequence, or derived progressive reveal.
  let steps: Array<Record<string, NodeStatus>>;
  if (payload.steps && payload.steps.length) {
    steps = payload.steps;
  } else {
    steps = [];
    for (let i = 0; i < ordered.length; i++) {
      const snap: Record<string, NodeStatus> = {};
      ordered.forEach((n, j) => { snap[n.id] = j < i ? "done" : j === i ? "running" : "queued"; });
      steps.push(snap);
    }
    const fin: Record<string, NodeStatus> = {};
    ordered.forEach((n) => { fin[n.id] = "done"; });
    steps.push(fin);
  }

  const baseline: Record<string, NodeStatus> = {};
  payload.nodes.forEach((n) => { baseline[n.id] = n.status ?? "queued"; });

  const bar = document.createElement("div");
  bar.className = "fc-playback";
  bar.innerHTML = `
    <button class="fc-pb fc-pb--reset" title="Reset" aria-label="Reset"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg></button>
    <button class="fc-pb fc-pb--toggle" title="Play" aria-label="Play"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg></button>
    <button class="fc-pb fc-pb--step" title="Step forward" aria-label="Step"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="5 4 15 12 5 20 5 4"/><rect x="17" y="4" width="2" height="16"/></svg></button>
    <span class="fc-pb__count">0 / ${steps.length}</span>`;
  viewport.appendChild(bar);

  const toggleEl = bar.querySelector<HTMLElement>(".fc-pb--toggle")!;
  const countEl = bar.querySelector<HTMLElement>(".fc-pb__count")!;
  const PLAY_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg>`;
  const PAUSE_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>`;

  let idx = -1;
  let playing = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const interval = Math.max((payload.interval ?? 1) * 1000, 600);

  const lightIncoming = (snap: Record<string, NodeStatus>, prev: Record<string, NodeStatus> | null) => {
    container.querySelectorAll<SVGPathElement>(".fc-edge--active").forEach((p) => p.classList.remove("fc-edge--active"));
    const running = new Set(Object.keys(snap).filter((id) => snap[id] === "running" && (!prev || prev[id] !== "running")));
    if (!running.size) return;
    container.querySelectorAll<SVGPathElement>(".fc-edge").forEach((p) => {
      if (p.dataset.to && running.has(p.dataset.to)) p.classList.add("fc-edge--active");
    });
  };

  const applyStep = (i: number) => {
    const snap = steps[i];
    const prev = i > 0 ? steps[i - 1] : null;
    applyStatusMap(container, snap);
    lightIncoming(snap, prev);
    countEl.textContent = `${i + 1} / ${steps.length}`;
  };

  const stop = () => {
    playing = false;
    toggleEl.innerHTML = PLAY_SVG;
    toggleEl.title = "Play";
    if (timer) { clearTimeout(timer); timer = null; }
  };

  const schedule = () => {
    timer = setTimeout(() => {
      if (idx >= steps.length - 1) { stop(); return; }
      idx++;
      applyStep(idx);
      schedule();
    }, interval);
  };

  const play = () => {
    if (idx >= steps.length - 1) { idx = -1; } // replay from start
    playing = true;
    toggleEl.innerHTML = PAUSE_SVG;
    toggleEl.title = "Pause";
    if (idx < 0) { idx = 0; applyStep(idx); }
    schedule();
  };

  const reset = () => {
    stop();
    idx = -1;
    applyStatusMap(container, baseline);
    container.querySelectorAll<SVGPathElement>(".fc-edge--active").forEach((p) => p.classList.remove("fc-edge--active"));
    countEl.textContent = `0 / ${steps.length}`;
  };

  toggleEl.addEventListener("click", () => { if (playing) stop(); else play(); });
  bar.querySelector(".fc-pb--step")?.addEventListener("click", () => {
    stop();
    if (idx < steps.length - 1) { idx++; applyStep(idx); }
  });
  bar.querySelector(".fc-pb--reset")?.addEventListener("click", reset);

  const playBtn = card.querySelector<HTMLElement>(".fc-ctrl--play");
  playBtn?.addEventListener("click", () => {
    const open = bar.classList.toggle("fc-playback--open");
    playBtn.classList.toggle("fc-ctrl--active", open);
    if (open) { reset(); play(); } else { reset(); }
  });

  teardowns.push(() => { stop(); bar.remove(); });
}

function wireSidebar(card: HTMLElement, container: HTMLElement, viewport: HTMLElement, payload: FlowchartData, positions: Map<string, NodePos>, viewState: ViewState, selection: Selection, teardowns: Array<() => void>): void {
  const ordered = topoOrder(payload.nodes, payload.edges);
  const rowsHtml = ordered.map((n) => {
    const kind = nodeKind(n);
    const status = n.status ?? "queued";
    return `<div class="fc-sidebar__row" data-id="${escapeHtml(n.id)}" title="${escapeHtml(n.label)}">
      <span class="fc-sidebar__dot fc-sidebar__dot--${status}"></span>
      <span class="fc-sidebar__chip">${KIND_CONFIG[kind].chip}</span>
      <span class="fc-sidebar__label">${escapeHtml(n.label)}</span>
    </div>`;
  }).join("");

  const panel = document.createElement("div");
  panel.className = "fc-sidebar";
  panel.innerHTML = `<div class="fc-sidebar__head">Nodes (${ordered.length})</div><div class="fc-sidebar__list">${rowsHtml}</div>`;
  viewport.appendChild(panel);

  panel.querySelectorAll<HTMLElement>(".fc-sidebar__row").forEach((row) => {
    row.addEventListener("click", () => {
      const id = row.dataset.id!;
      panel.querySelectorAll(".fc-sidebar__row--active").forEach((r) => r.classList.remove("fc-sidebar__row--active"));
      row.classList.add("fc-sidebar__row--active");
      selection.clear();
      selection.add(id);
      syncSelectionUI(container, selection);
      centerOnNode(container, viewport, positions, viewState, id);
    });
  });

  const toggleBtn = card.querySelector<HTMLElement>(".fc-ctrl--list");
  const onToggle = () => {
    const open = panel.classList.toggle("fc-sidebar--open");
    toggleBtn?.classList.toggle("fc-ctrl--active", open);
  };
  toggleBtn?.addEventListener("click", onToggle);

  teardowns.push(() => panel.remove());
}

function wireMinimap(container: HTMLElement, viewport: HTMLElement, payload: FlowchartData, canvasW: number, canvasH: number, positions: Map<string, NodePos>, viewState: ViewState, teardowns: Array<() => void>): void {
  if (canvasW <= 0 || canvasH <= 0) return;
  const MM_MAX = 210;
  const scale = Math.min(MM_MAX / canvasW, MM_MAX / canvasH, 0.5);
  const mmW = Math.max(60, Math.round(canvasW * scale));
  const mmH = Math.max(44, Math.round(canvasH * scale));
  const xmlns = "http://www.w3.org/2000/svg";

  const colorById = new Map(payload.nodes.map(n => [n.id, sanitizeColor(n.color, KIND_CONFIG[nodeKind(n)].color)]));

  const mm = document.createElement("div");
  mm.className = "fc-minimap";
  mm.style.width = `${mmW}px`;
  mm.style.height = `${mmH}px`;
  const svg = document.createElementNS(xmlns, "svg");
  svg.setAttribute("width", String(mmW));
  svg.setAttribute("height", String(mmH));
  mm.appendChild(svg);

  const rects = new Map<string, SVGRectElement>();
  for (const id of positions.keys()) {
    const r = document.createElementNS(xmlns, "rect");
    r.setAttribute("rx", "2.5");
    r.setAttribute("fill", colorById.get(id) ?? "#888888");
    r.setAttribute("opacity", "0.9");
    svg.appendChild(r);
    rects.set(id, r);
  }
  const indicator = document.createElementNS(xmlns, "rect");
  indicator.setAttribute("class", "fc-minimap__view");
  svg.appendChild(indicator);
  viewport.appendChild(mm);

  const syncNodes = () => {
    for (const [id, r] of rects) {
      const p = positions.get(id);
      if (!p) { r.setAttribute("width", "0"); r.setAttribute("height", "0"); continue; }
      r.setAttribute("x", String(p.x * scale));
      r.setAttribute("y", String(p.y * scale));
      r.setAttribute("width", String(Math.max(1, p.w * scale)));
      r.setAttribute("height", String(Math.max(1, p.h * scale)));
    }
  };
  const syncView = () => {
    const rv = viewport.getBoundingClientRect();
    const s = viewState.scale || 1;
    indicator.setAttribute("x", String((-viewState.tx / s) * scale));
    indicator.setAttribute("y", String((-viewState.ty / s) * scale));
    indicator.setAttribute("width", String((rv.width / s) * scale));
    indicator.setAttribute("height", String((rv.height / s) * scale));
  };

  syncNodes();
  syncView();
  viewState.onChange = syncView;
  (container as HTMLElement & { __fcMinimapSync?: () => void }).__fcMinimapSync = syncNodes;

  const navTo = (clientX: number, clientY: number) => {
    const rb = svg.getBoundingClientRect();
    const cx = (clientX - rb.left) / scale;
    const cy = (clientY - rb.top) / scale;
    const rv = viewport.getBoundingClientRect();
    viewState.tx = rv.width / 2 - cx * viewState.scale;
    viewState.ty = rv.height / 2 - cy * viewState.scale;
    viewState.userInteracted = true;
    viewState.apply?.();
  };
  let dragging = false;
  mm.addEventListener("pointerdown", (e) => { dragging = true; try { mm.setPointerCapture(e.pointerId); } catch { /* ignored */ } navTo(e.clientX, e.clientY); e.stopPropagation(); });
  mm.addEventListener("pointermove", (e) => { if (dragging) navTo(e.clientX, e.clientY); });
  mm.addEventListener("pointerup", (e) => { dragging = false; try { mm.releasePointerCapture(e.pointerId); } catch { /* ignored */ } });
  mm.addEventListener("pointercancel", () => { dragging = false; });

  teardowns.push(() => {
    if (viewState.onChange === syncView) viewState.onChange = undefined;
    (container as HTMLElement & { __fcMinimapSync?: () => void }).__fcMinimapSync = undefined;
    mm.remove();
  });
}

function wireBackgroundMenu(viewport: HTMLElement, payload: FlowchartData, containerAny: { __fcPinned?: Map<string, { x: number; y: number }> }, edits: EditCache, menuCtrl: { show: (x: number, y: number, items: MenuItem[]) => void }, rerender: () => void): void {
  viewport.addEventListener("contextmenu", (e) => {
    const tgt = e.target as HTMLElement;
    if (tgt.closest(".fc-node") || tgt.closest(".fc-edge") || tgt.closest(".fc-controls")) return;
    e.preventDefault();
    e.stopPropagation();
    const hasPins = !!(containerAny.__fcPinned && containerAny.__fcPinned.size);
    const hasEdits = !editCacheEmpty(edits);
    const items: MenuItem[] = [
      {
        label: "Reset positions",
        disabled: !hasPins,
        onClick: () => { containerAny.__fcPinned = new Map(); rerender(); },
      },
      {
        label: "Reset edits",
        disabled: !hasEdits,
        onClick: () => { resetEdits(payload, edits); rerender(); },
      },
      {
        label: "Reset all",
        disabled: !hasPins && !hasEdits,
        onClick: () => { containerAny.__fcPinned = new Map(); resetEdits(payload, edits); rerender(); },
      },
    ];
    menuCtrl.show(e.clientX, e.clientY, items);
  });
}

function wireClicks(container: HTMLElement, payload: FlowchartData) {
  container.querySelectorAll<HTMLElement>(".fc-node").forEach((el) => {
    el.addEventListener("click", () => {
      if (el.dataset.dragged === "1") return;
      const id = el.dataset.id!;
      const node = payload.nodes.find(n => n.id === id);
      if (!node) return;
      const status = node.status ?? "queued";
      sendClickMessage(`[Flowchart] "${payload.title}" - ${nodeKind(node)}: ${node.label} (${status})`);
    });
  });
}

function wireLivePolling(container: HTMLElement, payload: FlowchartData, teardowns: Array<() => void>) {
  if (!payload.pollTool) return;
  const interval = Math.max((payload.interval ?? 2) * 1000, 500);
  let running = true;
  let debug = 3;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  async function poll() {
    if (!running) return;
    const app = getAppInstance();
    if (!app) { schedule(); return; }
    try {
      const result = await app.callServerTool({
        name: payload.pollTool!,
        arguments: payload.pollArgs ?? {},
      });
      if (debug > 0) {
        console.log("[Agent flow] poll result:", JSON.stringify(result, null, 2)?.slice(0, 1500));
        debug--;
      }
      const statusMap = extractStatusMap(result, payload.statusPath);
      if (statusMap) applyStatusMap(container, statusMap);
      else if (debug > 0) console.warn("[Agent flow] no status map found at path:", payload.statusPath);
    } catch (e) {
      console.warn("[Agent flow] poll failed:", e);
    }
    schedule();
  }

  function schedule() {
    if (!running) return;
    timerId = setTimeout(poll, interval);
  }

  teardowns.push(() => {
    running = false;
    if (timerId) clearTimeout(timerId);
    timerId = null;
  });

  poll();
}

export function renderFlowchart(container: HTMLElement, payload: FlowchartData): void {
  const containerAny = container as HTMLElement & { __fcTeardown?: () => void; __fcPinned?: Map<string, { x: number; y: number }>; __fcEdits?: EditCache; __fcChartKey?: string };
  if (containerAny.__fcTeardown) {
    try { containerAny.__fcTeardown(); } catch { /* ignored */ }
    containerAny.__fcTeardown = undefined;
  }

  // The #app container is reused for every chart in the iframe. Drag/edit
  // caches must belong to ONE flowchart, or a later, different flowchart would
  // inherit stale positions/renames. Key by title; reset caches when it changes.
  const chartKey = `flowchart:${payload.title}`;
  if (containerAny.__fcChartKey !== chartKey) {
    containerAny.__fcChartKey = chartKey;
    containerAny.__fcPinned = new Map();
    containerAny.__fcEdits = newEditCache();
  }

  const theme = resolveTheme(payload.theme ?? "tokyo-midnight", {
    palette: payload.palette,
    typography: payload.typography,
    effects: payload.effects,
  });
  if (theme) applyTheme(container, theme);

  const direction: Direction = payload.direction === "LR" ? "LR" : "TB";
  const interactive = payload.interactive !== false;
  const shimmer = theme?.effects.shimmerTitle ? " shimmer-text" : "";

  const pinned = containerAny.__fcPinned ?? new Map<string, { x: number; y: number }>();
  containerAny.__fcPinned = pinned;
  // Seed positions from the payload ONLY when it carries a COMPLETE layout -
  // every node has numeric x/y. That is exactly what the Sync button round-trips
  // (buildSyncArgs writes x/y for all nodes). A PARTIAL set of coordinates is
  // almost always the model hand-placing a few nodes without knowing card sizes:
  // honoring those pins some nodes while dagre lays out the rest with no
  // knowledge of the pins, which collides them into an unreadable pile. So we
  // ignore partial coordinates and let dagre auto-layout cleanly. Local drags
  // already in `pinned` still win, so a user's in-session arrangement survives.
  const allPositioned = payload.nodes.length > 0 &&
    payload.nodes.every(n => typeof n.x === "number" && typeof n.y === "number");
  if (allPositioned) {
    for (const n of payload.nodes) {
      if (!pinned.has(n.id)) pinned.set(n.id, { x: n.x as number, y: n.y as number });
    }
  }
  const edits = containerAny.__fcEdits ?? newEditCache();
  containerAny.__fcEdits = edits;
  applyEdits(payload, edits);
  const currentIds = new Set(payload.nodes.map(n => n.id));
  for (const id of [...pinned.keys()]) {
    if (!currentIds.has(id)) pinned.delete(id);
  }
  const { positions, width, height } = layout(payload.nodes, payload.edges, direction, pinned);

  const nodesHtml = payload.nodes.map(n => {
    const p = positions.get(n.id);
    return p ? nodeCardHtml(n, p) : "";
  }).join("");

  const subtitleHtml = payload.subtitle
    ? `<div class="chart-card__subtitle">${escapeHtml(payload.subtitle)}</div>`
    : payload.pollTool
      ? `<div class="chart-card__subtitle"><span class="live-dot"></span><span class="live-label">LIVE</span><span class="live-meta">polling ${escapeHtml(payload.pollTool)} every ${(payload.interval ?? 2)}s</span></div>`
      : "";

  container.className = "chart-view";
  container.innerHTML = `
    <div class="card chart-card">
      <div class="chart-card__header">
        <div>
          <div class="chart-card__title${shimmer}">${escapeHtml(payload.title)}</div>
          ${subtitleHtml}
        </div>
      </div>
      <div class="chart-card__body chart-card__body--css">
        <div class="fc-viewport">
          <div class="fc-canvas${interactive ? "" : " fc-canvas--locked"}" style="width:${width}px;height:${height}px;">
            <svg class="fc-edges${interactive ? " fc-edges-interactive" : ""}" width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">${edgeSvg(payload.edges, positions)}</svg>
            <div class="fc-nodes">${nodesHtml}</div>
          </div>
          <div class="fc-controls">
            <button class="fc-ctrl fc-ctrl--list" type="button" title="Toggle node list" aria-label="Toggle node list"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg></button>
            <button class="fc-ctrl fc-ctrl--tool" type="button" aria-label="Toggle tool"></button>
            <button class="fc-ctrl fc-ctrl--dir" type="button" title="Toggle layout direction (top-bottom / left-right)" aria-label="Toggle direction"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M21 3l-8 8"/><path d="M8 21H3v-5"/><path d="M3 21l8-8"/></svg></button>
            <button class="fc-ctrl fc-ctrl--ai" type="button" title="Ask AI to rebalance the layout" aria-label="AI layout"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5L12 3z"/><path d="M19 14l.7 2.1L22 17l-2.3.9L19 20l-.7-2.1L16 17l2.3-.9L19 14z"/></svg></button>
            <button class="fc-ctrl fc-ctrl--sync" type="button" title="Sync layout and edits to chat so the AI can save it" aria-label="Sync to chat"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22 11 13 2 9 22 2z"/></svg></button>
            <button class="fc-ctrl fc-ctrl--play" type="button" title="Step through the flow" aria-label="Playback"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg></button>
            <button class="fc-ctrl fc-ctrl--fit" type="button" title="Fit to screen" aria-label="Fit to screen"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 4 20 10 20"/><polyline points="20 10 20 4 14 4"/><line x1="14" y1="10" x2="20" y2="4"/><line x1="4" y1="20" x2="10" y2="14"/></svg></button>
            <button class="fc-ctrl fc-ctrl--reset" type="button" title="Reset zoom to 100%" aria-label="Reset zoom"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/></svg></button>
            <span class="fc-ctrl fc-ctrl--info">100%</span>
          </div>
        </div>
      </div>
    </div>`;

  const cardEl = container.querySelector<HTMLElement>(".chart-card")!;
  const viewport = container.querySelector<HTMLElement>(".fc-viewport")!;
  const canvasEl = container.querySelector<HTMLElement>(".fc-canvas")!;

  const viewState: ViewState = interactive
    ? wirePanZoom(cardEl, viewport, canvasEl, width, height)
    : { scale: 1, tx: 0, ty: 0, userInteracted: false, tool: "pan" };

  const selection: Selection = new Set<string>();
  const teardowns: Array<() => void> = [];
  const menuCtrl = createMenuController();
  teardowns.push(() => menuCtrl.close());

  const rerender = () => renderFlowchart(container, payload);

  wireClicks(container, payload);
  if (interactive) {
    wireShiftClick(container, selection);
    wireDrag(container, positions, pinned, payload.edges, viewState, selection);
    wireMarquee(container, viewport, positions, viewState, selection, teardowns);
    wireContextMenus(container, payload, positions, selection, payload.edges, menuCtrl, edits);
    wireBackgroundMenu(viewport, payload, containerAny, edits, menuCtrl, rerender);
    wireEscClearSelection(container, selection, menuCtrl, teardowns);
    wireAILayoutButton(cardEl, payload, containerAny);
    wireSyncButton(cardEl, payload, positions);
    wireDirectionToggle(cardEl, payload, containerAny, rerender);
    wireHoverHighlight(container);
    wireSidebar(cardEl, container, viewport, payload, positions, viewState, selection, teardowns);
    wirePlayback(cardEl, container, viewport, payload, teardowns);
    if (payload.nodes.length >= 6) {
      wireMinimap(container, viewport, payload, width, height, positions, viewState, teardowns);
    }
  }
  wireLivePolling(container, payload, teardowns);

  containerAny.__fcTeardown = () => {
    while (teardowns.length) {
      const fn = teardowns.pop();
      try { fn?.(); } catch { /* ignored */ }
    }
  };

  addHtmlExportButton(cardEl, payload.title, (clone) => {
    // Download is the whole flowchart, clean. Recompute the bounding box from
    // the LIVE positions (drags can push nodes past the original layout bounds
    // or into negative space), then size the canvas to that bbox and offset the
    // content so nothing is clipped. Using the stale layout width/height here
    // clips any node the user dragged out of the original frame.
    const PAD = 28;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of positions.values()) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + p.w); maxY = Math.max(maxY, p.y + p.h);
    }
    if (!isFinite(minX)) { minX = 0; minY = 0; maxX = width; maxY = height; }
    const cw = (maxX - minX) + PAD * 2;
    const ch = (maxY - minY) + PAD * 2;
    const offX = PAD - minX;
    const offY = PAD - minY;

    const vp = clone.querySelector<HTMLElement>(".fc-viewport");
    const cv = clone.querySelector<HTMLElement>(".fc-canvas");
    const svg = clone.querySelector<SVGSVGElement>(".fc-edges");
    const nodes = clone.querySelector<HTMLElement>(".fc-nodes");
    if (vp) {
      vp.style.width = `${cw}px`;
      vp.style.height = `${ch}px`;
      vp.style.overflow = "visible";
      vp.style.cursor = "default";
    }
    if (cv) {
      cv.style.transform = "none";
      cv.style.width = `${cw}px`;
      cv.style.height = `${ch}px`;
    }
    // Remap edge coords via the SVG viewBox (handles negative coords cleanly).
    // For the HTML nodes, physically rewrite left/top by the same offset rather
    // than using a CSS transform: transforms are paint-only and don't affect
    // scrollWidth, which made the card size to the wrong width and produced
    // asymmetric padding / a clipped right edge.
    if (svg) {
      svg.setAttribute("width", `${cw}`);
      svg.setAttribute("height", `${ch}`);
      svg.setAttribute("viewBox", `${minX - PAD} ${minY - PAD} ${cw} ${ch}`);
    }
    if (nodes) {
      nodes.querySelectorAll<HTMLElement>(".fc-node").forEach((n) => {
        const l = parseFloat(n.style.left) || 0;
        const t = parseFloat(n.style.top) || 0;
        n.style.left = `${l + offX}px`;
        n.style.top = `${t + offY}px`;
      });
    }
    clone.querySelectorAll<HTMLElement>(".fc-controls, .fc-minimap, .fc-sidebar, .fc-playback, .fc-marquee")
      .forEach((el) => { el.style.display = "none"; });
    clone.querySelectorAll<HTMLElement>(".fc-node--selected")
      .forEach((el) => el.classList.remove("fc-node--selected"));
  });
  addRefreshButton(cardEl);
}

registerChart("flowchart", "render_flowchart", renderFlowchart);
