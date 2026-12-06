/* service worker — يخلي التطبيق يفتح بعد أول تحميل حتى من غير نت */
var VERSION = 'ar-book-v6';

var ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/css/app.css',
  './assets/js/app.js',
  './config/targets.json',
  './config/characters.json',
  './assets/targets/book.mind',
  './assets/media/demo/1.png',
  './assets/media/demo/2.png',
  './assets/media/demo/3.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  'https://aframe.io/releases/1.5.0/aframe.min.js',
  'https://cdn.jsdelivr.net/npm/mind-ar@1.2.5/dist/mindar-image-aframe.prod.js'
];

var NETWORK_FIRST = [/\/$/, /index\.html/, /config\/targets\.json/, /manifest\.webmanifest/];

self.addEventListener('install', function (event) {
  event.waitUntil((async function () {
    var cache = await caches.open(VERSION);
    await Promise.all(ASSETS.map(async function (url) {
      try {
        await cache.add(new Request(url, { cache: 'reload' }));
      } catch (err) {
        console.warn('[sw] skip', url, err && err.message);
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
    await self.clients.claim();
  })());
});

function isNetworkFirst(url) {
  return NETWORK_FIRST.some(function (re) { return re.test(url); });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = req.url;

  if (isNetworkFirst(url)) {
    event.respondWith((async function () {
      try {
        var res = await fetch(req);
        var cache = await caches.open(VERSION);
        cache.put(req, res.clone()).catch(function () {});
        return res;
      } catch (err) {
        var hit = await caches.match(req, { ignoreSearch: true });
        return hit || caches.match('./index.html');
      }
    })());
    return;
  }

  event.respondWith((async function () {
    var hit = await caches.match(req, { ignoreSearch: true });
    if (hit) {
      fetch(req).then(async function (res) {
        if (res && res.ok) {
          var cache = await caches.open(VERSION);
          cache.put(req, res.clone()).catch(function () {});
        }
      }).catch(function () {});
      return hit;
    }
    try {
      var res = await fetch(req);
      if (res && res.ok) {
        var cache2 = await caches.open(VERSION);
        cache2.put(req, res.clone()).catch(function () {});
      }
      return res;
    } catch (err) {
      return (await caches.match('./index.html')) || Response.error();
    }
  })());
});
