import { PRINT_PAPER_HEIGHT, PRINT_PAPER_WIDTH } from "./score-print";

const resolution = 3;
const ink = [
  "fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap",
  "stroke-linejoin", "stroke-dasharray", "opacity", "paint-order", "display", "visibility",
];
const typography = [
  "font-family", "font-size", "font-style", "font-weight", "letter-spacing", "text-anchor",
];

// Standalone SVG images don't inherit page styles. Copy the resolved ink and
// type onto the notation itself, including lyric spans and technique labels.
function standalone(system: SVGSVGElement, width: number, height: number) {
  const image = system.cloneNode(true) as SVGSVGElement;
  const originals = system.querySelectorAll("*");
  image.querySelectorAll("*").forEach((node, i) => {
    const style = getComputedStyle(originals[i]);
    const properties = node.localName === "text" || node.localName === "tspan"
      ? [...ink, ...typography] : ink;
    node.setAttribute("style", properties.map(name => name + ":" + style.getPropertyValue(name)).join(";"));
  });
  image.setAttribute("width", String(Math.ceil(width * resolution)));
  image.setAttribute("height", String(Math.ceil(height * resolution)));
  return new Blob([new XMLSerializer().serializeToString(image)], { type: "image/svg+xml;charset=utf-8" });
}

/** Render one physical page at a time. The display zoom and scroll offset are
 * removed before drawing so even a narrow screen generates a full-size PNG. */
async function sheetPng(sheet: HTMLElement, signal: AbortSignal) {
  const canvas = document.createElement("canvas");
  canvas.width = PRINT_PAPER_WIDTH * resolution;
  canvas.height = PRINT_PAPER_HEIGHT * resolution;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("Canvas unavailable");
    ctx.scale(resolution, resolution);
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, PRINT_PAPER_WIDTH, PRINT_PAPER_HEIGHT);
    const paper = sheet.getBoundingClientRect();
    const scale = PRINT_PAPER_WIDTH / paper.width;
    function box(node: Element) {
      const r = node.getBoundingClientRect();
      return {
        x: (r.left - paper.left) * scale,
        y: (r.top - paper.top) * scale,
        width: r.width * scale,
        height: r.height * scale,
      };
    }
    for (const label of sheet.querySelectorAll(".print-title h3, .print-title span, figcaption > *, .print-bottom span")) {
      const { x, y, width, height } = box(label);
      const style = getComputedStyle(label);
      ctx.fillStyle = style.color;
      ctx.font = [style.fontWeight, style.fontSize, style.fontFamily].join(" ");
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const lines = [""];
      for (const letter of label.textContent ?? "") {
        const last = lines.length - 1;
        if (label.localName === "h3" && ctx.measureText(lines[last] + letter).width > width)
          lines.push(letter);
        else lines[last] += letter;
      }
      lines.forEach((line, i) => ctx.fillText(line, x + width / 2, y + (i + 0.5) * height / lines.length, width));
    }
    // Snapshot geometry before decoding. Scrolling while exporting must not
    // move the next system halfway through a page.
    const systems = Array.from(sheet.querySelectorAll(".print-row"), row => {
      const svg = row.querySelector<SVGSVGElement>(".tab-system-svg")!;
      return { top: box(row), svg, ...box(svg) };
    });
    for (const { top, svg, x, y, width, height } of systems) {
      signal.throwIfAborted();
      ctx.fillStyle = "#ddd";
      ctx.fillRect(top.x, top.y, top.width, 1);
      const url = URL.createObjectURL(standalone(svg, width, height));
      const image = new Image();
      try {
        image.src = url;
        await image.decode();
        signal.throwIfAborted();
        ctx.drawImage(image, x, y, width, height);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(blob => blob ? resolve(blob) : reject(Error("PNG encoding failed")), "image/png"));
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function exportScoreImages(
  pages: HTMLElement[], page: number, title: string,
  signal: AbortSignal, progress: (message: string) => void,
) {
  const prefix = "弦间-" + title.replace(/[<>:"/\\|?*]/g, "_").replace(/\s+/g, " ");
  const filename = (n: number) => prefix + "-" + String(n).padStart(3, "0") + ".png";
  await document.fonts.ready;
  signal.throwIfAborted();
  if (page || pages.length === 1) {
    const n = page || 1;
    return { name: filename(n), blob: await sheetPng(pages[n - 1], signal) };
  }
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (const [index, sheet] of pages.entries()) {
    signal.throwIfAborted();
    progress("正在生成第 " + (index + 1) + " / " + pages.length + " 页");
    const image = await sheetPng(sheet, signal);
    zip.file(filename(index + 1), await image.arrayBuffer());
  }
  signal.throwIfAborted();
  progress("正在打包图片…");
  return { name: prefix + "-图片.zip", blob: await zip.generateAsync({ type: "blob", compression: "STORE" }) };
}
