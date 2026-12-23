/** What a player can set. It stays in the browser. */
export interface Settings {
  /** 0 to 1. */
  music: number;
  effects: number;
  muted: boolean;
  /** Less motion. */
  calm: boolean;
  buzz: boolean;
}

export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, text: string): void;
}

const KEY = "jelly-slice.settings";

/** Storage can be missing, full, forbidden or full of nonsense. None of that may keep anybody from playing. */
export function safely(open: () => Store): { read(key: string): string | null; write(key: string, text: string): void } {
  return {
    read(key) {
      try {
        return open().getItem(key);
      } catch {
        return null;
      }
    },
    write(key, text) {
      try {
        open().setItem(key, text);
      } catch {
        // Then it is only known until the page is closed.
      }
    },
  };
}

export type Keep = ReturnType<typeof safely>;

export function readSettings(keep: Keep, wantsCalm: boolean): Settings {
  let found: Partial<Record<keyof Settings, unknown>> = {};
  try {
    const parsed: unknown = JSON.parse(keep.read(KEY) ?? "{}");
    if (typeof parsed === "object" && parsed) found = parsed;
  } catch {
    // As if there were none.
  }
  const level = (value: unknown, otherwise: number) => (typeof value === "number" && value >= 0 && value <= 1 ? value : otherwise);
  const flag = (value: unknown, otherwise: boolean) => (typeof value === "boolean" ? value : otherwise);
  return {
    music: level(found.music, 0.8), effects: level(found.effects, 1),
    muted: flag(found.muted, false), calm: flag(found.calm, wantsCalm), buzz: flag(found.buzz, true),
  };
}

export const writeSettings = (keep: Keep, settings: Settings): void => keep.write(KEY, JSON.stringify(settings));
