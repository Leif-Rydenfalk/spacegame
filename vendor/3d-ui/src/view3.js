// 3d-ui/view3: how you look at it. 'flat' is an orthographic camera: nothing gets smaller further away, lines that are level stay level.
// slant [x, y] leans the depth instead of the page: a thing that stands 10 high is drawn 10 * slant to the side, so you see its flanks while
// everything written on it stays straight, sharp and exactly where it was. 'eye' is a camera that sees the way an eye does.
//   { kind: 'flat', slant: [-0.3, 0.45] }   { kind: 'eye' }
// Turning a device (turn: [x, y, z] in degrees) works with both; with 'flat' that gives the engineer's drawing, e.g. turn: [-35, 0, 45].
import * as THREE from 'three';
export const FRONT = 10, FAR = 1500;                                   // the height of a front plate, and how far away the camera stands
export const VIEWS = { front: { kind: 'flat', slant: [0, 0] }, desk: { kind: 'flat', slant: [0, 0.5] }, corner: { kind: 'flat', slant: [-0.3, 0.42] }, deep: { kind: 'flat', slant: [-0.55, 0.7] }, eye: { kind: 'eye', slant: [0, 0] } };
export const seeing = v => { const o = typeof v === 'string' ? VIEWS[v] : v || VIEWS.eye; if (!o) throw new Error('no such view: ' + v); return { kind: o.kind || 'flat', slant: [...(o.slant || [0, 0])] }; };
// where the lamp hangs, seen from the page: x right, y up, z towards you. 'above': shadows fall straight down the page. A lamp right in front of the page ([0, 0, 1]) shines back into the eye and hides the shadows, so none is offered
export const LIGHTS = { corner: [-0.52, 0.72, 0.66], above: [0, 0.86, 0.66] };
export const lit = v => { const o = typeof v === 'string' ? LIGHTS[v] : v || LIGHTS.corner; if (!o || o.length !== 3 || !o.every(Number.isFinite)) throw new Error('no such light: ' + v); const n = Math.hypot(...o); if (!(o[2] / n > 0.15)) throw new Error('the light has to come from in front'); return o.map(c => c / n); };
export function camera(view) { return view.kind === 'eye' ? new THREE.PerspectiveCamera(30, 1, 300, 3600) : new THREE.OrthographicCamera(-1, 1, 1, -1, 300, 3600); }
export function aimAt(cam, view, w, h) {
  cam.position.set(0, 0, FAR); cam.updateMatrixWorld();
  if (view.kind === 'eye') { cam.fov = 2 * Math.atan(h / 2 / FAR) * 180 / Math.PI; cam.aspect = w / h; cam.updateProjectionMatrix(); return; }
  cam.left = -w / 2; cam.right = w / 2; cam.top = h / 2; cam.bottom = -h / 2; cam.updateProjectionMatrix(); cam.projectionMatrix.multiply(lean(view, FAR - FRONT)); cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
}
// the slant as a matrix; at: how far below the origin the height is that does not move
export function lean({ slant: [x, y] }, at = -FRONT) { return new THREE.Matrix4().set(1, 0, x, x * at, 0, 1, y, y * at, 0, 0, 1, 0, 0, 0, 0, 1); }
// the line of sight through a point of the screen, seen from the middle, y up
export function sight(view, x, y, ray) { const [a, b] = view.slant; if (view.kind === 'eye') { ray.origin.set(0, 0, FAR); ray.direction.set(x, y, -FAR).normalize(); } else { ray.origin.set(x - (FAR - FRONT) * a, y - (FAR - FRONT) * b, FAR); ray.direction.set(a, b, -1).normalize(); } return ray; }
// how far a point at height z moves on the screen, x right and y down, for a place [x, y] from the middle
export const shift = (view, z, x, y) => { if (view.kind === 'eye') { const k = z / (FAR - z); return [x * k, y * k]; } return [(z - FRONT) * view.slant[0], -(z - FRONT) * view.slant[1]]; };
const M = new THREE.Matrix4(), T = new THREE.Matrix4(), f = v => +v.toFixed(5);
// the same turn as CSS, for words that lie on a device. lift: how high it stands above its place. o: from the middle of the element to the middle of the screen
export function pose3(view, q, lift, [ox, oy] = [0, 0]) {
  M.makeRotationFromQuaternion(q); M.elements[14] = lift; if (view.kind !== 'eye') M.premultiply(lean(view)).multiply(T.makeTranslation(0, 0, FRONT)); const m = M.elements;
  const t = `matrix3d(${f(m[0])},${f(-m[1])},${f(m[2])},0,${f(-m[4])},${f(m[5])},${f(-m[6])},0,${f(m[8])},${f(-m[9])},${f(m[10])},0,${f(m[12])},${f(-m[13])},${f(m[14])},1)`;
  return view.kind === 'eye' ? `translate(${f(ox)}px,${f(oy)}px) perspective(${FAR}px) translate(${f(-ox)}px,${f(-oy)}px) ${t}` : t;
}
