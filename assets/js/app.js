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
        s.type = (s.type === 'model' || s.type === 'sprite') ? s.type : 'image';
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
      t.kind = t.kind === 'character' ? 'character' : 'page';
      t.audio = t.audio || null;
      var txt = t.text;
      t.lines = (Array.isArray(txt) ? txt : (txt ? [txt] : (t.lines || []))).filter(Boolean);
      t.textStyle = t.textStyle || {};
      t.textStyle.charsPerSecond = num(t.textStyle.charsPerSecond, 20);
      t.textStyle.holdMs = num(t.textStyle.holdMs, 2600);
      t.textStyle.panel = t.textStyle.panel || {};
      t.textStyle.panel.width = num(t.textStyle.panel.width, 0.62);
      t.textStyle.panel.position = t.textStyle.panel.position || [0, 0.32, 0.10];
      t.textStyle.panel.enter = t.textStyle.panel.enter || { type: 'slide', duration: 500 };
      if (t.rig && t.rig.parts && t.rig.parts.length) {
        t.rig.parts.forEach(function (rp) {
          rp.size = num(rp.size, 0.3);
          rp.position = rp.position || [0, 0, 0.05];
          rp.rotation = rp.rotation || [0, 0, 0];
        });
        t.rig.cycleMs = num(t.rig.cycleMs, 4500);
      }
      if (t.sprite) {
        t.sprite.size = num(t.sprite.size, 0.6);
        t.sprite.position = t.sprite.position || [0, 0, 0.06];
      }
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
      (t.animals || []).forEach(function (an) {
        jobs.push(new Promise(function (resolve) {
          var ai = new Image();
          ai.onload = function () { an.aspect = ai.naturalWidth / Math.max(1, ai.naturalHeight); resolve(); };
          ai.onerror = function () { resolve(); };
          ai.src = an.src;
        }));
      });
      if (t.rig && t.rig.parts) {
        t.rig.parts.forEach(function (rp) {
          jobs.push(new Promise(function (resolve) {
            var ri = new Image();
            ri.onload = function () { rp.aspect = ri.naturalWidth / Math.max(1, ri.naturalHeight); resolve(); };
            ri.onerror = function () { resolve(); };
            ri.src = rp.src;
          }));
        });
      }
      ((t.sprites && t.sprites.length) ? t.sprites : []).forEach(function (sp) {
        jobs.push(new Promise(function (resolve) {
          var im2 = new Image();
          im2.onload = function () { sp.aspect = im2.naturalWidth / Math.max(1, im2.naturalHeight); resolve(); };
          im2.onerror = function () { resolve(); };
          im2.src = sp.src;
        }));
      });
      if (t.sprite && t.sprite.src) {
        jobs.push(new Promise(function (resolve) {
          var si = new Image();
          si.onload = function () { t.sprite.aspect = si.naturalWidth / Math.max(1, si.naturalHeight); resolve(); };
          si.onerror = function () { resolve(); };
          si.src = t.sprite.src;
        }));
      }
      t.slides.forEach(function (s) {
        if (s.type === 'model') return;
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

    try {
      var cres = await fetch('config/characters.json?t=' + Date.now(), { cache: 'no-store' });
      if (cres.ok) {
        var cjson = await cres.json();
        if (cjson && cjson.targets && cjson.targets.length) {
          cfg.targets = (cfg.targets || []).concat(cjson.targets);
          state.cfg = cfg;
          console.log('[AR] شخصيات: ' + cjson.targets.length);
        }
      }
    } catch (e) { /* ملف الشخصيات اختياري */ }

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
        sl.type = (sl.type === 'model' || sl.type === 'sprite') ? sl.type : 'image';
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
    state.scanTipTimer = setTimeout(function () {
      if (state.foundAny) return;
      var p = el.scanHint && el.scanHint.querySelector('p');
      if (p) p.innerHTML = 'لسه مش شايف الهدف. قرّب أو ابعد الكاميرا شوية، ونوّر الورقة كويس، وثبّت الموبايل ثانية.';
    }, 12000);
    el.helpBtn.addEventListener('click', function () { window.open('docs/add-target.html', '_blank'); });
    bindPanel();
    bindSound();
    bindTaps();
    bindEnergy();
    bindCamError();
    if (inAppBrowser()) {
      var iab = inAppBrowser();
      var t1 = byId('camErrTitle'), tx = byId('camErrText');
      if (t1 && tx) {
        t1.textContent = 'افتح اللينك بره ' + iab;
        tx.textContent = 'أنت فاتح الصفحة جوه ' + iab + '، والكاميرا مش هتشتغل جواها. دوس «افتح في المتصفح» أو انسخ اللينك والصقه في كروم أو سفاري.';
        byId('camError').classList.remove('hidden');
      }
    }
    setupPWA();
  }

  function bindCamError() {
    var box = byId('camError');
    if (!box) return;
    var rb = byId('retryBtn'), ob = byId('openBrowserBtn'), cb = byId('copyLinkBtn');
    if (rb) rb.addEventListener('click', function () { box.classList.add('hidden'); startAR(); });
    if (ob) ob.addEventListener('click', openInBrowser);
    if (cb) cb.addEventListener('click', copyLink);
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

      if (t.rig && t.rig.parts && t.rig.parts.length) {
        var cw = (t.rig.canvas && t.rig.canvas[0]) || 540;
        var chh = (t.rig.canvas && t.rig.canvas[1]) || 605;
        var RW = num((t.rig.size && t.rig.size[0]), 0.126);
        var RH = num((t.rig.size && t.rig.size[1]), 0.141);
        var org = t.rig.origin || [0, 0];
        var byId2 = {};
        t.rig.parts.forEach(function (rp) { byId2[rp.id] = rp; });
        var k = 0;
        t.rig.parts.forEach(function (rp) {
          if (rp.id === 'eyes_open' || rp.id === 'eyes_closed') return;
          var piv = rp.pivot || [cw / 2, chh / 2];
          var plx = (piv[0] / cw - 0.5) * RW;
          var ply = (0.5 - piv[1] / chh) * RH;
          var parentPos = [org[0] + plx, org[1] + ply, num(rp.z, 0.001 * (k + 1))];
          rp._parentPos = parentPos;
          rp._childPos = [-plx, -ply, 0];
          assets += '<img id="rtex-' + ti + '-' + k + '" src="' + rp.src + '" crossorigin="anonymous">';
          var child = '<a-plane id="rigp-' + ti + '-' + rp.id + '" width="' + RW + '" height="' + RH + '"' +
            ' position="' + vec(rp._childPos) + '"' +
            ' material="shader: flat; transparent: true; opacity: 0; side: double; alphaTest: 0.02; depthWrite: false; src: #rtex-' + ti + '-' + k + '"></a-plane>';
          if (rp.id === 'head' && byId2.eyes_open && byId2.eyes_closed) {
            var eo = byId2.eyes_open, ec = byId2.eyes_closed;
            assets += '<img id="rtex-' + ti + '-eo" src="' + eo.src + '" crossorigin="anonymous">';
            assets += '<img id="rtex-' + ti + '-ec" src="' + ec.src + '" crossorigin="anonymous">';
            var ez = num(eo.z, 0.007);
            child += '<a-plane id="rige-' + ti + '-open" width="' + RW + '" height="' + RH + '" position="0 0 ' + (ez - parentPos[2]).toFixed(4) + '" material="shader: flat; transparent: true; opacity: 0; side: double; alphaTest: 0.02; depthWrite: false; src: #rtex-' + ti + '-eo"></a-plane>';
            child += '<a-plane id="rige-' + ti + '-closed" width="' + RW + '" height="' + RH + '" position="0 0 ' + (ez - parentPos[2] + 0.0005).toFixed(4) + '" visible="false" material="shader: flat; transparent: true; opacity: 0; side: double; alphaTest: 0.02; depthWrite: false; src: #rtex-' + ti + '-ec"></a-plane>';
          }
          inner += '<a-entity id="rig-' + ti + '-' + rp.id + '" position="' + vec(parentPos) + '" visible="false">' + child + '</a-entity>';
          k += 1;
        });
        inner += '<a-entity id="ctext-' + ti + '" billboard position="' + vec(t.textStyle.panel.position) + '" visible="false"></a-entity>';
        anchors += '<a-entity id="anchor-' + ti + '" mindar-image-target="targetIndex: ' + ti + '">' + inner + '</a-entity>';
        return;
      }

      if (t.kind === 'character') {
        if (t.sprite && t.sprite.src) {
          var sw = t.sprite.size;
          var shh = sw / (t.sprite.aspect || 1);
          var spp = t.sprite.position.slice();
          if (t.sprite.anchorBottom !== false) spp[1] = spp[1] - shh / 2;
          t.sprite._pos = spp;
          assets += '<img id="ctex-' + ti + '" src="' + t.sprite.src + '" crossorigin="anonymous">';
          inner +=
            '<a-plane id="char-' + ti + '"' +
            ' width="' + sw + '" height="' + shh + '"' +
            ' position="' + vec(spp) + '" rotation="' + vec(t.sprite.rotation || [0, 0, 0]) + '"' +
            ' visible="false"' +
            ' material="shader: flat; transparent: true; opacity: 0; side: double; alphaTest: 0.04; depthWrite: false; src: #ctex-' + ti + '">' +
            '</a-plane>';
        }
        inner += '<a-entity id="ctext-' + ti + '" billboard position="' + vec(t.textStyle.panel.position) + '" visible="false"></a-entity>';
        anchors += '<a-entity id="anchor-' + ti + '" mindar-image-target="targetIndex: ' + ti + '">' + inner + '</a-entity>';
        return;
      }

      t.slides.forEach(function (s, i) {
        if (s.type === 'image' || s.type === 'sprite') {
          var sh = s.size / (s.aspect || 1);
          var spos = s.position.slice();
          if (s.type === 'sprite' && s.anchorBottom !== false) spos[1] = spos[1] - sh / 2;
          s._pos = spos;
          assets += '<img id="tex-' + ti + '-' + i + '" src="' + s.src + '" crossorigin="anonymous">';
          inner +=
            '<a-plane id="slide-' + ti + '-' + i + '"' +
            ' width="' + s.size + '" height="' + sh + '"' +
            ' position="' + vec(spos) + '" rotation="' + vec(s.rotation) + '"' +
            ' visible="false"' +
            ' material="shader: flat; transparent: true; opacity: 0; side: double;' +
            (s.type === 'sprite' ? ' alphaTest: 0.04; depthWrite: false;' : '') +
            ' src: #tex-' + ti + '-' + i + '">' +
            '</a-plane>';
        } else {
          inner +=
            '<a-entity id="slide-' + ti + '-' + i + '" gltf-model="url(' + s.src + ')"' +
            ' position="' + vec(s.position) + '" rotation="' + vec(s.rotation) + '"' +
            ' scale="' + s.size + ' ' + s.size + ' ' + s.size + '"' +
            ' visible="false"></a-entity>';
        }
      });

      var spriteList = (t.sprites && t.sprites.length) ? t.sprites : (t.sprite && t.sprite.src ? [t.sprite] : []);
      spriteList.forEach(function (sp, si) {
        if (!sp || !sp.src) return;
        var sid = 'char-' + ti + (si ? '-' + si : '');
        sp._elId = sid;
        var psw = num(sp.size, 0.2);
        var psh = psw / (sp.aspect || 1);
        var psp = (sp.position || [0, 0, 0.05]).slice();
        if (sp.anchorBottom !== false) psp[1] = psp[1] - psh / 2;
        sp._pos = psp;
        assets += '<img id="ctex-' + ti + '-' + si + '" src="' + sp.src + '" crossorigin="anonymous">';
        inner +=
          '<a-plane id="' + sid + '" width="' + psw + '" height="' + psh + '"' +
          ' position="' + vec(psp) + '" rotation="' + vec(sp.rotation || [0, 0, 0]) + '"' +
          ' visible="false"' +
          ' material="shader: flat; transparent: true; opacity: 0; side: double; alphaTest: 0.04; depthWrite: false; src: #ctex-' + ti + '-' + si + '">' +
          '</a-plane>';
      });
      if (spriteList.length && t.lines && t.lines.length) {
        inner += '<a-entity id="ctext-' + ti + '" billboard position="' + vec(t.textStyle.panel.position) + '" visible="false"></a-entity>';
      }
      if (false && t.sprite && t.sprite.src) {
        var psw = t.sprite.size;
        var psh = psw / (t.sprite.aspect || 1);
        var psp = t.sprite.position.slice();
        if (t.sprite.anchorBottom !== false) psp[1] = psp[1] - psh / 2;
        t.sprite._pos = psp;
        assets += '<img id="ctex-' + ti + '" src="' + t.sprite.src + '" crossorigin="anonymous">';
        inner +=
          '<a-plane id="char-' + ti + '" width="' + psw + '" height="' + psh + '"' +
          ' position="' + vec(psp) + '" rotation="' + vec(t.sprite.rotation || [0, 0, 0]) + '"' +
          ' visible="false"' +
          ' material="shader: flat; transparent: true; opacity: 0; side: double; alphaTest: 0.04; depthWrite: false; src: #ctex-' + ti + '">' +
          '</a-plane>';
        if (t.lines && t.lines.length) {
          inner += '<a-entity id="ctext-' + ti + '" billboard position="' + vec(t.textStyle.panel.position) + '" visible="false"></a-entity>';
        }
      }

      (t.animals || []).forEach(function (an, k) {
        if (an.cover && an.cover.src) {
          assets += '<img id="actex-' + ti + '-' + k + '" src="' + an.cover.src + '" crossorigin="anonymous">';
          inner += '<a-plane id="ac-' + ti + '-' + k + '" width="' + an.cover.size + '" height="' + (an.cover.size / (an.cover.aspect || 1)) + '"' +
                   ' position="' + vec(an.cover.position) + '" visible="false"' +
                   ' material="shader: flat; transparent: true; opacity: 1; side: double; alphaTest: 0.02; depthWrite: false; src: #actex-' + ti + '-' + k + '"></a-plane>';
        }
        assets += '<img id="atex-' + ti + '-' + k + '" src="' + an.src + '" crossorigin="anonymous">';
        inner += '<a-plane id="an-' + ti + '-' + k + '" class="animal" width="' + an.size + '" height="' + (an.size / (an.aspect || 1)) + '"' +
                 ' position="' + vec(an.position) + '" visible="false"' +
                 ' material="shader: flat; transparent: true; opacity: 0; side: double; alphaTest: 0.02; depthWrite: false; src: #atex-' + ti + '-' + k + '"></a-plane>';
      });

      var ea = t.energyArrow || { x: -0.225, y0: -0.025, y1: 0.20, width: 0.028, height: 0.07 };
      if ((t.hotspots || []).length > 1 && t.energyArrow !== false) {
        assets += '<img id="etex-' + ti + '" src="' + (ea.src || 'assets/media/ui/energy-arrow.png') + '" crossorigin="anonymous">';
        inner += '<a-plane id="energy-' + ti + '" width="' + ea.width + '" height="' + ea.height + '"' +
                 ' position="' + vec([ea.x, ea.y0, ea.z === undefined ? 0.06 : ea.z]) + '" visible="false"' +
                 ' material="shader: flat; transparent: true; opacity: 0.95; side: double; alphaTest: 0.03; depthWrite: false; depthTest: false; src: #etex-' + ti + '"></a-plane>';
      }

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
      try {
        state.arSystem.start();
        clearTimeout(state.blackTimer);
        state.blackTimer = setTimeout(function () {
          var v = document.querySelector('#arScene video') || document.querySelector('video');
          if (!v || v.videoWidth === 0) showCameraError('BLACK');
        }, 7000);
      } catch (e) { showCameraError(e && e.message); }
    });
  }

  function inAppBrowser() {
    var ua = navigator.userAgent || '';
    if (/WhatsApp/i.test(ua)) return 'واتساب';
    if (/FBAN|FBAV|Instagram/i.test(ua)) return 'فيسبوك أو إنستجرام';
    if (/Line\//i.test(ua)) return 'لاين';
    if (/Snapchat/i.test(ua)) return 'سناب شات';
    if (/TikTok|musical_ly|BytedanceWebview/i.test(ua)) return 'تيك توك';
    if (/Twitter/i.test(ua)) return 'تويتر';
    return null;
  }

  function openInBrowser() {
    var url = location.href;
    var ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) {
      location.href = 'intent://' + url.replace(/^https?:\/\//, '') +
        '#Intent;scheme=https;package=com.android.chrome;end';
    } else {
      copyLink();
    }
  }

  function copyLink() {
    var url = location.href;
    var done = function () { showToast('اتنسخ اللينك — الصقه في كروم أو سفاري'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done).catch(function () { showToast(url); });
    } else {
      showToast(url);
    }
  }

  function showToast(msg) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.classList.remove('hidden');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { el.toast.classList.add('hidden'); }, 6000);
  }

  function requestCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return Promise.resolve({ ok: false, name: 'NoAPI' });
    }
    return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then(function (stream) {
        stream.getTracks().forEach(function (tr) { try { tr.stop(); } catch (e) {} });
        return { ok: true };
      })
      .catch(function (err) { return { ok: false, name: (err && err.name) || 'Error', message: err && err.message }; });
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
    state.soundOn = true;
    updateSoundButtons();
    unlockAudio();
    requestCamera().then(function (res) {
      if (!res.ok) { showCameraError(res.name); return; }
      buildScene();
    });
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
    } else if (type === 'breathe') {
      var amp2 = num(idle.amplitude, 0.035);
      elx.setAttribute('animation__idle',
        'property: scale; to: ' + vec([base.x * (1 + amp2), base.y * (1 + amp2), base.z]) +
        '; dir: alternate; loop: true; dur: ' + Math.round(2600 / speed) + '; easing: easeInOutSine');
    } else if (type === 'sway') {
      var deg = num(idle.amplitude, 3);
      elx.setAttribute('animation__idle',
        'property: rotation; to: ' + vec([baseRot.x, baseRot.y, baseRot.z + deg * DEG]) +
        '; dir: alternate; loop: true; dur: ' + Math.round(2200 / speed) + '; easing: easeInOutSine');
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

  /* ================= أهداف الشخصيات ================= */

  function playClip(t, name) {
    var clips = (t.rig && t.rig.clips) || [];
    if (!clips.length) return;
    var clip = null;
    clips.forEach(function (c) { if (c.name === name) clip = c; });
    if (!clip) clip = clips[0];
    (clip.tracks || []).forEach(function (tr) {
      var elx = byId('rig-' + t.targetIndex + '-' + tr.part);
      if (!elx) return;
      var prop = tr.property || 'rotation';
      var LIM = { head: 6, arm_left: 25, arm_right: 25, book: 3, tail: 12 };
      if (prop === 'rotation' && LIM[tr.part] !== undefined) {
        var lim = LIM[tr.part];
        tr.to = (tr.to || [0, 0, 0]).map(function (v) { return Math.max(-lim, Math.min(lim, v)); });
      }
      var fmt = function (v) {
        return prop === 'rotation' ? vec(v.map(function (x) { return x * DEG; })) : vec(v);
      };
      elx.setAttribute('animation__clip',
        'property: ' + prop +
        '; from: ' + fmt(tr.from || [0, 0, 0]) +
        '; to: ' + fmt(tr.to || [0, 0, 0]) +
        '; dur: ' + num(tr.dur, 900) +
        '; delay: ' + num(tr.delay, 0) +
        '; dir: ' + (tr.dir || 'alternate') +
        '; loop: ' + (tr.loop === false ? 'false' : 'true') +
        '; easing: ' + (tr.easing || 'easeInOutSine'));
    });
    state.clipName = clip.name;
  }

  function cycleClips(t) {
    clearInterval(state.clipTimer);
    var clips = (t.rig && t.rig.clips) || [];
    if (clips.length < 2) return;
    var i = 0;
    state.clipTimer = setInterval(function () {
      i = (i + 1) % clips.length;
      playClip(t, clips[i].name);
    }, t.rig.cycleMs);
  }

  function showRig(t) {
    var ti = t.targetIndex;
    (t.rig.parts || []).forEach(function (rp, k) {
      var parent = byId('rig-' + ti + '-' + rp.id);
      if (!parent) return;
      parent.setAttribute('visible', true);
      var pp = rp._parentPos || [0, 0, 0];
      parent.object3D.position.set(pp[0], pp[1], pp[2]);
      parent.object3D.rotation.set(0, 0, 0);
      parent.object3D.scale.set(1, 1, 1);
      var child = byId('rigp-' + ti + '-' + rp.id);
      if (child) runEnter(child, { enter: { type: 'pop', duration: 520, delay: 60 * k } });
    });
    var eo = byId('rige-' + ti + '-open');
    var ec = byId('rige-' + ti + '-closed');
    if (eo) runEnter(eo, { enter: { type: 'pop', duration: 520, delay: 60 * (t.rig.parts.length) } });
    if (ec) ec.setAttribute('visible', false);
    clearInterval(state.blinkTimer);
    if (eo && ec) {
      state.blinkTimer = setInterval(function () {
        ec.setAttribute('visible', true);
        eo.setAttribute('visible', false);
        setTimeout(function () {
          ec.setAttribute('visible', false);
          eo.setAttribute('visible', true);
        }, 130);
      }, 3000);
    }
    playClip(t, null);
    cycleClips(t);
  }

  function charSpriteEl(t, sp, si) {
    var elx = byId(sp._elId || ('char-' + t.targetIndex + (si ? '-' + si : '')));
    if (!elx) return;
    elx.setAttribute('visible', true);
    var node = elx.object3D;
    var pos = sp._pos || sp.position;
    node.userData.basePosition = new AFRAME.THREE.Vector3(pos[0], pos[1], pos[2]);
    node.userData.baseRotation = node.rotation.clone();
    node.userData.baseScale = new AFRAME.THREE.Vector3(1, 1, 1);
    node.position.set(pos[0], pos[1], pos[2]);
    runEnter(elx, { enter: sp.enter || { type: 'pop', duration: 650, delay: 120 * si } }, function () {
      startIdle(elx, { idle: sp.idle || { type: 'float', amplitude: 0.03, speed: 0.9 } });
    });
  }

  function charSprite(t) {
    var sp = byId('char-' + t.targetIndex);
    if (!sp) return;
    sp.setAttribute('visible', true);
    var node = sp.object3D;
    var pos = t.sprite._pos || t.sprite.position;
    node.userData.basePosition = new AFRAME.THREE.Vector3(pos[0], pos[1], pos[2]);
    node.userData.baseRotation = node.rotation.clone();
    node.userData.baseScale = new AFRAME.THREE.Vector3(1, 1, 1);
    node.position.set(pos[0], pos[1], pos[2]);
    runEnter(sp, { enter: t.sprite.enter || { type: 'pop', duration: 700 } }, function () {
      startIdle(sp, { idle: t.sprite.idle || { type: 'breathe', amplitude: 0.035, speed: 0.9 } });
    });
  }

  function twPanel(t) {
    if (!state.tw) state.tw = {};
    var st = state.tw[t.targetIndex];
    if (st) return st;
    st = state.tw[t.targetIndex] = { canvas: document.createElement('canvas'), tex: null, mesh: null, holder: byId('ctext-' + t.targetIndex) };
    if (!st.holder) return null;
    st.canvas.width = 1024;
    st.canvas.height = 600;
    st.aspect = st.canvas.width / st.canvas.height;
    st.tex = new AFRAME.THREE.CanvasTexture(st.canvas);
    st.tex.colorSpace = AFRAME.THREE.SRGBColorSpace;
    var w = t.textStyle.panel.width;
    var mat = new AFRAME.THREE.MeshBasicMaterial({ map: st.tex, transparent: true, opacity: 0, side: AFRAME.THREE.DoubleSide, depthTest: false });
    st.mesh = new AFRAME.THREE.Mesh(new AFRAME.THREE.PlaneGeometry(w, w / st.aspect), mat);
    st.holder.setObject3D('mesh', st.mesh);
    return st;
  }

  function drawTw(t, text, caretOn) {
    var st = twPanel(t);
    if (!st) return;
    var c = st.canvas;
    var ctx = c.getContext('2d');
    var W = c.width, H = c.height, pad = 40;
    ctx.clearRect(0, 0, W, H);
    var r = 30;
    ctx.fillStyle = 'rgba(9,17,28,0.93)';
    ctx.strokeStyle = 'rgba(56,189,248,0.9)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(r, 0); ctx.lineTo(W - r, 0); ctx.quadraticCurveTo(W, 0, W, r);
    ctx.lineTo(W, H - r); ctx.quadraticCurveTo(W, H, W - r, H);
    ctx.lineTo(r, H); ctx.quadraticCurveTo(0, H, 0, H - r);
    ctx.lineTo(0, r); ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';

    var maxW = W - pad * 2;
    var availH = H - pad * 2;
    var fs = 46, lh = 0, lines = [];
    while (fs >= 22) {
      ctx.font = '400 ' + fs + 'px "Cairo","Noto Sans Arabic",sans-serif';
      lines = wrapLines(ctx, text || '', maxW);
      lh = Math.round(fs * 1.55);
      if (lines.length * lh <= availH) break;
      fs -= 2;
    }
    if (lines.length * lh > availH) {
      var keep = Math.max(1, Math.floor(availH / lh));
      lines = lines.slice(0, keep);
      lines[keep - 1] = lines[keep - 1].replace(/\s+\S*$/, '') + ' …';
    }
    var y = pad + Math.max(0, (availH - lines.length * lh) / 2);
    ctx.font = '400 ' + fs + 'px "Cairo","Noto Sans Arabic",sans-serif';
    ctx.fillStyle = '#eaf2fb';
    lines.forEach(function (l, i) {
      ctx.fillText(l, W - pad, y + i * lh);
    });
    if (caretOn) {
      ctx.fillStyle = '#22d3a6';
      ctx.fillRect(pad, y + lines.length * lh - Math.round(fs * 0.9), 16, Math.round(fs * 0.9));
    }
    st.tex.needsUpdate = true;
  }

  function stopTypewriter() {
    clearInterval(state.twTimer);
    clearTimeout(state.twTimer);
    clearTimeout(state.twHideTimer);
    state.twHideTimer = null;
    state.twTimer = null;
  }

  function hideTw(t) {
    if (!state.twDone) state.twDone = {};
    state.twDone[t.targetIndex] = Date.now();
    var holder = byId('ctext-' + t.targetIndex);
    if (!holder) return;
    var m = holder.getObject3D('mesh');
    if (m && m.material) m.material.opacity = 0;
    holder.setAttribute('visible', false);
  }

  function startTypewriter(t) {
    if (!state.twDone) state.twDone = {};
    if (state.twDone[t.targetIndex] && (Date.now() - state.twDone[t.targetIndex]) < 20000) return;
    stopTypewriter();
    var lines = t.lines || [];
    var holder = byId('ctext-' + t.targetIndex);
    if (!holder || !lines.length) return;
    holder.setAttribute('visible', true);
    runEnter(holder, { enter: t.textStyle.panel.enter });
    clearTimeout(state.twHideTimer);
    state.twHideTimer = setTimeout(function () { hideTw(t); }, 6500);
    var li = 0, shown = 0, caret = true;
    var cps = Math.max(4, t.textStyle.charsPerSecond);
    var dom = byId('hintLine');
    function setDom() { if (dom) { dom.style.display = ''; dom.textContent = lines[li] || ''; } }
    function tick() {
      var full = lines[li] || '';
      shown += 1;
      caret = !caret;
      drawTw(t, full.slice(0, shown), caret);
      if (shown >= full.length) {
        clearInterval(state.twTimer);
        state.twTimer = null;
        drawTw(t, full, false);
        if (li + 1 < lines.length) {
          state.twTimer = setTimeout(function () {
            li += 1;
            shown = 0;
            setDom();
            drawTw(t, '', true);
            state.twTimer = setInterval(tick, Math.round(1000 / cps));
          }, t.textStyle.holdMs);
        } else {
          state.twTimer = setTimeout(function () { hideTw(t); }, 4500);
        }
      }
    }
    setDom();
    drawTw(t, '', true);
    state.twTimer = setInterval(tick, Math.round(1000 / cps));
  }

  /* ================= الصوت ================= */

  function collectAudioSrcs() {
    var out = [];
    state.targets.forEach(function (t) {
      (t.audioSeq || []).forEach(function (x) { if (x && out.indexOf(x) === -1) out.push(x); });
      if (t.audio && out.indexOf(t.audio) === -1) out.push(t.audio);
      (t.slides || []).forEach(function (s) {
        if (s.audio && out.indexOf(s.audio) === -1) out.push(s.audio);
      });
    });
    return out;
  }

  function audioFor(src) {
    if (!src) return null;
    if (!state.audios) state.audios = {};
    if (!state.audios[src]) {
      var a = new Audio(src);
      a.preload = 'auto';
      a.addEventListener('error', function () { console.warn('[AR] الصوت مش راضي يتحمّل: ' + src); });
      state.audios[src] = a;
    }
    return state.audios[src];
  }

  function stopAllAudio() {
    clearTimeout(state.audioSeqTimer);
    state.audioQueue = null;
    if (!state.audios) return;
    Object.keys(state.audios).forEach(function (k) {
      var a = state.audios[k];
      if (!a) return;
      a.onended = null;
      if (!a.paused) { try { a.pause(); } catch (e) {} }
    });
    state.currentAudioSrc = null;
    setSoundBadge(false);
  }

  function playSequence(list) {
    if (!list || !list.length) return;
    stopAllAudio();
    state.audioQueue = list.slice();
    var next = function () {
      if (!state.audioQueue || !state.audioQueue.length) return;
      var src = state.audioQueue.shift();
      var a = audioFor(src);
      if (!a) return;
      try {
        a.currentTime = 0;
        a.loop = false;
        a.onended = function () {
          clearTimeout(state.audioSeqTimer);
          state.audioSeqTimer = setTimeout(next, 450);
        };
        var pr = a.play();
        if (pr && pr.catch) pr.catch(function () {});
        state.currentAudioSrc = src;
      } catch (e) {}
    };
    next();
  }

  function playAudio(src, loop) {
    var a = audioFor(src);
    if (!a) return;
    stopAllAudio();
    try {
      a.currentTime = 0;
      a.loop = !!loop;
      var p = a.play();
      if (p && p.then) p.then(function () { showSoundBar(false); setSoundBadge(true); })
        .catch(function (err) { console.warn('[AR] المتصفح منع تشغيل الصوت (' + err.name + ')'); showSoundBar(true); setSoundBadge(false); });
      state.currentAudioSrc = src;
    } catch (e) { console.warn('[AR] الصوت: ' + e.message); }
  }

  function playForTarget(t, slide) {
    if (!state.soundOn || !t) return;
    if (t.audioSeq && t.audioSeq.length) {
      if (state.audioQueue && state.audioQueue.length) return;
      if (state.currentAudioSrc && state.audios && state.audios[state.currentAudioSrc] && !state.audios[state.currentAudioSrc].paused) return;
      playSequence(t.audioSeq);
      return;
    }
    var src = (slide && slide.audio) || t.audio;
    if (!src) return;
    if (state.currentAudioSrc === src && state.audios && state.audios[src] && !state.audios[src].paused) return;
    playAudio(src, (slide && slide.audio) ? slide.audioLoop : t.audioLoop);
  }

  var SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YQAAAAA=';

  function unlockAudio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        if (!state.actx) state.actx = new AC();
        if (state.actx.state === 'suspended') state.actx.resume();
        var o = state.actx.createOscillator(), g = state.actx.createGain();
        g.gain.value = 0.0001;
        o.connect(g); g.connect(state.actx.destination);
        o.start(); o.stop(state.actx.currentTime + 0.02);
      }
    } catch (e) {}
    try {
      if (!state.unlockEl) { state.unlockEl = new Audio(SILENT_WAV); }
      state.unlockEl.volume = 0.01;
      var up = state.unlockEl.play();
      if (up && up.then) up.then(function () { try { state.unlockEl.pause(); } catch (e) {} }).catch(function () {});
    } catch (e) {}
    collectAudioSrcs().forEach(function (src) {
      var a = audioFor(src);
      if (!a) return;
      try {
        a.volume = 0.01;
        var p = a.play();
        if (p && p.then) {
          p.then(function () { a.pause(); a.currentTime = 0; a.volume = 1; })
           .catch(function () { a.volume = 1; });
        } else { a.pause(); a.volume = 1; }
      } catch (e) { a.volume = 1; }
    });
  }

  function showSoundBar(on) {
    var b = byId('soundBar');
    if (b) b.classList.toggle('hidden', !on);
  }

  function setSoundBadge(on) {
    var b = byId('soundBadge');
    if (b) b.classList.toggle('hidden', !on);
  }

  function updateSoundButtons() {
    var label = state.soundOn ? '🔊 الصوت شغال' : '🔈 شغّل الصوت';
    var sb = byId('soundBtn');
    var ps = byId('panelSound');
    if (sb) sb.textContent = label;
    if (ps) { ps.textContent = state.soundOn ? '🔊' : '🔈'; ps.setAttribute('title', state.soundOn ? 'اقفل الصوت' : 'شغّل الصوت'); }
  }

  function setSoundOn(on) {
    state.soundOn = !!on;
    updateSoundButtons();
    if (state.soundOn) {
      unlockAudio();
      if (state.current) playForTarget(state.current.target, state.current.target.slides[state.current.index]);
    } else {
      stopAllAudio();
    }
  }

  function bindSound() {
    var sbb = byId('soundBarBtn');
    if (sbb) sbb.addEventListener('click', function () {
      unlockAudio(); showSoundBar(false);
      if (state.seq && state.seq.t && state.seq.active) {
        var st = state.seq.t.hotspots[state.seq.i];
        if (st && st.audio) playAudio(st.audio, false);
      }
    });
    var sb = byId('soundBtn');
    if (sb) sb.addEventListener('click', function () { setSoundOn(!state.soundOn); });
    var ps = byId('panelSound');
    if (ps) ps.addEventListener('click', function () { setSoundOn(!state.soundOn); });
    updateSoundButtons();
  }

  function showHotspots(t, on) {
    (t.hotspots || []).forEach(function (h, k) {
      var elx = byId('hs-' + t.targetIndex + '-' + k);
      if (elx) elx.setAttribute('visible', !!on);
    });
  }

  function motionOn(t, k, on) {
    var elx = byId('hs-' + t.targetIndex + '-' + k);
    if (!elx) return;
    elx.removeAttribute('animation__motion');
    elx.setAttribute('material', 'opacity', on ? 0.45 : 0.18);
    if (!on) { elx.setAttribute('rotation', '0 0 0'); elx.setAttribute('scale', '1 1 1'); return; }
    var h = t.hotspots[k], m = h.motion, r = h.rect;
    if (!m) return;
    var sp = num(m.speed, 1);
    if (m.type === 'hop') {
      elx.setAttribute('animation__motion', 'property: position; from: ' + vec([r[0], r[1], 0.03]) +
        '; to: ' + vec([r[0], r[1] + num(m.amp, 0.012), 0.03]) +
        '; dir: alternate; loop: true; dur: ' + Math.round(700 / sp) + '; easing: easeOutQuad');
    } else if (m.type === 'sway' || m.type === 'slither') {
      var a = num(m.amp, 3);
      elx.setAttribute('animation__motion', 'property: rotation; from: 0 0 ' + (-a) + '; to: 0 0 ' + a +
        '; dir: alternate; loop: true; dur: ' + Math.round(1400 / sp) + '; easing: easeInOutSine');
    } else if (m.type === 'flap') {
      var f = 1 + num(m.amp, 0.03);
      elx.setAttribute('animation__motion', 'property: scale; from: 1 1 1; to: ' + f + ' ' + f + ' 1' +
        '; dir: alternate; loop: true; dur: ' + Math.round(520 / sp) + '; easing: easeInOutSine');
    }
  }

  function energyPlane(t) {
    var elx = byId('energy-' + t.targetIndex);
    if (!elx) return null;
    var m = elx.getObject3D('mesh');
    if (m && m.material && m.material.map) return elx;
    var cv = document.createElement('canvas');
    cv.width = 128; cv.height = 256;
    var ctx = cv.getContext('2d');
    ctx.fillStyle = '#22d3a6';
    ctx.strokeStyle = 'rgba(6,20,30,0.85)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(64, 8); ctx.lineTo(120, 96); ctx.lineTo(88, 96); ctx.lineTo(88, 246);
    ctx.lineTo(40, 246); ctx.lineTo(40, 96); ctx.lineTo(8, 96);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    var tex = new AFRAME.THREE.CanvasTexture(cv);
    tex.colorSpace = AFRAME.THREE.SRGBColorSpace;
    elx.setObject3D('mesh', new AFRAME.THREE.Mesh(new AFRAME.THREE.PlaneGeometry(0.10, 0.20),
      new AFRAME.THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, side: AFRAME.THREE.DoubleSide })));
    return elx;
  }

  function toggleEnergy(t, on) {
    var elx = energyPlane(t);
    if (!elx) return;
    elx.removeAttribute('animation__energy');
    if (!on) { elx.setAttribute('visible', false); state.energyOn = false; return; }
    var ea = t.energyArrow || { x: -0.225, y0: -0.025, y1: 0.20 };
    elx.setAttribute('visible', true);
    elx.setAttribute('position', vec([ea.x, ea.y0, ea.z === undefined ? 0.06 : ea.z]));
    elx.setAttribute('animation__energy',
      'property: position; from: ' + vec([ea.x, ea.y0, ea.z === undefined ? 0.06 : ea.z]) + '; to: ' + vec([ea.x, ea.y1, ea.z === undefined ? 0.06 : ea.z]) +
      '; dur: 2600; loop: true; easing: linear');
    state.energyOn = true;
  }

  function animalMotion(elx, an, on) {
    elx.removeAttribute('animation__am');
    if (!on) { elx.setAttribute('visible', false); return; }
    elx.setAttribute('visible', true);
    var om = elx.getObject3D('mesh');
    if (om && om.material) om.material.opacity = 1;
    var p = an.position, m = an.motion || {}, sp = num(m.speed, 1);
    elx.setAttribute('position', vec(p));
    elx.setAttribute('rotation', '0 0 0');
    elx.setAttribute('scale', '1 1 1');
    if (m.type === 'hop') {
      elx.setAttribute('animation__am', 'property: position; from: ' + vec(p) +
        '; to: ' + vec([p[0], p[1] + num(m.amp, 0.02), p[2]]) +
        '; dir: alternate; loop: true; dur: ' + Math.round(520 / sp) + '; easing: easeOutQuad');
    } else if (m.type === 'walk' || m.type === 'run') {
      var a = num(m.amp, 0.016);
      elx.setAttribute('animation__am', 'property: position; from: ' + vec([p[0] - a / 2, p[1], p[2]]) +
        '; to: ' + vec([p[0] + a / 2, p[1] + a * 0.15, p[2]]) +
        '; dir: alternate; loop: true; dur: ' + Math.round(900 / sp) + '; easing: easeInOutSine');
    } else if (m.type === 'slither') {
      var d = num(m.amp, 4);
      elx.setAttribute('animation__am', 'property: rotation; from: 0 0 ' + (-d) + '; to: 0 0 ' + d +
        '; dir: alternate; loop: true; dur: ' + Math.round(700 / sp) + '; easing: easeInOutSine');
    } else if (m.type === 'flap') {
      var f = 1 + num(m.amp, 0.06);
      elx.setAttribute('animation__am', 'property: scale; from: 1 1 1; to: ' + f + ' ' + f + ' 1' +
        '; dir: alternate; loop: true; dur: ' + Math.round(420 / sp) + '; easing: easeInOutSine');
    } else if (m.type === 'swim' || m.type === 'drift') {
      var w2 = num(m.amp, 0.02);
      elx.setAttribute('animation__am', 'property: position; from: ' + vec([p[0] - w2 / 2, p[1] + w2 * 0.18, p[2]]) +
        '; to: ' + vec([p[0] + w2 / 2, p[1] - w2 * 0.10, p[2]]) +
        '; dir: alternate; loop: true; dur: ' + Math.round(1500 / sp) + '; easing: easeInOutSine');
    } else if (m.type === 'rot') {
      var r2 = num(m.amp, 3);
      elx.setAttribute('animation__am', 'property: rotation; from: 0 0 ' + (-r2) + '; to: 0 0 ' + r2 +
        '; dir: alternate; loop: true; dur: ' + Math.round(1300 / sp) + '; easing: easeInOutSine');
    } else if (m.type === 'turn') {
      var t2 = num(m.amp, 6);
      elx.setAttribute('animation__am', 'property: rotation; from: 0 ' + (-t2) + ' 0; to: 0 ' + t2 + ' 0' +
        '; dir: alternate; loop: true; dur: ' + Math.round(1900 / sp) + '; easing: easeInOutSine');
    } else if (m.type === 'bob') {
      var b2 = num(m.amp, 0.008);
      elx.setAttribute('animation__am', 'property: position; from: ' + vec(p) + '; to: ' + vec([p[0], p[1] + b2, p[2]]) +
        '; dir: alternate; loop: true; dur: ' + Math.round(750 / sp) + '; easing: easeInOutSine');
    } else if (m.type === 'pulse') {
      var q2 = 1 + num(m.amp, 0.05);
      elx.setAttribute('animation__am', 'property: scale; from: 1 1 1; to: ' + q2 + ' ' + q2 + ' 1' +
        '; dir: alternate; loop: true; dur: ' + Math.round(950 / sp) + '; easing: easeInOutSine');
    }
  }

  function showAnimals(t, level, on) {
    (t.animals || []).forEach(function (an, k) {
      var elx = byId('an-' + t.targetIndex + '-' + k);
      if (!elx) return;
      var want = on && (an.persist === true || an.level === level);
      var cv = byId('ac-' + t.targetIndex + '-' + k);
      if (cv) cv.setAttribute('visible', want);
      animalMotion(elx, an, want);
      if (want) {
        var node = elx.object3D;
        node.userData.baseScale = new AFRAME.THREE.Vector3(1, 1, 1);
        var m = elx.getObject3D('mesh');
        if (m && m.material) m.material.opacity = 1;
      }
    });
  }

  function showAllAnimals(t, on) {
    (t.animals || []).forEach(function (an, k) {
      var elx = byId('an-' + t.targetIndex + '-' + k);
      if (!elx) return;
      var cv = byId('ac-' + t.targetIndex + '-' + k);
      if (cv) cv.setAttribute('visible', on);
      animalMotion(elx, an, on);
    });
  }

  function stopSequence() {
    if (state.seqTimer) { clearTimeout(state.seqTimer); state.seqTimer = null; }
    state.seq = null;
  }

  function seqStep(t, i) {
    if (!state.seq || !state.seq.active) return;
    if (i >= t.hotspots.length) { finishSequence(t); return; }
    state.seq.i = i;
    var h = t.hotspots[i];
    t.hotspots.forEach(function (_, k) { motionOn(t, k, k === i); });
    showAnimals(t, i, true);
    byId('panelTitle').textContent = h.label;
    byId('panelCaption').textContent = '';
    byId('dots').innerHTML = '';
    byId('nextBtn').style.display = 'none';
    var line = byId('hintLine');
    line.style.display = '';
    line.textContent = h.text;
    el.panel.classList.remove('hidden');
    el.scanHint.classList.add('hidden');
    state.activeHotspot = h; h.target = t; h.k = i;
    t.lines = [h.text];
    var tp = h.textPos || t.textPos || null;
    if (tp) t.textStyle.panel.position = [tp[0], tp[1], tp[2] === undefined ? 0.10 : tp[2]];
    else if (h.rect) t.textStyle.panel.position = [h.rect[0], h.rect[1] + h.rect[3] / 2 + 0.11, 0.10];
    state.twDone = {};
    startTypewriter(t);
    var dur = 4200;
    if (h.audio) {
      playAudio(h.audio, false);
      var a = state.audios && state.audios[h.audio];
      if (a) dur = Math.round(((a.duration && isFinite(a.duration) ? a.duration : 8) + 0.6) * 1000);
    }
    state.seqTimer = setTimeout(function () { seqStep(t, i + 1); }, dur);
  }

  function finishSequence(t) {
    showAllAnimals(t, true);
    t.hotspots.forEach(function (_, k) { motionOn(t, k, false); });
    toggleEnergy(t, false);
    state.seq = { t: t, i: t.hotspots.length - 1, active: false };
  }

  function startSequence(t) {
    if (!t.autoplay || t.autoplay.enabled === false) return;
    if (!t.hotspots || !t.hotspots.length) return;
    if (state.seq && state.seq.t === t && state.seq.active) return;
    var resumeAt = (state.seq && state.seq.t === t && t.autoplay.resume !== false) ? state.seq.i : 0;
    stopSequence();
    state.seq = { t: t, i: resumeAt, active: true };
    toggleEnergy(t, true);
    seqStep(t, resumeAt);
  }

  function pauseSequence() {
    if (state.seqTimer) { clearTimeout(state.seqTimer); state.seqTimer = null; }
    if (!state.seq) return;
    state.seq.active = false;
    stopAllAudio();
    stopTypewriter();
    showAnimals(state.seq.t, -1, true);
    state.seq.t.hotspots.forEach(function (_, k) { motionOn(state.seq.t, k, false); });
  }

  function openHotspot(ti, k) {
    var t = null;
    state.targets.forEach(function (x) { if (x.targetIndex === +ti) t = x; });
    if (!t || !t.hotspots || !t.hotspots[+k]) return;
    var h = t.hotspots[+k];
    state.current = { target: t, index: 0, hint: 0 };
    byId('panelTitle').textContent = h.label + ' — ' + (t.title || '');
    var cap = byId('panelCaption');
    if (cap) cap.textContent = '';
    byId('dots').innerHTML = '';
    byId('nextBtn').style.display = 'none';
    var line = byId('hintLine');
    if (line) { line.style.display = ''; line.textContent = h.text; line.className = 'hint-line'; }
    el.panel.classList.remove('hidden');
    el.scanHint.classList.add('hidden');
    state.activeHotspot = h;
    if (h.audio) {
      if (state.soundOn) playAudio(h.audio, false);
      else state.pendingAudio = h.audio;
    }
    if (state.activeHotspot && state.activeHotspot.target) motionOn(state.activeHotspot.target, state.activeHotspot.k, false);
    motionOn(t, +k, true);
    state.activeHotspot = h;
    state.activeHotspot.target = t;
    state.activeHotspot.k = +k;
    var eb = byId('energyBtn');
    if (eb) eb.style.display = (t.hotspots.length > 1) ? '' : 'none';
    t.lines = [h.text];
    var tp = h.textPos || t.textPos || null;
    if (tp) t.textStyle.panel.position = [tp[0], tp[1], tp[2] === undefined ? 0.10 : tp[2]];
    else if (h.rect) t.textStyle.panel.position = [h.rect[0], h.rect[1] + h.rect[3] / 2 + 0.11, 0.10];
    state.twDone = {};
    startTypewriter(t);
  }

  function tapHit(clientX, clientY) {
    if (!state.scene || !state.scene.camera) return;
    var objs = [];
    Array.prototype.forEach.call(document.querySelectorAll('.hotspot'), function (elx) {
      if (elx.getAttribute('visible') !== true) return;
      var m = elx.getObject3D('mesh');
      if (m) objs.push(m);
    });
    if (!objs.length) return;
    var ray = new AFRAME.THREE.Raycaster();
    var v = new AFRAME.THREE.Vector2((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    ray.setFromCamera(v, state.scene.camera);
    var hits = ray.intersectObjects(objs, false);
    if (hits.length) {
      var o = hits[0].object;
      var elx = o.el || (o.parent && o.parent.el);
      if (elx) openHotspot(elx.getAttribute('data-ti'), elx.getAttribute('data-hs'));
    }
  }

  function bindEnergy() {
    var eb = byId('energyBtn');
    if (!eb) return;
    eb.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var t = state.activeHotspot && state.activeHotspot.target;
      if (!t) return;
      toggleEnergy(t, !state.energyOn);
    });
  }

  function bindTaps() {
    if (state.tapsBound) return;
    state.tapsBound = true;
    document.addEventListener('click', function (ev) {
      if (!state.scene) return;
      if (ev.target && ev.target.closest && ev.target.closest('#panel')) return;
      tapHit(ev.clientX, ev.clientY);
    });
    document.addEventListener('touchend', function (ev) {
      if (!state.scene || !ev.changedTouches || !ev.changedTouches.length) return;
      if (ev.target && ev.target.closest && ev.target.closest('#panel')) return;
      var t = ev.changedTouches[0];
      tapHit(t.clientX, t.clientY);
    }, { passive: true });
  }

  function onFound(t) {
    clearTimeout(state.lostTimer);
    var same = state.current && state.current.target.targetIndex === t.targetIndex;
    var quick = (Date.now() - state.lastFoundAt) < 4000;

    if (!same || !quick) {
      state.current = { target: t, index: 0, hint: 0 };
      byId('panelTitle').textContent = t.title || '';
      if (t.rig && t.rig.parts && t.rig.parts.length) {
        showRig(t);
        startTypewriter(t);
        var rcap = byId('panelCaption');
        if (rcap) rcap.textContent = '';
        byId('dots').innerHTML = '';
        byId('nextBtn').style.display = 'none';
      } else if (t.kind === 'character') {
        charSprite(t);
        startTypewriter(t);
        var cap = byId('panelCaption');
        if (cap) cap.textContent = '';
        byId('dots').innerHTML = '';
        byId('nextBtn').style.display = 'none';
      } else {
        var plist = (t.sprites && t.sprites.length) ? t.sprites : (t.sprite && t.sprite.src ? [t.sprite] : []);
        plist.forEach(function (sp, si) { charSpriteEl(t, sp, si); });
        if (t.lines && t.lines.length) startTypewriter(t);
        showHotspots(t, true);
        if (t.autoplay && t.autoplay.enabled !== false && (t.hotspots || []).length) {
          el.panel.classList.remove('hidden');
          startSequence(t);
          return;
        }
        showSlide();
        startSlideCycle();
      }
    }
    state.lastFoundAt = Date.now();
    state.foundAny = true;
    clearTimeout(state.scanTipTimer);
    el.scanHint.classList.add('hidden');
    el.panel.classList.remove('hidden');
    if (state.soundOn) playForTarget(t, t.slides[(state.current && state.current.index) || 0]);
  }

  function onLost() {
    clearTimeout(state.lostTimer);
    state.lostTimer = setTimeout(function () {
      pauseSequence();
      stopAllAudio();
      hidePanel();
      if (state.scene) el.scanHint.classList.remove('hidden');
    }, state.cfg.lostGraceMs || 2200);
  }

  function hidePanel() {
    if (state.activeHotspot && state.activeHotspot.target) {
      motionOn(state.activeHotspot.target, state.activeHotspot.k, false);
      toggleEnergy(state.activeHotspot.target, false);
    }
    stopSequence();
    if (state.current) showAnimals(state.current.target, -1, true);
    var eb0 = byId('energyBtn');
    if (eb0) eb0.style.display = 'none';
    state.twDone = {};
    stopAllAudio();
    stopTypewriter();
    clearInterval(state.clipTimer);
    clearInterval(state.blinkTimer);
    state.clipTimer = null;
    state.blinkTimer = null;
    if (state.current) showHotspots(state.current.target, false);
    if (state.current && state.current.target.rig) {
      var rti = state.current.target.targetIndex;
      (state.current.target.rig.parts || []).forEach(function (rp) {
        var r = byId('rig-' + rti + '-' + rp.id);
        if (r) r.setAttribute('visible', false);
      });
    }
    if (state.current && state.current.target.kind === 'character') {
      var cti = state.current.target.targetIndex;
      var cs = byId('char-' + cti);
      if (cs) cs.setAttribute('visible', false);
      var cx = byId('ctext-' + cti);
      if (cx) cx.setAttribute('visible', false);
    }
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
      var pos = s._pos || s.position;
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
    if (state.soundOn) playForTarget(t, t.slides[i] || {});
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
