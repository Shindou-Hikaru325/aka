import fs from 'fs';
import path from 'path';

const baseUrl = 'https://unpkg.com/@mediapipe/tasks-vision@0.10.12/wasm/';
const files = [
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_nosimd_internal.js',
  'vision_wasm_nosimd_internal.wasm'
];

fs.mkdirSync('public/wasm', { recursive: true });

for (const filename of files) {
  const dest = path.join('public/wasm', filename);
  console.log(`Downloading ${filename}...`);
  const response = await fetch(baseUrl + filename);
  if (!response.ok) {
    console.error(`Failed to fetch ${filename}: ${response.statusText}`);
    continue;
  }
  const buffer = await response.arrayBuffer();
  fs.writeFileSync(dest, Buffer.from(buffer));
  console.log(`Saved ${dest}`);
}
