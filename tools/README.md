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
