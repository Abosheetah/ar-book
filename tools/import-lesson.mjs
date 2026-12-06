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

const args = process.argv.slice(2);
const flags = {};
const positional = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--min-width') flags.minWidth = parseInt(args[++i], 10);
  else if (args[i] === '--no-upscale') flags.noUpscale = true;
  else positional.push(args[i]);
}
const [src, lesson] = positional;
if (!src || !lesson) {
  console.error('الاستخدام: node tools/import-lesson.mjs <فولدر الدرس> "<اسم الدرس>" [--min-width 800] [--no-upscale]');
  process.exit(1);
}
const MIN_WIDTH = flags.minWidth || 800;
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

// ---------- فحص الدقة ----------
function imageSize(file) {
  const buf = fs.readFileSync(file);
  if (buf.length > 24 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      }
      i += 2 + len;
    }
  }
  return null;
}

function tryUpscale(file) {
  for (const tool of ['magick', 'convert']) {
    try {
      execFileSync(tool, [file, '-filter', 'Lanczos', '-resize', '200%', '-unsharp', '0x0.8+0.5+0.02', file], { stdio: 'ignore' });
      return true;
    } catch (e) { /* جرّب الأداة التانية */ }
  }
  return false;
}

const lowRes = [];
images.forEach((file, i) => {
  const ext = path.extname(file).toLowerCase().replace('.jpeg', '.jpg');
  const name = String(i + 1).padStart(2, '0') + ext;
  const dest = path.join(outDir, name);
  fs.copyFileSync(file, dest);

  const size = imageSize(dest);
  let note = '';
  if (size && size.w < MIN_WIDTH) {
    if (!flags.noUpscale && tryUpscale(dest)) {
      const after = imageSize(dest);
      note = '  ⚠️ دقة واطية (' + size.w + 'px) → اترفعت لـ' + (after ? after.w : '?') + 'px (تحسين شكلي بس)';
      lowRes.push(path.basename(file));
    } else {
      note = '  ⚠️ دقة واطية (' + size.w + 'px) — محتاج نسخة أصلية أحسن';
      lowRes.push(path.basename(file));
    }
  }
  console.log('✔ ' + name + '  ←  ' + path.basename(file) + (size ? '  [' + size.w + '×' + size.h + ']' : '') + note);
});

if (lowRes.length) {
  console.log('\n⚠️ صور دقتها أقل من ' + MIN_WIDTH + 'px: ' + lowRes.join('، '));
  console.log('   الـupscale بيحسّن الشكل على الشاشة بس، مش بيضيف تفاصيل للتتبّع.');
  console.log('   الأفضل: نسخة أصلية بدقة أعلى (من الكتاب/المصدر الأصلي أو صورة أوضح).');
}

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
