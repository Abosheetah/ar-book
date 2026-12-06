#!/usr/bin/env node
/**
 * يستورد فولدر درس (صور + ملف نص) جوه المستودع بالترتيب الصح.
 *
 * الاستخدام:
 *   node tools/import-lesson.mjs <فولدر الدرس> "<اسم الدرس>"
 *
 * مثال:
 *   node tools/import-lesson.mjs ~/Downloads/"الدرس الأول" "الدرس الأول"
 *
 * اللي بيعمله:
 *   - بينسخ الصور لـ assets/media/lessons/<اسم الدرس>/ ويسميها 01.png, 02.png …
 *     (الترتيب طبيعي: 1, 2, 10 — مش 1, 10, 2)
 *   - بيدوّر على ملف نص (txt أو md أو docx) جوه الفولدر ويحوّله لـ hints.txt
 *     (سطر لكل تلميح). التطبيق بيقرا الملف ده تلقائي ويستخدمه كتلميحات.
 *   - بيطبع أوامر git الجاهزة.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [src, lesson] = process.argv.slice(2);
if (!src || !lesson) {
  console.error('الاستخدام: node tools/import-lesson.mjs <فولدر الدرس> "<اسم الدرس>"');
  process.exit(1);
}
if (!fs.existsSync(src)) {
  console.error('مش لاقي الفولدر: ' + src);
  process.exit(1);
}

const IMG = /\.(png|jpe?g|webp|gif|avif|heic)$/i;
const TXT = /\.(txt|md|docx)$/i;

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

const files = walk(src);
const images = files.filter((f) => IMG.test(f)).sort((a, b) =>
  path.basename(a).localeCompare(path.basename(b), 'ar', { numeric: true, sensitivity: 'base' })
);
const texts = files.filter((f) => TXT.test(f));

if (!images.length) {
  console.error('مفيش صور في الفولدر ده: ' + src);
  process.exit(1);
}

const outDir = path.join('assets', 'media', 'lessons', lesson);
fs.mkdirSync(outDir, { recursive: true });

images.forEach((file, i) => {
  const ext = path.extname(file).toLowerCase().replace('.jpeg', '.jpg');
  const name = String(i + 1).padStart(2, '0') + ext;
  fs.copyFileSync(file, path.join(outDir, name));
  console.log('✔ ' + name + '  ←  ' + path.basename(file));
});

function docxToText(file) {
  const xml = execFileSync('unzip', ['-p', file, 'word/document.xml'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

if (texts.length) {
  const file = texts[0];
  let text;
  if (/\.docx$/i.test(file)) {
    try { text = docxToText(file); }
    catch (e) { console.error('⚠️ مش قادر أقرا الـdocx: ' + e.message); }
  } else {
    text = fs.readFileSync(file, 'utf8');
  }
  if (text) {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    fs.writeFileSync(path.join(outDir, 'hints.txt'), lines.join('\n') + '\n', 'utf8');
    console.log('✔ hints.txt  ←  ' + path.basename(file) + '  (' + lines.length + ' سطر)');
  }
} else {
  console.log('ℹ️ مفيش ملف نص في الفولدر — التلميحات هتتكتب يدوي في config/targets.json');
}

console.log('\nالخطوة اللي بعدها:');
console.log('  git add assets/media/lessons && git commit -m "صور ' + lesson + '" && git push');
