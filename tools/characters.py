#!/usr/bin/env python3
"""يبني أهداف الشخصيات من characters/manifest.json:
- يقص كل شخصية من صفحتها (300 DPI) → assets/media/characters/<slug>.png
- يعمل نسخة شفافة (شيل الأبيض) → assets/media/sprites/<slug>.png
- يقرا النص اللي جنبها بـOCR عربي ويحسب الثقة
- يكتب config/characters.json

الاستخدام:  python3 tools/characters.py [--only slug1,slug2]
"""
import json, os, re, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TESS = os.environ.get('TESSDATA_DIR', '/tmp/tessdata')
MANIFEST = os.path.join(ROOT, 'characters', 'manifest.json')
OUT_CFG = os.path.join(ROOT, 'config', 'characters.json')
CHARS_DIR = os.path.join(ROOT, 'assets', 'media', 'characters')
SPRITES_DIR = os.path.join(ROOT, 'assets', 'media', 'sprites')
CACHE = os.path.join(tempfile.gettempdir(), 'char-pages')
MIN_CONF = 72


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, capture_output=True, text=True, **kw)


def page_png(pdf, page, dpi, cache=CACHE):
    os.makedirs(cache, exist_ok=True)
    out = os.path.join(cache, 'p%03d-%d' % (page, dpi))
    png = out + '.png'
    if not os.path.exists(png):
        run(['pdftoppm', '-f', str(page), '-l', str(page), '-r', str(dpi), '-png', pdf, out])
        # pdftoppm adds -NN suffix
        cand = out + '-%02d.png' % page
        if os.path.exists(cand):
            os.rename(cand, png)
    return png


def crop(src, box, dst, scale=1, upscale=None):
    x, y, w, h = box
    args = ['magick', src, '-crop', '%dx%d+%d+%d' % (w, h, x, y), '+repage']
    if upscale and upscale > 1:
        args += ['-filter', 'Lanczos', '-resize', '%d%%' % int(upscale * 100), '-unsharp', '0x0.8+0.6+0.02']
    args += [dst]
    run(args)


def sprite(src, dst):
    run(['magick', src, '-fuzz', '12%', '-transparent', 'white', '-trim', '+repage', dst])


def is_arabic_line(s):
    letters = sum(1 for c in s if '\u0600' <= c <= '\u06FF')
    digits = sum(1 for c in s if c.isdigit())
    return letters >= 8 and letters >= digits * 1.5


def ocr(png, box=None):
    target = png
    if box:
        target = os.path.join(tempfile.gettempdir(), 'ocr-%d.png' % os.getpid())
        crop(png, box, target)
    base = os.path.join(tempfile.gettempdir(), 'ocrout-%d' % os.getpid())
    run(['tesseract', target, base, '--tessdata-dir', TESS, '-l', 'ara', '--psm', '6',
         '-c', 'tessedit_create_tsv=1'])
    with open(base + '.tsv', encoding='utf-8') as fh:
        out = fh.read()
    lines, cur, confs = {}, [], []
    for row in out.splitlines()[1:]:
        f = row.split('\t')
        if len(f) < 12:
            continue
        try:
            conf = float(f[10])
        except ValueError:
            continue
        text = f[11].strip()
        key = (f[2], f[3], f[4])
        if text:
            lines.setdefault(key, []).append(text)
            if conf > 0:
                confs.append(conf)
    texts = []
    for key in sorted(lines, key=lambda k: (int(k[1]), int(k[2]))):
        s = ' '.join(lines[key]).strip()
        s = re.sub(r'\s+', ' ', s)
        if len(s) >= 3 and is_arabic_line(s):
            texts.append(s)
    mean = round(sum(confs) / len(confs), 1) if confs else 0.0
    return texts, mean


def main():
    only = None
    if '--only' in sys.argv:
        only = set(sys.argv[sys.argv.index('--only') + 1].split(','))
    man = json.load(open(MANIFEST, encoding='utf-8'))
    pdf = os.path.join(ROOT, man['pdf'])
    dpi = man.get('dpi', 300)
    os.makedirs(CHARS_DIR, exist_ok=True)
    os.makedirs(SPRITES_DIR, exist_ok=True)

    old = {}
    if os.path.exists(OUT_CFG):
        for e in json.load(open(OUT_CFG, encoding='utf-8')).get('targets', []):
            old[e.get('slug')] = e

    targets, report = [], []
    idx = man.get('firstTargetIndex', 10)
    for ch in man['characters']:
        if only and ch['slug'] not in only:
            continue
        png = page_png(pdf, ch['pdfPage'], dpi)
        char_png = os.path.join(CHARS_DIR, ch['slug'] + '.png')
        spr_png = os.path.join(SPRITES_DIR, ch['slug'] + '.png')
        crop(png, ch['box'], char_png, upscale=ch.get('upscale', 1.6))
        sprite(char_png, spr_png)
        texts, conf = ocr(png, ch.get('textBox'))
        prev = old.get(ch['slug'], {})
        entry = {
            'targetIndex': prev.get('targetIndex', idx),
            'kind': 'character',
            'slug': ch['slug'],
            'title': ch['title'],
            'lesson': ch.get('lesson', ''),
            'page': ch['printedPage'],
            'sprite': {'src': 'assets/media/sprites/%s.png' % ch['slug'], 'size': ch.get('spriteSize', 0.55),
                       'position': ch.get('spritePosition', [0, 0.02, 0.06]),
                       'idle': {'type': 'breathe', 'amplitude': 0.035, 'speed': 0.9}},
            'text': prev.get('text') or (texts[:2] if conf >= MIN_CONF else []),
            'ocrText': texts,
            'ocrConfidence': conf,
            'needsReview': (not prev.get('text')) and conf < MIN_CONF,
            'audio': prev.get('audio', ch.get('audio')),
            'textStyle': {'charsPerSecond': 20, 'holdMs': 2600, 'panel': {'width': 0.62, 'position': [0, 0.30, 0.10]}}
        }
        if not prev.get('text'):
            idx += 1
        targets.append(entry)
        report.append((ch['slug'], ch['printedPage'], conf, len(texts), texts[:1]))

    # keep entries that were skipped (--only)
    if only:
        for slug, e in old.items():
            if slug not in [t['slug'] for t in targets]:
                targets.append(e)

    json.dump({'targets': sorted(targets, key=lambda t: t['targetIndex'])},
              open(OUT_CFG, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    print('wrote', OUT_CFG, 'targets:', len(targets))
    for slug, page, conf, n, first in report:
        print('%-14s p%-3s conf=%-5s lines=%-3s %s' % (slug, page, conf, n, (first[0][:60] if first else '')))


if __name__ == '__main__':
    main()
