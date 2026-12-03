// Generates the app icons from the Cue logomark: a paper-coloured Cue on an ink tile. Writes
// the SVG and every PNG size (plus a PNG-in-ICO favicon) from one geometry, with no image
// tools or dependencies.   Run:  npm run icons
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'assets');

const INK = '#111111';
const PAPER = '#f6f6f4';

// Tile on a 512 grid.
const RADIUS = 112; // corner radius of the "any" tile

// Cue on its 16-unit grid (same data as web/assets/omni.js): a rounded card, 2..14 square,
// with a clipped top-right corner and two rounded eye slots cut out.
const CUE_BODY = 'M5 2h6.1L14 4.9V11a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3Z';
const CUE_EYES: [number, number, number, number][] = [[5, 6, 2, 3.5], [9, 6, 2, 3.5]];
const EYE_R = 0.55;
const CORNER = 3; // body corner radius
const CHAMFER = 11.1 - 2; // clipped corner: inside while u - v <= 9.1

function inCue(u: number, v: number): boolean {
  if (u < 2 || u > 14 || v < 2 || v > 14) return false;
  if (u - v > CHAMFER) return false;
  const c = 2 + CORNER, f = 14 - CORNER;
  if (u < c && v < c && Math.hypot(u - c, v - c) > CORNER) return false;
  if (u < c && v > f && Math.hypot(u - c, v - f) > CORNER) return false;
  if (u > f && v > f && Math.hypot(u - f, v - f) > CORNER) return false;
  for (const [x, y, w, h] of CUE_EYES) {
    const dx = Math.abs(u - (x + w / 2)), dy = Math.abs(v - (y + h / 2));
    if (dx > w / 2 || dy > h / 2) continue;
    if (Math.hypot(Math.max(dx - (w / 2 - EYE_R), 0), Math.max(dy - (h / 2 - EYE_R), 0)) <= EYE_R) return false;
  }
  return true;
}

// Mark size: 56% of the tile. Optical centring: the clipped corner and low eyes put the mark's
// centre of mass at (7.91, 8.12) rather than the 8, 8 box centre, so shift it to sit centred.
const MARK = 0.56;
const S = (512 * MARK) / 12; // 512-grid px per mark unit
const [CX, CY] = (() => {
  let sx = 0, sy = 0, n = 0;
  for (let i = 0; i < 600; i++) for (let j = 0; j < 600; j++) {
    const u = 2 + (12 * (i + 0.5)) / 600, v = 2 + (12 * (j + 0.5)) / 600;
    if (inCue(u, v)) { sx += u; sy += v; n++; }
  }
  return [sx / n, sy / n];
})();

// ---------- SVG ----------

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const eyePath = ([x, y, w, h]: number[]) => {
  const r = EYE_R;
  return `M${x + r} ${y}H${r3(x + w - r)}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${r3(y + h - r)}A${r} ${r} 0 0 1 ${r3(x + w - r)} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${r3(y + h - r)}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
};
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${RADIUS}" fill="${INK}"/>
  <path transform="translate(${r3(256 - CX * S)} ${r3(256 - CY * S)}) scale(${r3(S)})" fill="${PAPER}" fill-rule="evenodd" d="${CUE_BODY}${CUE_EYES.map(eyePath).join('')}"/>
</svg>
`;
writeFileSync(join(OUT, 'icon.svg'), svg);

// ---------- PNG (analytic shapes, supersampled) ----------

const hex = (h: string) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
const INK_RGB = hex(INK), PAPER_RGB = hex(PAPER);

/**
 * Colour at a point on the 512 grid, or null outside the tile.
 * `rounded`: transparent rounded corners (manifest "any", favicons); otherwise a full-bleed
 * square (iOS rounds it itself; Android masks the maskable one). `scale` shrinks the mark about
 * the centre, keeping maskable icons well inside the safe zone. `pixel`: favicon mode, where the
 * mark fills 75% of the tile on whole pixels (at 16 px that is the mark's own 16-unit grid) and
 * skips the sub-pixel optical shift, so the eyes stay crisp.
 */
function sample(x: number, y: number, rounded: boolean, scale: number, pixel: boolean): number[] | null {
  if (rounded) {
    const qx = Math.max(Math.abs(x - 256) - (256 - RADIUS), 0);
    const qy = Math.max(Math.abs(y - 256) - (256 - RADIUS), 0);
    if (Math.hypot(qx, qy) > RADIUS) return null;
  }
  const u = pixel ? 8 + (x - 256) / (512 / 16) : CX + (x - 256) / (S * scale);
  const v = pixel ? 8 + (y - 256) / (512 / 16) : CY + (y - 256) / (S * scale);
  return inCue(u, v) ? PAPER_RGB : INK_RGB;
}

function render(size: number, rounded: boolean, scale = 1, pixel = false): Buffer {
  const SS = size <= 64 ? 8 : 4;
  const rows: Buffer[] = [];
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(1 + size * 4); // filter byte 0, then RGBA
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = sample(((px + (sx + 0.5) / SS) * 512) / size, ((py + (sy + 0.5) / SS) * 512) / size, rounded, scale, pixel);
          if (!c) continue;
          r += c[0]; g += c[1]; b += c[2]; a++;
        }
      }
      const o = 1 + px * 4;
      if (a) {
        row[o] = Math.round(r / a);
        row[o + 1] = Math.round(g / a);
        row[o + 2] = Math.round(b / a);
        row[o + 3] = Math.round((a / (SS * SS)) * 255);
      }
    }
    rows.push(row);
  }
  return png(size, size, Buffer.concat(rows));
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf: Buffer): number {
  let c = -1;
  for (const byte of buf) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(w: number, h: number, raw: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** PNG-in-ICO container (Vista+ and every current browser read PNG entries). */
function ico(images: [number, Buffer][]): Buffer {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const dir = images.map(([size, data]) => {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    return e;
  });
  return Buffer.concat([head, ...dir, ...images.map(([, d]) => d)]);
}

const fav = [16, 32, 48].map((n) => [n, render(n, true, 1, true)] as [number, Buffer]);
const outputs: [string, Buffer][] = [
  ['icon-512.png', render(512, true)],
  ['icon-192.png', render(192, true)],
  ['icon-180.png', render(180, false)], // apple-touch-icon and notifications: full bleed and opaque, iOS rounds it
  ['icon-maskable-512.png', render(512, false, 0.9)], // mark reaches 30% of the width from centre; safe zone is 40%
  ['favicon-32.png', fav[1][1]],
  ['favicon.ico', ico(fav)],
];
for (const [name, data] of outputs) writeFileSync(join(OUT, name), data);
console.log(`Wrote icon.svg and ${outputs.map(([n]) => n).join(', ')} to web/assets/`);
