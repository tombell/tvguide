// Draws the app icons (public/icon.png 80×80, public/largeIcon.png 130×130):
// staggered listings rows in warm paper ink (#ede8dd) on near-black (#0d0c0a) with a time-ruler caret
// and an inset signal pip (#ff5233) that punches out cleanly in Hearth's mono icon mode.
// Run with `node scripts/icons.mjs` after changing the drawing; the PNGs are committed.
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xff_ff_ff_ff;
  for (const b of buf) {
    c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xff_ff_ff_ff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};

const BG = [13, 12, 10]; // #0d0c0a
const INK = [237, 232, 221]; // #ede8dd
const SIGNAL = [255, 82, 51]; // #ff5233

const inRound = (x, y, x0, y0, w, h, r) => {
  const x1 = x0 + w,
    y1 = y0 + h;
  if (x < x0 || x > x1 || y < y0 || y > y1) {
    return false;
  }
  const cx = Math.max(x0 + r, Math.min(x1 - r, x));
  const cy = Math.max(y0 + r, Math.min(y1 - r, y));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};

// Downward time-ruler caret: top edge y = 19.5, apex at (48.5, 26.5), width 10.
const inCaret = (x, y) => {
  if (y < 19.5 || y > 26.5) {
    return false;
  }
  const half = 5 * (1 - (y - 19.5) / 7);
  return Math.abs(x - 48.5) <= half;
};

const bars = [
  [16, 31.5, 41, 13, 3.5],
  [62, 31.5, 22, 13, 3.5],
  [16, 49.5, 20, 13, 3.5],
  [41, 49.5, 43, 13, 3.5],
  [16, 67.5, 33, 13, 3.5],
  [54, 67.5, 30, 13, 3.5],
];

const sample = (ux, uy) => {
  if ((ux - 48.5) ** 2 + (uy - 56) ** 2 <= 3.2 ** 2) {
    return SIGNAL;
  }
  if (inCaret(ux, uy)) {
    return INK;
  }
  for (const [x, y, w, h, r] of bars) {
    if (inRound(ux, uy, x, y, w, h, r)) {
      return INK;
    }
  }
  return BG;
};

function draw(size) {
  const px = new Uint8Array(size * size * 4);
  const u = size / 100; // drawn on a 100-unit canvas
  const aa = 4; // 4×4 supersampling for crisp anti-aliased edges
  const inv = 1 / (aa * aa);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0,
        g = 0,
        b = 0;
      for (let sy = 0; sy < aa; sy++) {
        const uy = (y + (sy + 0.5) / aa) / u;
        for (let sx = 0; sx < aa; sx++) {
          const ux = (x + (sx + 0.5) / aa) / u;
          const c = sample(ux, uy);
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const i = (y * size + x) * 4;
      px[i] = Math.round(r * inv);
      px[i + 1] = Math.round(g * inv);
      px[i + 2] = Math.round(b * inv);
      px[i + 3] = 255;
    }
  }
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    Buffer.from(px.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

writeFileSync("public/icon.png", draw(80));
writeFileSync("public/largeIcon.png", draw(130));
