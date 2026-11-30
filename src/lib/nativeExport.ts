import { save } from "@tauri-apps/plugin-dialog";
import { writeFile, writeTextFile } from "@tauri-apps/plugin-fs";

function sanitizeFilename(name: string): string {
  const cleaned = name.trim().replace(/[^a-zA-Z0-9._-]+/g, "_");
  return cleaned || "export";
}

function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

/**
 * Exports an SVG string using Tauri's native OS Save dialog + plugin-fs.
 * Falls back to a browser download link when running outside Tauri (e.g. Vite dev preview).
 */
export async function exportSvgNative(
  svgContent: string,
  baseName: string
): Promise<string | null> {
  const fileName = `${sanitizeFilename(baseName)}.svg`;

  if (isTauriRuntime()) {
    const filePath = await save({
      defaultPath: fileName,
      filters: [{ name: "SVG Image", extensions: ["svg"] }],
    });
    if (!filePath) return null;
    await writeTextFile(filePath, svgContent);
    return filePath;
  }

  const blob = new Blob([svgContent], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  return fileName;
}

/**
 * Renders an SVG string to a 2x HiDPI PNG Uint8Array using an offscreen Canvas.
 */
function renderSvgToPngBytes(svgContent: string, scale = 2): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([svgContent], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const w = Math.max(1, img.width || 800);
        const h = Math.max(1, img.height || 500);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(url);
          reject(new Error("Canvas 2D context unavailable"));
          return;
        }
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) {
            reject(new Error("Failed to encode PNG"));
            return;
          }
          pngBlob
            .arrayBuffer()
            .then((buf) => resolve(new Uint8Array(buf)))
            .catch(reject);
        }, "image/png");
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Failed to rasterize SVG image"));
    };
    img.src = url;
  });
}

/**
 * Exports an SVG string as a 2x PNG using Tauri's native OS Save dialog + plugin-fs.
 */
export async function exportPngNative(
  svgContent: string,
  baseName: string,
  scale = 2
): Promise<string | null> {
  const fileName = `${sanitizeFilename(baseName)}.png`;

  if (isTauriRuntime()) {
    const filePath = await save({
      defaultPath: fileName,
      filters: [{ name: "PNG Image", extensions: ["png"] }],
    });
    if (!filePath) return null;
    const bytes = await renderSvgToPngBytes(svgContent, scale);
    await writeFile(filePath, bytes);
    return filePath;
  }

  const bytes = await renderSvgToPngBytes(svgContent, scale);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "image/png" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  return fileName;
}

/**
 * Exports a text file (CSV, JSON, SQL, etc.) using Tauri's native OS Save dialog + plugin-fs.
 */
export async function exportTextNative(
  content: string,
  baseName: string,
  extension: string,
  filterName: string,
  mimeType = "text/plain;charset=utf-8"
): Promise<string | null> {
  const ext = extension.replace(/^\./, "");
  const fileName = `${sanitizeFilename(baseName)}.${ext}`;

  if (isTauriRuntime()) {
    const filePath = await save({
      defaultPath: fileName,
      filters: [{ name: filterName, extensions: [ext] }],
    });
    if (!filePath) return null;
    await writeTextFile(filePath, content);
    return filePath;
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  return fileName;
}
