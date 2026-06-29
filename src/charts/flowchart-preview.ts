import { escapeHtml, sendClickMessage, registerChart } from "./shared.js";

// Static, non-interactive mini-diagram used ONLY as the Chart Catalog thumbnail
// for render_flowchart. The live flowchart is a full-canvas tool (pan/zoom,
// controls, minimap, node list) that looks cramped shrunk to tile size, so the
// catalog shows this clean 4-node preview instead of embedding the real
// renderer. Registered as its own type so it never collides with the live tool.
interface PreviewNode { cx: number; cy: number; label: string; color: string; }

export function renderFlowchartPreview(container: HTMLElement, payload: { title?: string }): void {
  const title = payload.title ?? "render_flowchart";
  const NW = 100;
  const NH = 40;
  const nodes: PreviewNode[] = [
    { cx: 130, cy: 26, label: "Input", color: "#34d399" },
    { cx: 60, cy: 106, label: "Agent", color: "#a78bfa" },
    { cx: 200, cy: 106, label: "Tool", color: "#60a5fa" },
    { cx: 130, cy: 186, label: "Output", color: "#f472b6" },
  ];
  const edges: Array<[number, number]> = [[0, 1], [0, 2], [1, 3], [2, 3]];

  const nodeSvg = nodes.map((n) => {
    const x = n.cx - NW / 2;
    const y = n.cy - NH / 2;
    return `<g>
      <rect x="${x}" y="${y}" width="${NW}" height="${NH}" rx="10" fill="rgba(22,26,40,0.96)" stroke="${n.color}" stroke-width="1.3"/>
      <rect x="${x + 10}" y="${y + 12}" width="16" height="16" rx="4" fill="${n.color}" opacity="0.9"/>
      <text x="${x + 34}" y="${y + 25}" fill="#e6eaf2" font-size="13" font-weight="600" font-family="system-ui,-apple-system,sans-serif">${n.label}</text>
    </g>`;
  }).join("");

  const edgeSvg = edges.map(([a, b]) => {
    const s = nodes[a];
    const t = nodes[b];
    const sx = s.cx;
    const sy = s.cy + NH / 2;
    const tx = t.cx;
    const ty = t.cy - NH / 2;
    const my = (sy + ty) / 2;
    return `<path d="M${sx},${sy} C${sx},${my} ${tx},${my} ${tx},${ty}" fill="none" stroke="rgba(148,163,184,0.7)" stroke-width="1.5" marker-end="url(#fcp-arrow)"/>`;
  }).join("");

  container.className = "chart-view";
  container.innerHTML = `
    <div class="card chart-card">
      <div class="chart-card__header">
        <div><div class="chart-card__title">${escapeHtml(title)}</div></div>
      </div>
      <div class="chart-card__body chart-card__body--css" style="display:flex;align-items:center;justify-content:center;padding:10px;">
        <svg viewBox="0 0 260 212" width="100%" style="max-height:230px" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <marker id="fcp-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="rgba(148,163,184,0.85)"/>
            </marker>
          </defs>
          ${edgeSvg}
          ${nodeSvg}
        </svg>
      </div>
    </div>`;

  const card = container.querySelector<HTMLElement>(".chart-card");
  if (card) {
    card.style.cursor = "pointer";
    card.addEventListener("click", () => {
      sendClickMessage(`[Flowchart] ${title} - an interactive flowchart / diagram tool (workflow, data pipeline, architecture, agent design). Ask me to create one.`);
    });
  }
}

registerChart("flowchart_preview", "render_flowchart", renderFlowchartPreview);
