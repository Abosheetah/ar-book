#!/usr/bin/env node
/**
 * طلّع صفحة من PDF كصورة جاهزة للاستخدام كهدف واقع معزز (image target).
 *
 * الاستخدام:
 *   node tools/pdf-page.mjs <ملف.pdf> <رقم الصفحة>
 *   node tools/pdf-page.mjs <ملف.pdf> scan "كلام موجود في الدرس"
 *
 * الخيارات:
 *   --dpi 300        دقة الإخراج (الافتراضي 300)
 *   --out <dir>      مكان الحفظ (الافتراضي assets/targets)
 *
 * المطلوب: poppler-utils (pdftoppm و pdftotext).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

const argv = process.argv.slice(2);
if (argv.length < 2) {
  fail('الاستخدام: node tools/pdf-page.mjs <ملف.pdf> <رقم الصفحة | scan "كلام">');
}

const pdf = argv[0];
let mode = argv[1];
let keyword = '';
const opts = { dpi: 300, out: 'assets/targets' };
for (let i = 2; i < argv.length; i++) {
  if (argv[i] === '--dpi') opts.dpi = parseInt(argv[++i], 10);
  else if (argv[i] === '--out') opts.out = argv[++i];
  else if (mode === 'scan') keyword = argv[i];
}

if (!fs.existsSync(pdf)) fail('مش لاقي الملف: ' + pdf);

function run(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1024 * 1024 * 64 });
}

if (mode === 'scan') {
  if (!keyword) fail('اكتب كلمة أو جملة من الدرس بعد scan');
  const pages = parseInt(run('pdfinfo', [pdf]).match(/Pages:\s+(\d+)/)[1], 10);
  const hits = [];
  for (let p = 1; p <= pages; p++) {
    let text = '';
    try {
      text = run('pdftotext', ['-f', String(p), '-l', String(p), '-layout', pdf, '-']);
    } catch (e) {
      continue;
    }
    const flat = text.replace(/\s+/g, ' ').trim();
    if (flat.includes(keyword)) hits.push({ page: p, snippet: flat.slice(0, 120) });
  }
  if (!hits.length) {
    console.log('مفيش صفحة فيها: ' + keyword);
  } else {
    console.log('صفحات فيها "' + keyword + '":');
    hits.forEach((h) => console.log('  صفحة ' + h.page + ' → ' + h.snippet + '…'));
  }
  process.exit(0);
}

const page = parseInt(mode, 10);
if (!page || page < 1) fail('رقم الصفحة لازم يكون رقم صحيح (يبدأ من 1)');

fs.mkdirSync(opts.out, { recursive: true });
const base = path.join(opts.out, 'page-' + page);
const png = base + '.png';

run('pdftoppm', ['-r', String(opts.dpi), '-png', '-f', String(page), '-l', String(page), '-singlefile', pdf, base]);
if (!fs.existsSync(png)) fail('فشل استخراج الصفحة');

const pngSize = fs.statSync(png).size;
console.log('✔ اتحفظت: ' + png + '  (' + (pngSize / 1024 / 1024).toFixed(2) + ' ميجا، ' + opts.dpi + ' DPI)');

let jpg = null;
if (pngSize > 1.5 * 1024 * 1024) {
  jpg = base + '.jpg';
  let done = false;
  for (const t of ['magick', 'convert']) {
    try {
      execFileSync(t, [png, '-resize', '1800x1800>', '-quality', '85', jpg], { stdio: 'ignore' });
      done = true;
      break;
    } catch (e) { /* جرّب اللي بعده */ }
  }
  if (done && fs.existsSync(jpg)) {
    console.log('✔ نسخة مضغوطة: ' + jpg + '  (' + (fs.statSync(jpg).size / 1024).toFixed(0) + ' كيلو)');
  } else {
    console.log('ℹ️ مفيش أداة ضغط متاحة (ImageMagick). الصورة كده كويسة.');
  }
}

console.log('\nالخطوة اللي بعدها:');
console.log('  1) افتح https://hiukim.github.io/mind-ar-js-doc/tools/compile وارفع صورة الصفحة، ونزّل الملف كـ book.mind');
console.log('  2) حط الملف في assets/targets/book.mind');
console.log('  3) ضيف الهدف في config/targets.json بـ targetIndex مطابق لترتيب الصور في المُجمِّع');
