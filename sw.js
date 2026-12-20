"use strict";

/* Service worker: keeps a copy of the app's own files,
   so the installed app opens even with no internet.
   It only runs when the app is served from a website, not from a local file. */

const CACHE_NAME = "currency-app-v14";
const APP_FILES = [
  "./",
  "index.html",
  "style.css",
  "languages.js",
  "script.js",
  "manifest.webmanifest",
  "icons/app-icon.ico",
  "icons/app-icon-180.png",
  "icons/app-icon-192.png",
  "icons/app-icon-512.png"
];

// On install: save every app file.
self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_FILES)));
});

// App files: ask the website first, so updates arrive; with no internet use the saved copy.
// Requests to the rates API are left alone: script.js handles those itself.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  // Not ours to handle: other websites, and the counter (/api/), which must always be live.
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) {
    return;
  }
  event.respondWith(
    fetch(request, { cache: "no-cache" })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
