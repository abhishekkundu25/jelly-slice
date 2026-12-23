// Keeps the game for when there is no net. vite.config.ts writes in what it is made of.
const NAME = `jelly-slice-${"VERSION"}`, FILES = ["FILES"];
/** Milliseconds after which a net that hardly works counts as none. */
const PATIENCE = 4000;
const isOurs = (name) => name.startsWith("jelly-slice-");

addEventListener("install", (event) => {
  // The page has no version in its name, so an old one that the browser still has must not get in here.
  const files = FILES.map((name) => (name === "./" ? new Request(name, { cache: "reload" }) : name));
  event.waitUntil(caches.open(NAME).then((cache) => cache.addAll(files)).then(() => skipWaiting()));
});
addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => isOurs(name) && name !== NAME).map((name) => caches.delete(name)))));
});

// Some servers answer with Vary, although every answer is the same.
const kept = (what) => caches.match(what, { ignoreVary: true });
/** The page itself is always the newest there is, unless the net or the server fails. */
async function newest(request) {
  const fresh = fetch(request, { cache: "no-cache" });
  const good = fresh.then((answer) => (answer.ok || answer.type === "opaqueredirect" ? answer : Promise.reject(answer.status)));
  const late = new Promise((_, fail) => setTimeout(fail, PATIENCE));
  return Promise.race([good, late]).catch(async () => (await kept("./")) ?? fresh);
}

addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  // Everything else has its content in its name, or hardly ever changes.
  event.respondWith(request.mode === "navigate" ? newest(request) : kept(request).then((found) => found ?? fetch(request)));
});
