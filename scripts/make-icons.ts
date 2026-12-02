// Generates the placeholder app icon (until the v0.3 brand assets land): the "o." of the
// wordmark as plain shapes. Writes the SVG and the PNG sizes from one geometry, with no
// image tools or dependencies.   Run:  node scripts/make-icons.ts
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'assets');

const INK = '#111111';
const PAPER = '#f6f6f4';
const DOT = '#8a8a86';

// Geometry on a 512 grid.
const RADIUS = 112; // corner radius of the tile
const RING = { cx: 232, cy: 262, r: 128, stroke: 52 };
const PERIOD = { cx: 392, cy: 362, r: 26 };

// ---------- SVG ----------

const ringR = RING.r - RING.stroke / 2;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${RADIUS}" fill="${INK}"/>
  <circle cx="${RING.cx}" cy="${RING.cy}" r="${ringR}" fill="none" stroke="${PAPER}" stroke-width="${RING.stroke}"/>
  <circle cx="${PERIOD.cx}" cy="${PERIOD.cy}" r="${PERIOD.r}" fill="${DOT}"/>
</svg>
`;
writeFileSync(join(OUT, 'icon.svg'), svg);

// ---------- PNG (signed-distance shapes, 4×4 supersampled) ----------

const hex = (h: string) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));

/**
 * Colour at a point on the 512 grid, or null outside the tile.
 * `rounded`: transparent rounded corners (manifest "any"); otherwise a full-bleed square
 * (iOS rounds it itself; Android masks the maskable one). `scale` shrinks the artwork about
 * the centre, keeping maskable icons inside the safe zone.
 */
function sample(x: number, y: number, rounded: boolean, scale: number): number[] | null {
  if (rounded) {
    const qx = Math.max(Math.abs(x - 256) - (256 - RADIUS), 0);
    const qy = Math.max(Math.abs(y - 256) - (256 - RADIUS), 0);
    if (Math.hypot(qx, qy) > RADIUS) return null;
  }
  const ax = 256 + (x - 256) / scale;
  const ay = 256 + (y - 256) / scale;
  const d = Math.hypot(ax - RING.cx, ay - RING.cy);
  if (Math.abs(d - (RING.r - RING.stroke / 2)) <= RING.stroke / 2) return hex(PAPER);
  if (Math.hypot(ax - PERIOD.cx, ay - PERIOD.cy) <= PERIOD.r) return hex(DOT);
  return hex(INK);
}

function render(size: number, rounded: boolean, scale = 1): Buffer {
  const SS = 4;
  const rows: Buffer[] = [];
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(1 + size * 4); // filter byte 0, then RGBA
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = sample(((px + (sx + 0.5) / SS) * 512) / size, ((py + (sy + 0.5) / SS) * 512) / size, rounded, scale);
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

const outputs: [string, Buffer][] = [
  ['icon-512.png', render(512, true)],
  ['icon-180.png', render(180, false)], // apple-touch-icon and notifications: full bleed, iOS rounds it
  ['icon-maskable-512.png', render(512, false, 0.82)],
  ['favicon-32.png', render(32, true)],
];
for (const [name, data] of outputs) writeFileSync(join(OUT, name), data);
console.log(`Wrote icon.svg and ${outputs.map(([n]) => n).join(', ')} to web/assets/`);
