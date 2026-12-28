// A two-camera kinetic sculpture. Unreal uses centimeters with X forward, Y right and Z up.
const degrees = radians => radians * 180 / Math.PI;
function camera(name, focal_length, start, end, target) {
  const pose = (frame, location) => {
    const [x, y, z] = target.map((v, i) => v - location[i]);
    return { frame, location, rotation: [0, degrees(Math.atan2(z, Math.hypot(x, y))), degrees(Math.atan2(y, x))] };
  };
  const keys = [pose(0, start), pose(47, end)];
  return { name, kind: 'camera', focal_length, location: start, rotation: keys[0].rotation, keys };
}
const shape = (name, kind, location, scale, color) => ({ name, kind, location, scale, color });
const blue = [26, 67, 97], ice = [151, 210, 213], gold = [255, 158, 56];
const cuts = frame => [{ frame: 0, camera: 'Wide' }, { frame, camera: 'Detail' }];
const orbit = (frame, location) => ({ frame, location });
export const create = {
  frames: 48, fps: { numerator: 24, denominator: 1 }, cuts: cuts(20),
  actors: [
    shape('Floor', 'cube', [0, 0, -12], [24, 24, 0.24], blue),
    shape('Wall', 'cube', [340, 0, 230], [0.3, 24, 6], blue),
    shape('Plinth', 'cylinder', [0, 0, 20], [3.4, 3.4, 0.4], ice),
    shape('Rim', 'cylinder', [0, 0, 43], [3.1, 3.1, 0.06], gold),
    shape('Stage', 'cylinder', [0, 0, 51], [3, 3, 0.10], blue),
    ...Array.from({ length: 11 }, (_, i) => {
      const h = 140 + Math.abs(i - 5) * 40;
      return shape('Flute' + i, 'cylinder', [215, (i - 5) * 69, h / 2], [0.55, 0.55, h / 100], i % 2 ? ice : [61, 139, 163]);
    }),
    { ...shape('Orb', 'sphere', [0, -90, 100], [0.82, 0.82, 0.82], [225, 80, 60]),
      keys: [orbit(0, [0, -90, 100]), orbit(47, [0, 90, 100])] },
    { ...shape('Prism', 'cube', [25, 65, 102], [0.78, 0.78, 0.78], ice), rotation: [0, 0, 20] },
    { name: 'Sun', kind: 'directional_light', rotation: [0, -49, 33], intensity: 4.5, color: [255, 240, 223] },
    { name: 'RimLight', kind: 'point_light', location: [110, 15, 275], intensity: 36, color: [128, 210, 255] },
    { name: 'Fill', kind: 'point_light', location: [-110, 188, 168], intensity: 15, color: [255, 195, 142] },
    camera('Wide', 34, [-650, -155, 210], [-555, 75, 225], [0, 0, 127]),
    camera('Detail', 41, [-435, 158, 180], [-360, 25, 148], [10, 10, 136]),
  ],
};

export const edit = {
  cuts: cuts(24),
  actors: [
    { name: 'Orb', kind: 'sphere', color: gold, keys: [
      orbit(0, [0, -105, 99]), orbit(11, [0, -68, 169]), orbit(24, [0, -16, 102]),
      orbit(35, [0, -51, 184]), orbit(47, [0, -92, 100]),
    ] },
    { name: 'Prism', kind: 'cube', location: [14, 77, 116], color: [68, 171, 171], keys: [
      { frame: 0, location: [14, 77, 116], rotation: [0, 0, 20] },
      { frame: 47, location: [14, 77, 142], rotation: [40, 25, 148] },
    ] },
    shape('Pearl', 'sphere', [-52, 25, 77], [0.4, 0.4, 0.4], ice),
    camera('Detail', 32, [-422, 215, 196], [-403, 78, 171], [0, -8, 136]),
  ],
};
