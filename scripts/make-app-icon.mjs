/**
 * StudyHub 앱 아이콘 만들기 (.ico, 다중 해상도).
 * 실행: node scripts/make-app-icon.mjs
 */
import { Buffer } from 'node:buffer';
import { createCanvas } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function render(size) {
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const r = size * 0.22;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#2f6feb';
  ctx.beginPath();
  ctx.roundRect(size * 0.06, size * 0.06, size * 0.88, size * 0.88, r);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  // 책/카드 두 장 + 돋보기 — StudyHub 심볼
  const x = size * 0.26;
  const y = size * 0.27;
  const w = size * 0.48;
  const h = size * 0.4;
  ctx.fillRect(x, y, w * 0.46, h);
  ctx.fillRect(x + w * 0.54, y, w * 0.46, h);
  ctx.fillStyle = '#2f6feb';
  ctx.fillRect(x + w * 0.43, y, w * 0.14, h);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, size * 0.035);
  ctx.beginPath();
  ctx.arc(size * 0.62, size * 0.62, size * 0.11, 0, Math.PI * 2);
  ctx.stroke();
  return canvas.encode('png');
}

const images = await Promise.all(SIZES.map(async (size) => ({ size, data: await render(size) })));
const header = Buffer.alloc(6 + 16 * images.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);
let offset = header.length;
images.forEach((image, i) => {
  const entry = 6 + i * 16;
  header.writeUInt8(image.size >= 256 ? 0 : image.size, entry);
  header.writeUInt8(image.size >= 256 ? 0 : image.size, entry + 1);
  header.writeUInt8(0, entry + 2);
  header.writeUInt8(0, entry + 3);
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(image.data.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += image.data.length;
});
const out = join(process.cwd(), 'resources', 'app-icon.ico');
writeFileSync(out, Buffer.concat([header, ...images.map((i) => i.data)]));
console.log('WROTE', out, images.map((i) => i.size).join(','));
if (!images[0].data.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('PNG signature mismatch');
