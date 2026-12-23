// Keeps the game for when there is no net. vite.config.ts writes in what it is made of.
const NAME = `jelly-slice-${"VERSION"}`, FILES = ["FILES"];
const isOurs = (name) => name.startsWith("jelly-slice-");

addEventListener("install", (event) => {
  event.waitUntil(caches.open(NAME).then((cache) => cache.addAll(FILES)).then(() => skipWaiting()));
});
addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => isOurs(name) && name !== NAME).map((name) => caches.delete(name)))));
});
addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  // Some servers answer with Vary, although every answer is the same.
  // The page itself is always the newest there is. Everything else has its content in its name, or hardly ever changes.
  const kept = () => caches.match(request.mode === "navigate" ? "./" : request, { ignoreVary: true });
  event.respondWith(request.mode === "navigate" ? fetch(request).catch(kept) : kept().then((found) => found ?? fetch(request)));
});
