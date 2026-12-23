import { LEVELS, type Thermostat } from "../liquid/thermostat";

/** How much the last frame counts in the mean. */
const LATELY = 0.05;

/** Shows what loose liquid costs on this device and how finely it is divided. A tap tries the other sizes. */
export function showGauge(thermostat: Thermostat): void {
  const gauge = document.createElement("button");
  gauge.style.cssText = "position:fixed;left:8px;top:calc(80px + env(safe-area-inset-top));z-index:99;padding:8px 10px;border:0;border-radius:10px;background:#000b;color:#fff;font:12px/1.45 ui-monospace,monospace;text-align:left;white-space:pre";
  document.body.append(gauge);
  let choice = -1, last = performance.now(), frame = 1 / 60, worst = 0, shown = 0;
  gauge.onclick = () => {
    choice = choice === LEVELS.length - 1 ? -1 : choice + 1;
    thermostat.fixed = LEVELS[choice] ?? null;
    worst = 0;
  };
  const watch = (now: number) => {
    requestAnimationFrame(watch);
    frame += LATELY * ((now - last) / 1000 - frame);
    last = now;
    const { solving, drawing, count, level, price, tries } = thermostat;
    if (count > 0) worst = Math.max(worst, solving + drawing);
    if (now - shown < 250) return;
    shown = now;
    gauge.textContent = [
      `particles  ${level.scale.toFixed(1)}x  ${choice < 0 ? "chosen" : "by hand"}`,
      `loose      ${count}`,
      `solver     ${solving.toFixed(1)} ms`,
      `surface    ${drawing.toFixed(1)} ms`,
      `worst      ${worst.toFixed(1)} ms`,
      `1000 cost  ${price > 0 ? `${price.toFixed(1)} ms` : tries ? "not known" : "too little"}`,
      `frames     ${(1 / frame).toFixed(0)} per s`,
      "tap to change, then drop a new jelly",
    ].join("\n");
  };
  requestAnimationFrame(watch);
}
