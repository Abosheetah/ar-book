/* الكتاب في الواقع المعزز — منطق التطبيق
   MindAR (تتبّع الصور) + A-Frame (العرض ثلاثي الأبعاد) */
(function () {
  'use strict';

  var DEG = Math.PI / 180;

  var state = {
    cfg: null,
    targets: [],
    scene: null,
    arSystem: null,
    current: null,
    lastFoundAt: 0,
    hintTimer: null,
    slideTimer: null,
    lostTimer: null
  };
  var el = {};

  function byId(id) { return document.getElementById(id); }

  function toast(text) {
    if (!el.toast) return;
    el.toast.textContent = text;
    el.toast.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.toast.classList.add('hidden'); }, 3200);
  }

  function setStatus(text) { if (el.introStatus) el.introStatus.textContent = text || ''; }

  function isSecure() {
    return location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  }

  function vec(a) { return a[0] + ' ' + a[1] + ' ' + a[2]; }

  function num(v, d) { return (typeof v === 'number' && isFinite(v)) ? v : d; }

  /* ================= مطابقة اسم الدرس ================= */

  var AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

  function normAr(v) {
    return String(v == null ? '' : v)
      .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/[\u0660-\u0669]/g, function (d) { return String(AR_DIGITS.indexOf(d)); })
      .replace(/[\u06F0-\u06F9]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
      .replace(/[\s\-_\.\u060C,]+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function lessonMatches(fileName, lessonNames) {
    var n = normAr(fileName);
    return lessonNames.some(function (l) {
      var ln = normAr(l);
      return ln && n.indexOf(ln) !== -1;
    });
  }

  function naturalCompare(a, b) {
    return String(a).localeCompare(String(b), 'ar', { numeric: true, sensitivity: 'base' });
  }

  function cacheGet(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (!obj || (obj.exp && obj.exp < Date.now())) return null;
      return obj.value;
    } catch (e) { return null; }
  }

  function cacheSet(key, value, minutes) {
    try {
      localStorage.setItem(key, JSON.stringify({ value: value, exp: Date.now() + minutes * 60000 }));
    } catch (e) { /* التخزين ممتلئ أو متوقف */ }
  }

  function listRepoTree(ad) {
    var key = 'tree:' + ad.repo + ':' + ad.branch;
    var cached = cacheGet(key);
    if (cached) return Promise.resolve(cached);
    var url = 'https://api.github.com/repos/' + ad.repo + '/git/trees/' +
      encodeURIComponent(ad.branch || 'main') + '?recursive=1';
    var timeout = new Promise(function (resolve) { setTimeout(function () { resolve(null); }, 6000); });
    var req = fetch(url, { headers: { 'Accept': 'application/vnd.github+json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !Array.isArray(data.tree)) return null;
        var paths = data.tree.filter(function (x) { return x.type === 'blob'; })
          .map(function (x) { return x.path; });
        cacheSet(key, paths, ad.cacheMinutes || 10);
        return paths;
      })
      .catch(function () { return null; });
    return Promise.race([req, timeout]);
  }

  function readRaw(ad, path) {
    var url = 'https://raw.githubusercontent.com/' + ad.repo + '/' +
      encodeURIComponent(ad.branch || 'main') + '/' + path.split('/').map(encodeURIComponent).join('/');
    return fetch(url).then(function (r) { return r.ok ? r.text() : null; }).catch(function () { return null; });
  }

  function parseLessonText(txt) {
    var out = [];
    String(txt || '').split(/\r?\n/).forEach(function (line) {
      var l = line.trim();
      if (!l || /^#/.test(l) || /^\|/.test(l)) return;
      l = l.replace(/^[-*\u2022\u25CF\d+\.\)]+\s*/, '').trim();
      if (!l) return;
      if (l.length > 200) {
        l.split(/(?<=[.!?\u061F])\s+/).forEach(function (sent) {
          var x = sent.trim();
          if (x.length > 3) out.push(x);
        });
      } else {
        out.push(l);
      }
    });
    return out.slice(0, 12);
  }

  function distribute(list, n) {
    var out = [];
    for (var i = 0; i < n; i++) out.push([]);
    if (!n) return out;
    list.forEach(function (h, i) { out[i % n].push(h); });
    return out;
  }

  function lessonFiles(paths, t, ad) {
    var prefix = String(ad.folder || 'assets/media/lessons').replace(/\/+$/, '') + '/';
    var names = [t.lesson].concat(t.lessonAliases || []).filter(Boolean).map(normAr);
    return paths.filter(function (p) {
      if (p.indexOf(prefix) !== 0) return false;
      var rel = p.slice(prefix.length);
      var segs = rel.split('/');
      var hay = normAr(segs.slice(0, -1).join(' ') + ' ' + segs[segs.length - 1]);
      return names.some(function (n) { return n && hay.indexOf(n) !== -1; });
    });
  }

  function captionFor(path, t) {
    var base = path.split('/').pop().replace(/\.[^.]+$/, '');
    var names = [t.lesson].concat(t.lessonAliases || []).filter(Boolean);
    names.forEach(function (l) {
      var re = new RegExp('^' + l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[-_\u060C,]*\\s*', 'i');
      base = base.replace(re, '');
    });
    base = base.replace(/^[\s\-_\u060C,]+/, '').trim();
    return /^\d+$/.test(base) ? '' : base;
  }

  function applyLessonDiscovery(cfg, targets) {
    var ad = cfg.autoDiscover;
    if (!ad || ad.enabled === false || !ad.repo) return Promise.resolve();
    var wanted = targets.filter(function (t) {
      return t.lesson || (t.lessonAliases || []).length;
    });
    if (!wanted.length) return Promise.resolve();

    return listRepoTree(ad).then(function (paths) {
      if (!paths) return;
      return Promise.all(wanted.map(function (t) {
        var mine = lessonFiles(paths, t, ad);
        var imgs = mine.filter(function (p) { return /\.(png|jpe?g|webp|gif|avif)$/i.test(p); })
          .sort(naturalCompare);
        var texts = mine.filter(function (p) { return /\.(txt|md)$/i.test(p); })
          .sort(function (a, b) {
            var score = function (p) { return /(hints|text|الدرس|نص)/i.test(p) ? 0 : 1; };
            return score(a) - score(b) || naturalCompare(a, b);
          });
        if (!imgs.length) return null;

        var defs = ad.defaults || {};
        var enters = [
          { type: 'pop', duration: 650 },
          { type: 'flip', duration: 780 },
          { type: 'slide', duration: 700 },
          { type: 'pop', duration: 520 }
        ];
        var idles = [
          { type: 'float', amplitude: 0.02, speed: 1 },
          { type: 'pulse', speed: 1 },
          { type: 'spin', speed: 0.8 },
          { type: 'float', amplitude: 0.026, speed: 0.75 }
        ];
        var build = function (hintSets) {
          var basePos = defs.position || [0, 0.22, 0.08];
          t.slides = imgs.map(function (p, i) {
            var cap = captionFor(p, t);
            return {
              type: 'image',
              src: p,
              caption: cap || ('صورة ' + (i + 1) + ' من ' + imgs.length),
              size: defs.size || 0.55,
              position: [basePos[0], basePos[1], basePos[2] + (i % 3) * 0.012],
              rotation: defs.rotation || [0, (i % 2 ? 6 : -6), 0],
              enter: (i === 0 && defs.enter) ? defs.enter : enters[i % enters.length],
              idle: (i === 0 && defs.idle) ? defs.idle : idles[i % idles.length],
              hints: hintSets ? hintSets[i] : (t.hints || [])
            };
          });
          t.discovered = imgs.length;
          if (texts.length) t.hintsSource = texts[0];
        };

        if (texts.length) {
          return readRaw(ad, texts[0]).then(function (txt) {
            var hints = parseLessonText(txt);
            build(hints.length ? distribute(hints, imgs.length) : null);
          });
        }
        build(null);
        return null;
      }));
    }).catch(function () { /* اختياري */ });
  }

  /* ================= الإعدادات ================= */

  function normalize(cfg) {
    var targets = (cfg.targets || []).slice().sort(function (a, b) {
      return num(a.targetIndex, 0) - num(b.targetIndex, 0);
    });

    targets.forEach(function (t) {
      var slides = t.slides;
      if (!slides) {
        slides = (t.images || []).map(function (im) {
          return { type: 'image', src: im.src, caption: im.caption };
        });
      }
      slides.forEach(function (s) {
        s.type = s.type === 'model' ? 'model' : 'image';
        s.size = num(s.size, 0.85);
        s.aspect = num(s.aspect, 1.5);
        s.position = s.position || [0, 0, num(s.depth, 0.06)];
        s.rotation = s.rotation || [0, 0, 0];
        s.enter = s.enter || {};
        s.enter.type = s.enter.type || 'pop';
        s.enter.duration = num(s.enter.duration, 650);
        s.enter.delay = num(s.enter.delay, 0);
        s.idle = s.idle || {};
        s.idle.type = s.idle.type || 'float';
        s.idle.amplitude = num(s.idle.amplitude, 0.015);
        s.idle.speed = num(s.idle.speed, 1);
        s.hints = s.hints || t.hints || [];
      });
      t.slides = slides;
      t.hintsPanel = t.hintsPanel || {};
      t.hintsPanel.width = num(t.hintsPanel.width, 0.95);
      t.hintsPanel.position = t.hintsPanel.position || [0, -0.30, 0.10];
      t.hintsPanel.enter = t.hintsPanel.enter || { type: 'pop', duration: 500 };
      t.holdMs = num(t.holdMs, 4000);
    });

    return targets;
  }

  function preloadImages(targets) {
    var jobs = [];
    targets.forEach(function (t) {
      t.slides.forEach(function (s) {
        if (s.type !== 'image') return;
        jobs.push(new Promise(function (resolve) {
          var img = new Image();
          img.onload = function () {
            s.aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
            resolve();
          };
          img.onerror = function () { resolve(); };
          img.src = s.src;
        }));
      });
    });
    return Promise.all(jobs);
  }

  async function boot() {
    el.intro = byId('intro');
    el.introStatus = byId('introStatus');
    el.startBtn = byId('startBtn');
    el.helpBtn = byId('helpBtn');
    el.stage = byId('stage');
    el.scanHint = byId('scanHint');
    el.panel = byId('panel');
    el.toast = byId('toast');

    var cfg;
    try {
      var res = await fetch('config/targets.json?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      cfg = await res.json();
    } catch (err) {
      setStatus('مش قادر أقرأ ملف الإعدادات config/targets.json — راجع خطوات النشر في README.');
      el.startBtn.textContent = 'مش جاهز';
      return;
    }

    state.cfg = cfg;
    if (cfg.appTitle) { byId('appTitle').textContent = cfg.appTitle; document.title = cfg.appTitle; }
    if (cfg.appSubtitle) byId('appSubtitle').textContent = cfg.appSubtitle;
    if (cfg.scanHint) el.scanHint.querySelector('p').textContent = cfg.scanHint;

    state.targets = normalize(cfg);
    try { await applyLessonDiscovery(cfg, state.targets); } catch (e) { /* اختياري */ }
    if (!state.targets.length) {
      setStatus('مفيش صفحات معرّفة في config/targets.json — ضيف صفحة واحدة على الأقل.');
      el.startBtn.textContent = 'مش جاهز';
      return;
    }

    el.startBtn.textContent = 'بنجهّز الصور…';
    state.targets.forEach(function (t) {
      t.slides.forEach(function (sl) {
        sl.type = sl.type === 'model' ? 'model' : 'image';
        sl.size = num(sl.size, 0.6);
        sl.aspect = num(sl.aspect, 1.5);
        sl.position = sl.position || [0, 0.22, 0.08];
        sl.rotation = sl.rotation || [0, 0, 0];
        sl.enter = sl.enter || { type: 'pop', duration: 650 };
        sl.idle = sl.idle || { type: 'float', amplitude: 0.02, speed: 1 };
        sl.hints = sl.hints || t.hints || [];
      });
      if (t.discovered) console.log('[AR] ' + t.discovered + ' صور من فولدر الدرس: ' + (t.lesson || ''));
    });
    await preloadImages(state.targets);

    if (!isSecure()) {
      setStatus('اللينك لازم يكون https عشان الكاميرا تشتغل (جيت هاب بيديك https تلقائي).');
    }
    el.startBtn.textContent = 'ابدأ الكاميرا';
    el.startBtn.disabled = false;
    el.startBtn.addEventListener('click', startAR);
    el.helpBtn.addEventListener('click', function () { window.open('docs/add-target.html', '_blank'); });
    bindPanel();
    setupPWA();
  }

  /* ================= المشهد ثلاثي الأبعاد ================= */

  AFRAME.registerComponent('billboard', {
    tick: function () {
      var cam = this.el.sceneEl && this.el.sceneEl.camera;
      if (!cam) return;
      var p = new AFRAME.THREE.Vector3();
      cam.getWorldPosition(p);
      this.el.object3D.lookAt(p);
    }
  });

  function buildScene() {
    var assets = '';
    var anchors = '';

    state.targets.forEach(function (t) {
      var ti = t.targetIndex;
      var inner = '';

      t.slides.forEach(function (s, i) {
        if (s.type === 'image') {
          assets += '<img id="tex-' + ti + '-' + i + '" src="' + s.src + '" crossorigin="anonymous">';
          inner +=
            '<a-plane id="slide-' + ti + '-' + i + '"' +
            ' width="' + s.size + '" height="' + (s.size / s.aspect) + '"' +
            ' position="' + vec(s.position) + '" rotation="' + vec(s.rotation) + '"' +
            ' visible="false"' +
            ' material="shader: flat; transparent: true; opacity: 0; side: double; src: #tex-' + ti + '-' + i + '">' +
            '</a-plane>';
        } else {
          inner +=
            '<a-entity id="slide-' + ti + '-' + i + '" gltf-model="url(' + s.src + ')"' +
            ' position="' + vec(s.position) + '" rotation="' + vec(s.rotation) + '"' +
            ' scale="' + s.size + ' ' + s.size + ' ' + s.size + '"' +
            ' visible="false"></a-entity>';
        }
      });

      inner += '<a-entity id="hint-' + ti + '" billboard position="' + vec(t.hintsPanel.position) + '" visible="false"></a-entity>';

      anchors += '<a-entity id="anchor-' + ti + '" mindar-image-target="targetIndex: ' + ti + '">' + inner + '</a-entity>';
    });

    var html =
      '<a-scene id="arScene"' +
        ' mindar-image="imageTargetSrc: ' + state.cfg.mindFile + '; autoStart: false; uiLoading: no; uiScanning: no; uiError: no; maxTrack: 1; filterMinCF: 0.0001; filterBeta: 0.001; missTolerance: 6; warmupTolerance: 6"' +
        ' color-space="sRGB" renderer="colorManagement: true, physicallyCorrectLights"' +
        ' vr-mode-ui="enabled: false" device-orientation-permission-ui="enabled: false">' +
        '<a-assets>' + assets + '</a-assets>' +
        '<a-camera position="0 0 0" look-controls="enabled: false"></a-camera>' +
        anchors +
      '</a-scene>';

    el.stage.innerHTML = html;
    var scene = byId('arScene');
    state.scene = scene;

    state.targets.forEach(function (t) {
      var anchor = byId('anchor-' + t.targetIndex);
      if (!anchor) return;
      anchor.addEventListener('targetFound', function () { onFound(t); });
      anchor.addEventListener('targetLost', function () { onLost(t); });
    });

    scene.addEventListener('arError', function (ev) {
      showCameraError((ev.detail && ev.detail.error) || 'VIDEO_FAIL');
    });

    scene.addEventListener('loaded', function () {
      state.arSystem = scene.systems['mindar-image-system'];
      el.intro.classList.add('hidden');
      el.scanHint.classList.remove('hidden');
      try { state.arSystem.start(); } catch (e) { showCameraError(e && e.message); }
    });
  }

  function startAR() {
    if (state.scene && state.arSystem) {
      el.intro.classList.add('hidden');
      el.scanHint.classList.remove('hidden');
      try { state.arSystem.start(); } catch (e) { showCameraError(e && e.message); }
      return;
    }
    el.startBtn.disabled = true;
    el.startBtn.textContent = 'بنجهّز الكاميرا…';
    buildScene();
  }

  function showCameraError(detail) {
    el.scanHint.classList.add('hidden');
    el.panel.classList.add('hidden');
    el.intro.classList.remove('hidden', 'fade-out');
    el.startBtn.disabled = false;
    el.startBtn.textContent = 'حاول تاني';
    var msg = 'الكاميرا مش راضية تشتغل. اتأكد إن اللينك https، وإنك وافقت على إذن الكاميرا، ومفيش تطبيق تاني بيستخدمها.';
    if (String(detail || '').indexOf('VIDEO') === 0) msg = 'المتصفح رفض فتح الكاميرا. اضغط "حاول تاني" ووافق على الإذن.';
    setStatus(msg);
  }

  /* ================= أنيميشن ================= */

  function easeOutCubic(p) { return 1 - Math.pow(1 - p, 3); }
  function easeOutBack(p) { var c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2); }

  function setOpacity(elx, v) {
    var mesh = elx.getObject3D('mesh');
    var done = false;
    if (mesh && mesh.material) {
      mesh.material.transparent = true;
      mesh.material.opacity = v;
      done = true;
    }
    if (!done) {
      elx.object3D.traverse(function (o) {
        if (o.material) {
          o.material.transparent = true;
          o.material.opacity = v;
        }
      });
    }
  }

  function runEnter(elx, s, done) {
    var node = elx.object3D;
    var enter = s.enter || {};
    var dur = num(enter.duration, 650);
    var delay = num(enter.delay, 0);
    var type = enter.type || 'pop';
    var base = node.userData.baseScale || new AFRAME.THREE.Vector3(1, 1, 1);
    var basePos = node.userData.basePosition || node.position.clone();
    var baseRot = node.userData.baseRotation || node.rotation.clone();
    var token = (node.userData.token = (node.userData.token || 0) + 1);

    function frame(ts) {
      if (node.userData.token !== token) return;
      var p = Math.min(1, (ts - start) / dur);
      var e = easeOutCubic(p);
      if (type === 'pop') {
        var k = easeOutBack(p);
        node.scale.set(base.x * k, base.y * k, base.z * k);
      } else if (type === 'flip') {
        node.rotation.y = baseRot.y + (1 - e) * 80 * DEG;
      } else if (type === 'slide') {
        node.position.set(basePos.x, basePos.y, basePos.z - (1 - e) * 0.2);
      }
      setOpacity(elx, e);
      if (p < 1) requestAnimationFrame(frame);
      else if (done) done();
    }

    if (type === 'pop') node.scale.set(base.x * 0.01, base.y * 0.01, base.z * 0.01);
    if (type === 'flip') node.rotation.y = baseRot.y + 80 * DEG;
    if (type === 'slide') node.position.set(basePos.x, basePos.y, basePos.z - 0.2);
    setOpacity(elx, 0);

    var start = null;
    function begin(ts) {
      if (start === null) start = ts;
      frame(ts);
    }
    setTimeout(function () { requestAnimationFrame(begin); }, delay);
  }

  function startIdle(elx, s) {
    var node = elx.object3D;
    var idle = s.idle || {};
    var type = idle.type || 'float';
    var speed = num(idle.speed, 1);
    var amp = num(idle.amplitude, 0.015);
    var base = node.userData.baseScale;
    var basePos = node.userData.basePosition;
    var baseRot = node.userData.baseRotation;

    elx.removeAttribute('animation__idle');
    if (type === 'float') {
      elx.setAttribute('animation__idle',
        'property: position; from: ' + vec([basePos.x, basePos.y, basePos.z]) +
        '; to: ' + vec([basePos.x, basePos.y + amp, basePos.z]) +
        '; dir: alternate; loop: true; dur: ' + Math.round(2400 / speed) + '; easing: easeInOutSine');
    } else if (type === 'spin') {
      elx.setAttribute('animation__idle',
        'property: rotation; to: ' + vec([baseRot.x, baseRot.y + 360, baseRot.z]) +
        '; loop: true; dur: ' + Math.round(9000 / speed) + '; easing: linear');
    } else if (type === 'pulse') {
      elx.setAttribute('animation__idle',
        'property: scale; to: ' + vec([base.x * 1.06, base.y * 1.06, base.z * 1.06]) +
        '; dir: alternate; loop: true; dur: ' + Math.round(1700 / speed) + '; easing: easeInOutSine');
    }
  }

  function prepareNode(id, pos, rot, scale) {
    var node = byId(id) && byId(id).object3D;
    if (!node) return null;
    node.userData.basePosition = new AFRAME.THREE.Vector3(pos[0], pos[1], pos[2]);
    node.userData.baseRotation = new AFRAME.THREE.Vector3(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG);
    node.userData.baseScale = new AFRAME.THREE.Vector3(scale, scale, scale);
    return node;
  }

  /* ================= لوحة التلميحات ثلاثية الأبعاد ================= */

  function wrapLines(ctx, text, maxWidth) {
    var words = String(text).split(/\s+/);
    var lines = [];
    var line = '';
    words.forEach(function (w) {
      var test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    });
    if (line) lines.push(line);
    return lines;
  }

  function makeHintCanvas(label, text) {
    var W = 1024;
    var pad = 40;
    var fs = 44;
    var lh = Math.round(fs * 1.55);
    var tmp = document.createElement('canvas');
    var tctx = tmp.getContext('2d');
    tctx.font = '400 ' + fs + 'px "Cairo","Noto Sans Arabic",sans-serif';
    var lines = wrapLines(tctx, text, W - pad * 2);

    var H = pad * 2 + lh * 0.9 + lines.length * lh;
    var canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = Math.max(150, H);
    var ctx = canvas.getContext('2d');
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';

    var cw = canvas.width, ch = canvas.height, r = 26;
    ctx.fillStyle = 'rgba(9,17,28,0.90)';
    ctx.strokeStyle = 'rgba(34,211,166,0.9)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(r, 0); ctx.lineTo(cw - r, 0); ctx.quadraticCurveTo(cw, 0, cw, r);
    ctx.lineTo(cw, ch - r); ctx.quadraticCurveTo(cw, ch, cw - r, ch);
    ctx.lineTo(r, ch); ctx.quadraticCurveTo(0, ch, 0, ch - r);
    ctx.lineTo(0, r); ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    var y = pad;
    ctx.font = '700 ' + Math.round(fs * 0.85) + 'px "Cairo","Noto Sans Arabic",sans-serif';
    ctx.fillStyle = '#22d3a6';
    ctx.fillText(label, cw - pad, y);
    y += Math.round(lh * 0.9);

    ctx.font = '400 ' + fs + 'px "Cairo","Noto Sans Arabic",sans-serif';
    ctx.fillStyle = '#eaf2fb';
    lines.forEach(function (l) {
      ctx.fillText(l, cw - pad, y);
      y += lh;
    });

    return { canvas: canvas, aspect: canvas.width / canvas.height };
  }

  function updateHintPanel(t, slide, hintIndex) {
    var holder = byId('hint-' + t.targetIndex);
    if (!holder) return;
    var hints = slide.hints || [];
    if (!hints.length) {
      holder.setAttribute('visible', false);
      return;
    }
    var i = Math.max(0, Math.min(hints.length - 1, hintIndex || 0));
    var label = hints.length > 1 ? ('تلميح ' + (i + 1) + ' من ' + hints.length) : 'تلميح';
    var made = makeHintCanvas(label, hints[i]);

    var width = t.hintsPanel.width;
    var height = width / made.aspect;

    var old = holder.getObject3D('mesh');
    if (old) {
      if (old.geometry) old.geometry.dispose();
      if (old.material && old.material.map) old.material.map.dispose();
      if (old.material) old.material.dispose();
    }

    var tex = new AFRAME.THREE.CanvasTexture(made.canvas);
    tex.needsUpdate = true;
    tex.colorSpace = AFRAME.THREE.SRGBColorSpace;

    var geo = new AFRAME.THREE.PlaneGeometry(width, height);
    var mat = new AFRAME.THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0, side: AFRAME.THREE.DoubleSide, depthTest: false });
    holder.setObject3D('mesh', new AFRAME.THREE.Mesh(geo, mat));

    var pos = t.hintsPanel.position;
    holder.setAttribute('position', vec(pos));
    holder.setAttribute('visible', true);
    holder.object3D.position.set(pos[0], pos[1], pos[2]);

    runEnter(holder, { enter: t.hintsPanel.enter || { type: 'pop', duration: 500 } });
  }

  function startHintCycle(t, slide) {
    clearInterval(state.hintTimer);
    state.hintTimer = null;
    var hints = slide.hints || [];
    if (!hints.length) return;
    var i = 0;
    updateHintPanel(t, slide, 0);
    if (hints.length < 2) return;
    state.hintTimer = setInterval(function () {
      i += 1;
      if (i >= hints.length) {
        clearInterval(state.hintTimer);
        state.hintTimer = null;
        return;
      }
      updateHintPanel(t, slide, i);
      var line = byId('hintLine');
      if (line) {
        line.textContent = hints[i];
        line.className = 'hint-line';
        void line.offsetWidth;
        line.className = 'hint-line';
      }
    }, state.cfg.hintIntervalMs || 1800);
  }

  /* ================= أحداث التتبّع ================= */

  function onFound(t) {
    clearTimeout(state.lostTimer);
    var same = state.current && state.current.target.targetIndex === t.targetIndex;
    var quick = (Date.now() - state.lastFoundAt) < 4000;

    if (!same || !quick) {
      state.current = { target: t, index: 0, hint: 0 };
      byId('panelTitle').textContent = t.title || '';
      showSlide();
      startSlideCycle();
    }
    state.lastFoundAt = Date.now();
    el.scanHint.classList.add('hidden');
    el.panel.classList.remove('hidden');
  }

  function onLost() {
    clearTimeout(state.lostTimer);
    state.lostTimer = setTimeout(function () {
      hidePanel();
      if (state.scene) el.scanHint.classList.remove('hidden');
    }, state.cfg.lostGraceMs || 2200);
  }

  function hidePanel() {
    el.panel.classList.add('hidden');
    clearInterval(state.slideTimer);
    clearInterval(state.hintTimer);
    state.slideTimer = null;
    state.hintTimer = null;
    if (state.current) {
      state.current.target.slides.forEach(function (s, k) {
        var e2 = byId('slide-' + state.current.target.targetIndex + '-' + k);
        if (e2) e2.setAttribute('visible', false);
      });
    }
    state.current = null;
  }

  /* ================= عرض الشرائح ================= */

  function showSlide() {
    var cur = state.current;
    if (!cur) return;
    var t = cur.target;
    var i = cur.index;

    t.slides.forEach(function (s, k) {
      var id = 'slide-' + t.targetIndex + '-' + k;
      var node = byId(id) && byId(id).object3D;
      if (!node) return;
      if (k !== i) {
        byId(id).setAttribute('visible', false);
        byId(id).removeAttribute('animation__idle');
        return;
      }

      byId(id).setAttribute('visible', true);
      var pos = s.position;
      var rot = s.rotation;
      var sc = s.type === 'model' ? s.size : 1;
      node.userData.basePosition = new AFRAME.THREE.Vector3(pos[0], pos[1], pos[2]);
      node.userData.baseRotation = new AFRAME.THREE.Vector3(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG);
      node.userData.baseScale = new AFRAME.THREE.Vector3(sc, sc, sc);
      node.position.set(pos[0], pos[1], pos[2]);
      node.rotation.set(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG);
      node.scale.set(sc, sc, sc);

      runEnter(byId(id), s, function () { startIdle(byId(id), s); });
    });

    startHintCycle(t, t.slides[i] || {});
    updateDomPanel(t, t.slides[i] || {});
  }

  function updateDomPanel(t, slide) {
    var img = byId('panelImg');
    var caption = byId('panelCaption');

    if (img && slide.type === 'image' && slide.src) {
      img.style.display = '';
      var anim = 'anim-' + (slide.enter && slide.enter.type ? slide.enter.type : 'fade');
      img.className = '';
      img.src = slide.src;
      void img.offsetWidth;
      img.className = anim;
    } else if (img) {
      img.style.display = 'none';
    }
    if (caption) caption.textContent = slide.caption || '';

    var dots = byId('dots');
    dots.innerHTML = '';
    if (t.slides.length > 1) {
      t.slides.forEach(function (_, k) {
        var d = document.createElement('span');
        d.className = 'dot' + (k === state.current.index ? ' on' : '');
        dots.appendChild(d);
      });
    }

    var line = byId('hintLine');
    if (line) {
      var hints = slide.hints || [];
      line.textContent = hints.length ? hints[0] : '';
      line.style.display = hints.length ? '' : 'none';
      line.className = 'hint-line';
    }
    byId('nextBtn').style.display = t.slides.length > 1 ? '' : 'none';
  }

  function startSlideCycle() {
    clearInterval(state.slideTimer);
    state.slideTimer = null;
    var cur = state.current;
    if (!cur) return;
    var t = cur.target;
    if (t.slides.length < 2 || t.autoPlay === false) return;
    state.slideTimer = setInterval(function () {
      if (!state.current) return;
      state.current.index = (state.current.index + 1) % t.slides.length;
      showSlide();
    }, t.holdMs);
  }

  function bindPanel() {
    byId('panelClose').addEventListener('click', function () {
      hidePanel();
      if (state.scene) el.scanHint.classList.remove('hidden');
    });
    byId('nextBtn').addEventListener('click', function () {
      var cur = state.current;
      if (!cur) return;
      cur.index = (cur.index + 1) % cur.target.slides.length;
      showSlide();
      startSlideCycle();
    });
  }

  /* ================= تطبيق مثبّت (PWA) ================= */

  function setupPWA() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function (e) {
          console.warn('service worker failed', e && e.message);
        });
      });
    }

    var installBtn = byId('installBtn');
    var deferred = null;

    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferred = e;
      installBtn.classList.remove('hidden');
    });

    installBtn.addEventListener('click', async function () {
      if (!deferred) return;
      deferred.prompt();
      try { await deferred.userChoice; } catch (e) {}
      deferred = null;
      installBtn.classList.add('hidden');
    });

    window.addEventListener('appinstalled', function () {
      installBtn.classList.add('hidden');
      toast('تم تثبيت التطبيق على جهازك');
    });

    var ua = navigator.userAgent || '';
    var isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var standalone = window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    if (isIOS && !standalone) {
      installBtn.textContent = 'إزاي تحطه على الشاشة الرئيسية (آيفون)';
      installBtn.classList.remove('hidden');
      installBtn.addEventListener('click', function () {
        toast('من Safari: زر المشاركة ثم «إضافة إلى الشاشة الرئيسية»');
      }, { once: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
