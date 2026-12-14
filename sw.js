/* ===== MATOGETHER PWA SERVICE WORKER ===== */
const CACHE_NAME = "matogether-v27";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./voice.js",
  "./mam_bank.json",
  "./lop1_visual_bank.json",
  "./manifest.webmanifest"
];

// Hosts that must NEVER be intercepted or cached (Firebase, Google APIs, Fonts/CDN APIs)
const BYPASS_HOST_RE = /(^|\.)(firebaseio\.com|firebaseapp\.com|firebasestorage\.app|googleapis\.com|gstatic\.com|google\.com|googleusercontent\.com|cloudfunctions\.net)$/i;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        CORE_ASSETS.map((asset) =>
          fetch(asset, { cache: "no-cache" }).then((res) => {
            if (res && res.ok && res.status === 200) {
              return cache.put(asset, res.clone());
            }
          })
        )
      )
    )
  );
  // Activate immediately so iPhone PWA picks up updates right away
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isAudioAsset(pathname) {
  return /\/audio\/[^/]+\.mp3$/i.test(pathname);
}

function isVehicleImageAsset(pathname) {
  return /\/img\/vehicles\/[^/]+$/i.test(pathname);
}

function isNetworkFirstAsset(req, pathname) {
  return (
    req.mode === "navigate" ||
    pathname.endsWith("/") ||
    pathname.endsWith("/index.html") ||
    pathname.endsWith(".html") ||
    pathname.endsWith("/voice.js") ||
    pathname.endsWith("/mam_bank.json") ||
    pathname.endsWith("/lop1_visual_bank.json")
  );
}

async function networkFirst(req, isNav) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const netRes = await fetch(req, { cache: "no-cache" });
    if (netRes && netRes.ok && netRes.status === 200) {
      cache.put(req, netRes.clone()).catch(() => {});
    }
    return netRes;
  } catch (err) {
    const cached = await cache.match(req);
    if (cached) return cached;
    if (isNav) {
      return (await cache.match("./index.html")) || (await cache.match("./")) || Response.error();
    }
    throw err;
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(req);
  if (cached) return cached;

  const netRes = await fetch(req);
  if (netRes && netRes.ok && netRes.status === 200) {
    cache.put(req, netRes.clone()).catch(() => {});
  }
  return netRes;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try {
    url = new URL(req.url);
  } catch (e) {
    return;
  }

  // Never intercept or cache Firebase / Google APIs or cross-origin requests
  if (BYPASS_HOST_RE.test(url.hostname) || url.origin !== self.location.origin) {
    return;
  }

  // 1. Cache-First for ./audio/*.mp3 and ./img/vehicles/* (cached on first load when response.ok)
  if (isAudioAsset(url.pathname) || isVehicleImageAsset(url.pathname)) {
    event.respondWith(cacheFirst(req));
    return;
  }

  // 2. Network-First for index.html, navigations, and voice.js (always get latest updates online)
  if (isNetworkFirstAsset(req, url.pathname)) {
    event.respondWith(networkFirst(req, req.mode === "navigate"));
    return;
  }

  // 3. Cache-First fallback for remaining same-origin static assets (manifest, icons, etc.)
  event.respondWith(cacheFirst(req));
});
