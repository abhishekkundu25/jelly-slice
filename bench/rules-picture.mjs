/**
 * Draws docs/rules-curves.png from rounds played by code:
 * `node bench/rules-real.mjs 24 phone --json /tmp/rounds.json && node bench/rules-picture.mjs /tmp/rounds.json`, or with
 * `node bench/rules.ts 500 phone --json /tmp/rounds.json` for the arena made of circles.
 */
import { readFileSync } from "node:fs";
import { chromium } from "../scripts/silent.mjs";

const all = JSON.parse(readFileSync(process.argv[2], "utf8"));
const WHO = [["beginner", "#257de0"], ["average", "#f47230"], ["good", "#00b894"], ["greedy", "#f2a600"]];
const INK = "#191919", SOFT = "#666666", GRID = "#e6e6e6";
const at = (list, share) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(share * list.length))];
const text = (x, y, words, { fill = SOFT, anchor = "start", size = 12, weight = 400 } = {}) =>
  `<text x="${x}" y="${y}" fill="${fill}" text-anchor="${anchor}" font-size="${size}" font-weight="${weight}">${words}</text>`;
const line = (x1, y1, x2, y2, stroke = GRID, width = 1) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round"/>`;
const title = (x, y, head, sub) => text(x, y, head, { fill: INK, size: 15, weight: 600 }) + text(x, y + 18, sub);

/** How many rounds still go on after so many seconds. */
function lasting(x, y, w, h) {
  const END = 330, px = (s) => x + (w * s) / END, py = (share) => y + h - h * share;
  const counts = WHO.map(([who]) => all[who].length), few = Math.min(...counts), many = Math.max(...counts);
  let out = title(x - 36, y - 48, "How long a round lasts", `Share of the rounds by players made of code that still go on, ${few === many ? few : `${few} to ${many}`} of each`);
  for (const share of [0, 0.25, 0.5, 0.75, 1]) out += line(x, py(share), x + w, py(share)) + text(x - 8, py(share) + 4, `${100 * share}%`, { anchor: "end" });
  for (let s = 0; s <= 300; s += 60) out += text(px(s), y + h + 20, s ? `${s / 60} min` : "0", { anchor: "middle" });
  for (const [who, colour] of WHO) {
    const seconds = all[who].map((round) => round.seconds), points = [];
    for (let s = 0; s <= END; s += 3) points.push(`${px(s)},${py(seconds.filter((end) => end > s).length / seconds.length)}`);
    out += `<polyline points="${points.join(" ")}" fill="none" stroke="${colour}" stroke-width="2" stroke-linejoin="round"/>`;
    const middle = at(seconds, 0.5);
    out += `<circle cx="${px(middle)}" cy="${py(0.5)}" r="5" fill="${colour}" stroke="#fff" stroke-width="2"/>`;
  }
  return out;
}

function scores(x, y, w, h) {
  const LOW = Math.log10(400), HIGH = Math.log10(40000), px = (score) => x + (w * (Math.log10(score) - LOW)) / (HIGH - LOW), row = h / WHO.length;
  let out = title(x - 70, y - 48, "What a round brings", "Points: the middle 80% of rounds, and the median");
  for (const score of [500, 1000, 2000, 5000, 10000, 20000]) out += line(px(score), y, px(score), y + h) + text(px(score), y + h + 20, score.toLocaleString("en"), { anchor: "middle" });
  WHO.forEach(([who, colour], i) => {
    const list = all[who].map((round) => round.score), [low, middle, high] = [0.1, 0.5, 0.9].map((share) => at(list, share)), cy = y + (i + 0.5) * row;
    out += text(x - 12, cy + 4, who, { anchor: "end", fill: INK, size: 13 }) + line(px(low), cy, px(high), cy, colour, 6);
    out += `<circle cx="${px(middle)}" cy="${cy}" r="7" fill="${colour}" stroke="#fff" stroke-width="2"/>` + text(px(middle), cy - 14, middle.toLocaleString("en"), { anchor: "middle", fill: INK });
  });
  return out;
}

/** How often a pattern costs an average player a heart. */
function patterns(x, y, w, h) {
  const flown = {}, lost = {};
  for (const { waves, losses } of all.average) {
    for (const wave of waves) flown[wave] = (flown[wave] ?? 0) + 1;
    for (const { wave } of losses) lost[wave] = (lost[wave] ?? 0) + 1;
  }
  const rows = Object.keys(flown).filter((wave) => flown[wave] > (all.average.length > 100 ? 100 : 12) && wave !== "sky").map((wave) => [wave, (100 * (lost[wave] ?? 0)) / flown[wave]]).sort((a, b) => b[1] - a[1]);
  const most = rows[0][1], row = h / rows.length;
  let out = title(x - 84, y - 48, "What costs hearts", "Hearts that an average player loses in 100 waves of each pattern");
  rows.forEach(([wave, n], i) => {
    const top = y + i * row, long = Math.max(1, (w * n) / most);
    out += text(x - 10, top + row / 2 + 4, wave, { anchor: "end", fill: INK }) + `<path d="M${x},${top + 2}h${Math.max(0, long - 4)}q4,0 4,4v${row - 12}q0,4 -4,4h${-Math.max(0, long - 4)}z" fill="#257de0"/>` + text(x + long + 8, top + row / 2 + 4, n.toFixed(0));
  });
  return out;
}

const legend = WHO.map(([who, colour], i) => `<rect x="${40 + i * 110}" y="14" width="12" height="12" rx="3" fill="${colour}"/>` + text(58 + i * 110, 24, who, { fill: INK, size: 13 })).join("");
const W = 1180, H = 800;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="system-ui, sans-serif"><rect width="100%" height="100%" fill="#fff"/>${legend}${lasting(76, 116, 540, 250)}${scores(110, 500, 506, 220)}${patterns(770, 116, 340, 604)}</svg>`;
const browser = await chromium.launch({ channel: "chrome", args: ["--mute-audio"] });
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1.5 });
await page.setContent(`<body style="margin:0">${svg}`);
await page.screenshot({ path: new URL("../docs/rules-curves.png", import.meta.url).pathname });
await browser.close();
