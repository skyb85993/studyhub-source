/**
 * StudyHub 트레이 아이콘 생성기 (외부 의존성 없음).
 * 32x32 RGBA PNG에 라운드 사각형 + 흰색 'S' 픽셀아트를 그린다.
 * 실행: node scripts/make-tray-icon.mjs
 */
import { Buffer } from 'node:buffer';
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SIZE = 32;
const RADIUS = 6;
const BG = [47, 111, 235, 255]; // #2f6feb
const FG = [255, 255, 255, 255];

const glyph = [
  '01111',
  '10000',
  '10000',
  '01110',
  '00001',
  '00001',
  '11110',
];

const pixels = Buffer.alloc(SIZE * SIZE * 4);
function put(x, y, color) {
  const offset = (y * SIZE + x) * 4;
  pixels[offset] = color[0];
  pixels[offset + 1] = color[1];
  pixels[offset + 2] = color[2];
  pixels[offset + 3] = color[3];
}

for (let y = 0; y < SIZE; y += 1) {
  for (let x = 0; x < SIZE; x += 1) {
    const dx = Math.min(x, SIZE - 1 - x);
    const dy = Math.min(y, SIZE - 1 - y);
    if (dx < RADIUS && dy < RADIUS) {
      const cx = RADIUS - 0.5;
      const cy = RADIUS - 0.5;
      const distance = Math.hypot(dx - cx, dy - cy);
      if (distance > RADIUS) continue;
    }
    put(x, y, BG);
  }
}

const scale = 3;
const glyphWidth = glyph[0].length * scale;
const glyphHeight = glyph.length * scale;
const startX = Math.floor((SIZE - glyphWidth) / 2);
const startY = Math.floor((SIZE - glyphHeight) / 2);
for (let row = 0; row < glyph.length; row += 1) {
  for (let col = 0; col < glyph[row].length; col += 1) {
    if (glyph[row][col] !== '1') continue;
    for (let sy = 0; sy < scale; sy += 1) {
      for (let sx = 0; sx < scale; sx += 1) {
        put(startX + col * scale + sx, startY + row * scale + sy, FG);
      }
    }
  }
}

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y += 1) {
  raw[y * (SIZE * 4 + 1)] = 0;
  pixels.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'resources', 'tray-icon.png');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, png);
console.log(`WROTE ${target} (${png.length} bytes)`);
