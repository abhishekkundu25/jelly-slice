// Browsers for scripts, which cannot make a sound. Import this instead of "playwright": headless ones play through the
// speakers too. All of the sound still runs and can be measured, but it ends in a gain of nothing.
import * as real from "playwright";

function hush() {
  for (const name of ["AudioContext", "webkitAudioContext"]) {
    const Real = window[name];
    if (!Real) continue;
    const { get } = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "destination"), ends = new WeakMap();
    Object.defineProperty(Real.prototype, "destination", {
      configurable: true,
      get() {
        if (!ends.has(this)) {
          const end = new GainNode(this, { gain: 0 });
          end.connect(get.call(this));
          ends.set(this, end);
        }
        return ends.get(this);
      },
    });
  }
}

const quiet = (type) => ({
  async launch(options = {}) {
    const browser = await type.launch({ ...options, headless: true, args: [...(options.args ?? []), ...(type.name() === "chromium" ? ["--mute-audio"] : [])] });
    const make = browser.newContext.bind(browser);
    browser.newContext = async (settings) => {
      const context = await make(settings);
      await context.addInitScript(hush);
      return context;
    };
    browser.newPage = async (settings) => {
      const page = await (await browser.newContext(settings)).newPage();
      return page;
    };
    return browser;
  },
});
export const chromium = quiet(real.chromium), webkit = quiet(real.webkit), firefox = quiet(real.firefox);
