import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = fileURLToPath(new URL("../", import.meta.url));
const iconsDir = join(root, "icons");

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const t = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function renderIconPng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const r = size * 0.22;
  for (let y = 0; y < size; y++) {
    const row = y * (1 + size * 4);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      const idx = row + 1 + x * 4;
      const nx = x / size, ny = y / size;
      // Rounded square mask
      const dx = Math.max(0, r - x, x - (size - 1 - r));
      const dy = Math.max(0, r - y, y - (size - 1 - r));
      const inside = (dx * dx + dy * dy) <= r * r;
      if (!inside) { raw[idx] = 0; raw[idx + 1] = 0; raw[idx + 2] = 0; raw[idx + 3] = 0; continue; }
      // Deep obsidian base #0F172A + emerald trim bar #10B981 + slate bars
      let R = 15, G = 23, B = 42;
      if (nx >= 0.20 && nx <= 0.36 && ny >= 0.30 && ny <= 0.78) { R = 148; G = 163; B = 184; }
      if (nx >= 0.43 && nx <= 0.59 && ny >= 0.44 && ny <= 0.78) { R = 100; G = 116; B = 139; }
      if (nx >= 0.66 && nx <= 0.82 && ny >= 0.58 && ny <= 0.78) { R = 16; G = 185; B = 129; }
      if (nx >= 0.66 && nx <= 0.82 && ny >= 0.22 && ny <= 0.34) { R = 52; G = 211; B = 153; }
      raw[idx] = R; raw[idx + 1] = G; raw[idx + 2] = B; raw[idx + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

mkdirSync(iconsDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const target = join(iconsDir, `icon${size}.png`);
  if (!existsSync(target)) writeFileSync(target, renderIconPng(size));
}
