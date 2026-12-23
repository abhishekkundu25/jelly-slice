import type { Vec3 } from "../core/types.ts";
import type { Home } from "./layout.ts";

/** An impulse as `Physics.impulse` takes it, on one jelly and seen from its own origin. */
export interface Kick {
  readonly center: Vec3;
  readonly radius: number;
  readonly velocity: Vec3;
}

export interface Wave {
  readonly x: number;
  readonly z: number;
  /** Units per second. */
  readonly speed: number;
  /** Speed that the wave gives to jelly right where it starts, in units per second. */
  readonly strength: number;
  /** Distance after which nothing is left of it. */
  readonly range: number;
}

/** Large enough for the whole foot of a jelly, so that the push is strong below and fades towards the top. */
const RADIUS = 1.9;
/** Share of the push that goes up, and share that goes on in the direction of the wave. */
const UP = 0.8, ON = 0.6;

/** Rings that run through the field and kick every jelly once as they pass below it. */
export function createWaves(homes: () => readonly Home[]) {
  let waves: (Wave & { radius: number })[] = [];
  return {
    get count() {
      return waves.length;
    },
    add: (wave: Wave) => void waves.push({ ...wave, radius: 0 }),
    /** Moves the rings on and reports every jelly among the first `count` that one has reached. */
    advance(dt: number, count: number, kick: (jelly: number, kick: Kick) => void) {
      for (const wave of waves) {
        const before = wave.radius;
        wave.radius += wave.speed * dt;
        homes().slice(0, count).forEach((home, jelly) => {
          const dx = home.x - wave.x, dz = home.z - wave.z, distance = Math.hypot(dx, dz);
          if (distance < before || distance >= wave.radius || distance > wave.range) return;
          // Its energy spreads over a longer and longer ring.
          const speed = (wave.strength * (1 - (distance / wave.range) ** 2)) / Math.sqrt(1 + 0.5 * distance);
          kick(jelly, kickOf(home, distance > 0.3 ? [dx / distance, dz / distance] : [0, 0], speed));
        });
      }
      waves = waves.filter(({ radius, range }) => radius < range);
    },
  };
}

/** The wave comes up from the table on the side that it reaches first. */
function kickOf({ yaw }: Home, [dx, dz]: readonly [number, number], speed: number): Kick {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const x = c * dx - s * dz, z = s * dx + c * dz;
  return { center: [-0.5 * x, 0, -0.5 * z], radius: RADIUS, velocity: [ON * speed * x, UP * speed, ON * speed * z] };
}
