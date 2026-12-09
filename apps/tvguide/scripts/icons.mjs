// Draws the app icons (public/icon.png 80×80, public/largeIcon.png 130×130): rows of a guide with a "now" line.
// Run with `node scripts/icons.mjs` after changing the drawing; the PNGs are committed.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = buf => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};

function draw(size) {
  const px = new Uint8Array(size * size * 4);
  const u = size / 80; // drawn on an 80-unit canvas
  const inRound = (x, y, x0, y0, x1, y1, r) => {
    if (x < x0 || x >= x1 || y < y0 || y >= y1) return false;
    const cx = Math.max(x0 + r, Math.min(x1 - r, x)), cy = Math.max(y0 + r, Math.min(y1 - r, y));
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  const shapes = [
    [0, 0, 80, 80, 14, [10, 12, 15]],
    [14, 18, 40, 28, 3, [95, 176, 255]],
    [42, 18, 66, 28, 3, [60, 72, 88]],
    [14, 35, 30, 45, 3, [60, 72, 88]],
    [32, 35, 66, 45, 3, [238, 241, 245]],
    [14, 52, 52, 62, 3, [60, 72, 88]],
    [54, 52, 66, 62, 3, [60, 72, 88]],
  ];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const ux = (x + 0.5) / u, uy = (y + 0.5) / u, i = (y * size + x) * 4;
      for (const [x0, y0, x1, y1, r, rgb] of shapes)
        if (inRound(ux, uy, x0, y0, x1, y1, r)) {
          px.set([...rgb, 255], i);
        }
      if (ux >= 35 && ux < 37 && uy >= 13 && uy < 67) px.set([95, 176, 255, 255], i);
    }
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) Buffer.from(px.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

writeFileSync('public/icon.png', draw(80));
writeFileSync('public/largeIcon.png', draw(130));
