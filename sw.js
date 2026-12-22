/*
 * POW — Point of Work: service worker (installability only)
 * ---------------------------------------------------------
 * This worker exists so pointofwork.org is installable as an app.
 * It is deliberately a PASS-THROUGH for all page and data traffic:
 *
 *   - It NEVER caches HTML pages — and page loads revalidate
 *     with the server before any browser-cached copy may be
 *     used, so a replaced page is never served stale.
 *   - It NEVER caches Supabase / API requests — every fetch goes to
 *     the network exactly as the live pages make it, so workplace
 *     data is always live and nothing about the crew is stored here.
 *   - The ONLY things cached are the app icons and the manifest,
 *     so the installed app has its identity assets offline.
 *
 * If offline, page loads simply fail the normal browser way; the
 * worker never serves stale workplace screens.
 */

const CACHE_NAME = "pow-shell-v2";
const SHELL_ASSETS = [
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon-180.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Icon/manifest assets: serve from the shell cache if present.
  if (SHELL_ASSETS.includes(url.pathname)) {
    event.respondWith(
      caches.match(event.request).then((hit) => hit || fetch(event.request))
    );
    return;
  }

  // Pages and documents: pass through to the network, but never
  // let the browser's HTTP cache answer on its own — revalidate
  // first (cache: "no-cache"), so a cached page is used only when
  // the server itself confirms it is still the current build. A POW
  // page replaced on the server can never be served stale to a
  // member on their next visit (Dec 22, 2026: a fixed OS build
  // reached a member's phone minutes late because the pre-fix page
  // was still inside its cache-freshness window, and the member
  // landed in the wrong business's OS).
  if (event.request.mode === "navigate" || url.pathname.endsWith(".html")) {
    event.respondWith(fetch(event.request, { cache: "no-cache" }));
    return;
  }

  // Everything else — Supabase, APIs — passes straight through
  // to the network. Nothing is read from or written to any cache.
  event.respondWith(fetch(event.request));
});
