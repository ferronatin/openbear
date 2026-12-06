import { createRequire } from 'node:module';

interface QR {
  addData(data: string): void;
  make(): void;
  getModuleCount(): number;
  isDark(row: number, col: number): boolean;
}

const require = createRequire(import.meta.url);
// The small MIT QR encoder that ships inside qrcode-terminal.
const QRCode = require('qrcode-terminal/vendor/QRCode') as new (type: number, level: number) => QR;
const LEVEL_M = 0;

/** The WhatsApp QR as an SVG (crisp at any size), for the panel. */
export function qrSvg(data: string, margin = 2): string {
  const qr = new QRCode(-1, LEVEL_M);
  qr.addData(data);
  qr.make();
  const n = qr.getModuleCount();
  let path = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!qr.isDark(y, x)) continue;
      let w = 1;
      while (x + w < n && qr.isDark(y, x + w)) w++;
      path += `M${x + margin} ${y + margin}h${w}v1h-${w}z`;
      x += w - 1;
    }
  }
  const size = n + margin * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#16121F"/></svg>`;
}
