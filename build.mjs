// สร้างไฟล์ใน docs/ จากโค้ดต้นฉบับใน src/ ให้เบราว์เซอร์รุ่นเก่า (เช่น ทีวี Samsung ปี 2018+) อ่านได้
// ใช้: npm i -D esbuild  แล้ว  node build.mjs
import { transform } from 'esbuild';
import { readFile, writeFile } from 'fs/promises';
for (const f of ['app.js', 'remote.js']) {
  const src = await readFile(new URL(`./src/${f}`, import.meta.url), 'utf8');
  const out = await transform(src, { target: 'chrome56', charset: 'utf8', legalComments: 'none' });
  await writeFile(new URL(`./docs/${f}`, import.meta.url), '// สร้างอัตโนมัติจาก src/' + f + ' (node build.mjs) — แก้ที่ src/ แทน\n' + out.code);
  console.log('built docs/' + f);
}
