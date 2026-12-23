/** How often a page that somebody comes back to asks whether there is a new version, in milliseconds. */
const EVERY = 600_000;

/**
 * Keeps the game for when there is no net, and never keeps anybody on an old version. A page on a home screen can stay open
 * for weeks. So it asks when somebody comes back, and loads itself again when that disturbs nobody.
 */
export async function keepFresh(url: string, isBusy: () => boolean): Promise<void> {
  const { serviceWorker } = navigator;
  if (!serviceWorker) return;
  const registration = await serviceWorker.register(url);
  let isOld = false, asked = performance.now();
  registration.addEventListener("updatefound", () => {
    const { installing, active } = registration;
    // The first one is no news.
    if (active) installing?.addEventListener("statechange", () => (isOld ||= installing.state === "activated"));
  });
  document.addEventListener("visibilitychange", () => {
    if (isOld && !isBusy()) return location.reload();
    if (document.hidden || performance.now() - asked < EVERY) return;
    asked = performance.now();
    registration.update().catch(() => {});
  });
}
