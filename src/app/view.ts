import * as THREE from "three";

const TARGET_HEIGHT = 0.55;
/** How far the camera follows jelly that has moved away from the middle of the table. */
const FOLLOW = 0.75;
const MIN_PITCH = 0.12;
const MAX_PITCH = 1.05;

/** Orbit camera and the pointer rays that start from it. */
export class View {
  private readonly goal = { yaw: 0, pitch: 0.326, distance: 6.87 };
  private readonly now = { ...this.goal };
  private readonly raycaster = new THREE.Raycaster();
  private readonly target = new THREE.Vector3(0, TARGET_HEIGHT, 0);
  private shake = 0;

  constructor(private readonly camera: THREE.PerspectiveCamera, private readonly canvas: HTMLCanvasElement) {
    this.place();
  }

  get yaw(): number {
    return this.now.yaw;
  }

  orbit(dx: number, dy: number): void {
    this.goal.yaw -= dx * 0.006;
    this.goal.pitch = THREE.MathUtils.clamp(this.goal.pitch + dy * 0.005, MIN_PITCH, MAX_PITCH);
  }

  /** Goes up, if need be, to look down at least this steeply. */
  tilt(pitch: number): void {
    this.goal.pitch = Math.max(this.goal.pitch, pitch);
  }

  zoom(factor: number): void {
    this.goal.distance = THREE.MathUtils.clamp(this.goal.distance * factor, 3.6, 12);
  }

  /** Steps back, if need be, so that things standing at the sides are in the picture. */
  widen(distance: number): void {
    this.goal.distance = Math.max(this.goal.distance, distance);
  }

  jolt(amount: number): void {
    this.shake = Math.max(this.shake, amount);
  }

  /** Drifts towards the jelly. Call it only while nobody is dragging, or the drag plane moves too. */
  follow(middle: THREE.Vector3, dt: number, height = TARGET_HEIGHT): void {
    const goal = new THREE.Vector3(middle.x * FOLLOW, height, middle.z * FOLLOW);
    this.target.lerp(goal, 1 - Math.exp(-1.8 * dt));
  }

  update(dt: number): void {
    const ease = 1 - Math.exp(-14 * dt);
    this.now.yaw += (this.goal.yaw - this.now.yaw) * ease;
    this.now.pitch += (this.goal.pitch - this.now.pitch) * ease;
    this.now.distance += (this.goal.distance - this.now.distance) * ease;
    this.shake *= Math.exp(-11 * dt);
    this.place();
  }

  private place(): void {
    const { yaw, pitch, distance } = this.now;
    this.camera.position
      .set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
      .multiplyScalar(distance)
      .add(this.target);
    this.camera.position.y += this.shake * Math.sin(performance.now() * 0.06);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }

  ray(x: number, y: number): THREE.Ray {
    // At a lower quality the canvas is enlarged from its lower left corner and reaches out of the page.
    const { left, bottom } = this.canvas.getBoundingClientRect(), { clientWidth, clientHeight } = this.canvas;
    const point = new THREE.Vector2(((x - left) / clientWidth) * 2 - 1, ((bottom - y) / clientHeight) * 2 - 1);
    this.raycaster.setFromCamera(point, this.camera);
    return this.raycaster.ray;
  }

  /** Where a world point is on the page. */
  pixel(point: THREE.Vector3): { x: number; y: number } {
    const { left, bottom } = this.canvas.getBoundingClientRect(), { clientWidth, clientHeight } = this.canvas;
    const { x, y } = point.clone().project(this.camera);
    return { x: left + ((x + 1) / 2) * clientWidth, y: bottom - ((y + 1) / 2) * clientHeight };
  }

  /** The pointer on the plane that faces the camera and goes through `through`. */
  onFacingPlane(x: number, y: number, through: THREE.Vector3): THREE.Vector3 {
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(this.forward(), through);
    return this.ray(x, y).intersectPlane(plane, new THREE.Vector3()) ?? through.clone();
  }

  /** The pointer on the horizontal plane at `height`, or null above the horizon or off the table. */
  onLevel(x: number, y: number, height: number): THREE.Vector3 | null {
    const point = this.ray(x, y).intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height), new THREE.Vector3());
    return point && Math.hypot(point.x, point.z) < 7 ? point : null;
  }

  forward(): THREE.Vector3 {
    return this.camera.getWorldDirection(new THREE.Vector3());
  }

  /** Stereo position of a world point, -1 to 1. */
  pan(point: THREE.Vector3): number {
    return THREE.MathUtils.clamp(point.clone().project(this.camera).x, -1, 1) * 0.6;
  }
}
