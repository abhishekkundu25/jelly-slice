import { afterEach, expect, it, vi } from "vitest";
import { createSound } from ".";

class Device {
  state = "suspended";
  onstatechange?: () => void;
  async resume() { this.state = "running"; }
  async suspend() { this.state = "suspended"; }
  async close() { this.state = "closed"; }
}

function page() {
  const device = new Device();
  const opened = vi.fn();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("document", doc);
  vi.stubGlobal("Worker", class { postMessage() {} terminate() {} });
  vi.stubGlobal("AudioContext", class { constructor() { opened(); return device; } });
  return { device, opened, doc, sound: createSound(42) };
}

afterEach(() => vi.unstubAllGlobals());

it("only opens on a gesture, once, and releases the device on disposal", () => {
  const { device, opened, sound } = page();
  sound.hear([{ kind: "round", phase: "ready", score: 0, best: 0 }], 0);
  sound.setMuted(true);
  sound.button();
  expect(opened).not.toHaveBeenCalled();
  sound.unlock();
  sound.unlock();
  expect(opened).toHaveBeenCalledOnce();
  expect(device.state).toBe("running");
  sound.dispose();
  window.dispatchEvent(new Event("pointerdown"));
  sound.unlock();
  expect(device.state).toBe("closed");
  expect(opened).toHaveBeenCalledOnce();
});

it("resumes after interruptions and waits out a hidden tab or frozen page", () => {
  const { device, doc, sound } = page();
  sound.unlock();
  device.state = "interrupted";
  device.onstatechange?.();
  expect(device.state).toBe("running");
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  device.onstatechange?.();
  expect(device.state).toBe("suspended");
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(device.state).toBe("running");
  window.dispatchEvent(new Event("pagehide"));
  device.onstatechange?.();
  window.dispatchEvent(new Event("focus"));
  expect(device.state).toBe("suspended");
  window.dispatchEvent(new Event("pageshow"));
  expect(device.state).toBe("running");
  sound.dispose();
});

it("can pause before unlock and keeps a visible device available for controls", () => {
  const { device, doc, opened, sound } = page();
  sound.resume();
  sound.pause();
  sound.pause();
  expect(opened).not.toHaveBeenCalled();
  sound.unlock();
  sound.button();
  sound.setMusic(0.5);
  sound.setEffects(0.8);
  expect(device.state).toBe("running");
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  sound.resume();
  sound.resume();
  expect(device.state).toBe("suspended");
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  expect(device.state).toBe("running");
  sound.dispose();
});
