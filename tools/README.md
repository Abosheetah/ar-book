# أدوات مساعدة

## pdf-page.mjs

يطلّع صفحة من PDF كصورة PNG بدقة 300 DPI (ونسخة JPG مضغوطة لو الحجم كبير)، وكمان يبحث عن رقم الصفحة بكلمة من الدرس.

```bash
# استخراج صفحة
node tools/pdf-page.mjs كتاب.pdf 14

# استخراج بدقة أعلى أو أقل
node tools/pdf-page.mjs كتاب.pdf 14 --dpi 400

# تدوير على الصفحة اللي فيها الدرس
node tools/pdf-page.mjs كتاب.pdf scan "دورة الماء"
```

محتاج **poppler-utils** (`pdftoppm` و`pdftotext`). على لينكس: `apt install poppler-utils`، على ماك: `brew install poppler`، وعلى ويندوز نزّل poppler وضيف مجلد `bin` للـPATH.

## ترجمة الأهداف (ملف .mind)

أسهل طريقة من غير أي تنصيب: [مُجمِّع صور MindAR](https://hiukim.github.io/mind-ar-js-doc/tools/compile) في المتصفح.
ارفع صور الصفحات بالترتيب، نزّل `targets.mind`، وحطّه في `assets/targets/book.mind`.

## import-lesson.mjs

يستورد فولدر درس كامل (صور + ملف نص) جوه `assets/media/lessons/<اسم الدرس>/`:

```bash
node tools/import-lesson.mjs ~/Downloads/"الدرس الأول" "الدرس الأول"
```

- بيرتّب الصور ويسميها `01.png`, `02.png` … (ترتيب طبيعي).
- بيحوّل ملف النص (txt / md / docx) لـ`hints.txt` — سطر لكل تلميح.
- **بيفحص دقة كل صورة**: أي صورة أقل من `--min-width` (افتراضي 800px) بيتعلّم عليها، وبيتعملها upscale (Lanczos + unsharp) لو ImageMagick متاح.
- بيطبع أوامر git الجاهزة للرفع.

```bash
node tools/import-lesson.mjs ~/Downloads/"الدرس الأول" "الدرس الأول" --min-width 1000
node tools/import-lesson.mjs ~/Downloads/"الدرس الأول" "الدرس الأول" --no-upscale
```

> الـupscale بيحسّن شكل الصورة على الشاشة، لكنه **مش بيضيف تفاصيل** — التتبّع بيعتمد على التفاصيل الأصلية. لو صورة العرض دقتها واطية والأصل مش موجود، الأفضل صورة أوضح.

### لو الصورة منقولة من كتاب أو ستوك

لو الصورة شكلها رسم توضيحي/صورة ستوك (مش صورة خاصة)، بندوّر على الأصل بدقة أعلى (بحث بالصورة أو باسم الرسم) ونستخدم النسخة الأصلية لو لقيناها بنسبة تشابه عالية. لو مالقيناش، بنسأل صاحب المشروع عن نسخة أصلية أو صورة بدقة أعلى بدل ما نرفّع صورة واطية.
