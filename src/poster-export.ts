// Save a studio stage as a picture.
//
// The chart is copied with its computed colours written on to it, because an
// SVG drawn as an image cannot see the page's stylesheet, and the words are
// drawn on the canvas, because it cannot see the page's fonts either. Nothing
// leaves the browser.
export interface PosterPicture {
  /** the stage element, for its ground colours */
  stage: HTMLElement;
  svg: SVGSVGElement | null;
  /** the chart stands on paper rather than on the ground */
  plate: boolean;
  label: string; figure: string; line: string; note: string; source: string;
  legend: { label: string; color: string }[];
}

const W = 1600, PAD = 80;
const COPIED = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'opacity', 'font-size', 'font-family', 'font-weight', 'text-anchor'];

function inlined(svg: SVGSVGElement): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...svg.querySelectorAll('*')], to = [copy, ...copy.querySelectorAll('*')];
  from.forEach((el, i) => {
    const cs = getComputedStyle(el);
    (to[i] as SVGElement).setAttribute('style', COPIED.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';'));
  });
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return new XMLSerializer().serializeToString(copy);
}

function resolveColour(color: string, within: HTMLElement): string {
  const probe = document.createElement('span');
  probe.style.color = color;
  within.append(probe);
  const out = getComputedStyle(probe).color;
  probe.remove();
  return out;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

const loadImage = (src: string) => new Promise<HTMLImageElement>((ok, no) => {
  const img = new Image();
  img.onload = () => ok(img);
  img.onerror = () => no(new Error('the chart could not be drawn as a picture'));
  img.src = src;
});

export async function posterBlob(p: PosterPicture): Promise<Blob> {
  const cs = getComputedStyle(p.stage);
  const c = (name: string) => cs.getPropertyValue(name).trim();
  const ground = c('--p-ground'), text = c('--p-text'), soft = c('--p-soft'), paper = c('--c-paper'), ink = c('--c-ink');
  const box = p.svg?.viewBox.baseVal;
  const chartW = W - PAD * 2 - (p.plate ? 60 : 0);
  const chartH = box && box.width ? Math.round((box.height / box.width) * chartW) : 0;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const DISPLAY = "'Inter', system-ui, sans-serif", BODY = "'Atkinson Hyperlegible Next', system-ui, sans-serif", MONO = "'JetBrains Mono', monospace";
  await document.fonts?.ready;

  // Measure first, so the picture is exactly as tall as what is on it.
  ctx.font = `600 34px ${BODY}`;
  const line = wrap(ctx, p.line, W - PAD * 2);
  ctx.font = `400 24px ${BODY}`;
  const note = p.note ? wrap(ctx, p.note, W - PAD * 2) : [];
  ctx.font = `400 22px ${BODY}`;
  let lx = 0, rows = p.legend.length > 1 ? 1 : 0;
  const at = p.legend.map((l) => {
    const w = ctx.measureText(l.label).width + 58;
    if (lx + w > chartW) { lx = 0; rows++; }
    const pos = { x: lx, row: rows - 1 }; lx += w; return pos;
  });
  const figSize = Math.min(190, Math.floor((W - PAD * 2) / Math.max(4, p.figure.length * 0.6)));
  const yLabel = PAD + 24, yFig = yLabel + 30 + figSize * 0.92, yLine = yFig + 66, yNote = yLine + line.length * 42, yChart = yNote + note.length * 32 + 20;
  const plateH = chartH + rows * 36 + (p.plate ? 60 : 20);
  canvas.width = W; canvas.height = Math.round(yChart + plateH + 90);

  ctx.fillStyle = ground; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = text; ctx.fillRect(PAD, PAD - 24, W - PAD * 2, 6);
  ctx.font = `500 22px ${MONO}`; ctx.fillStyle = soft; ctx.fillText(p.label, PAD, yLabel + 12);
  ctx.font = `800 ${figSize}px ${DISPLAY}`; ctx.fillStyle = text;
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${-0.045 * figSize}px`;
  ctx.fillText(p.figure, PAD - figSize * 0.04, yFig);
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
  ctx.font = `600 34px ${BODY}`; line.forEach((t, i) => ctx.fillText(t, PAD, yLine + i * 42));
  ctx.font = `400 24px ${BODY}`; ctx.fillStyle = soft; note.forEach((t, i) => ctx.fillText(t, PAD, yNote + 8 + i * 32));

  let x = PAD, y = yChart;
  if (p.plate) { ctx.fillStyle = paper; ctx.fillRect(PAD, yChart, W - PAD * 2, plateH); x += 30; y += 30; }
  if (p.svg && chartH) {
    const url = URL.createObjectURL(new Blob([inlined(p.svg)], { type: 'image/svg+xml' }));
    try { ctx.drawImage(await loadImage(url), x, y, chartW, chartH); } finally { URL.revokeObjectURL(url); }
  }
  if (rows) {
    ctx.font = `400 22px ${BODY}`;
    p.legend.forEach((l, i) => {
      const ly = y + chartH + 26 + at[i].row * 36;
      ctx.fillStyle = resolveColour(l.color, (p.svg?.parentElement ?? p.stage) as HTMLElement); ctx.fillRect(x + at[i].x, ly - 14, 16, 16);
      ctx.fillStyle = p.plate ? ink : text; ctx.fillText(l.label, x + at[i].x + 26, ly);
    });
  }
  ctx.font = `400 20px ${MONO}`; ctx.fillStyle = soft; ctx.fillText(p.source, PAD, canvas.height - 40);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('no picture came back'))), 'image/png'));
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
