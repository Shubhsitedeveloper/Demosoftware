import QRCode from "qrcode";

/** The QR code of a setup link as a single SVG path, so the page can draw it without any HTML injection. */
export function qrPath(text: string, margin = 4): { size: number; path: string } {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = modules.size;
  const parts: string[] = [];
  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) {
      if (!modules.get(y, x)) { x++; continue; }
      const start = x;
      while (x < n && modules.get(y, x)) x++;
      parts.push(`M${start + margin} ${y + margin}h${x - start}v1h-${x - start}z`);
    }
  }
  return { size: n + margin * 2, path: parts.join("") };
}
