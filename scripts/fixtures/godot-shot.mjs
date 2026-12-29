// A sunrise between stepped towers. Godot looks down -Z with Y up.
const degrees = radians => radians * 180 / Math.PI;
function camera(name, focal_length, start, end, target) {
  const pose = (frame, location) => {
    const [x, y, z] = target.map((v, i) => v - location[i]);
    return { frame, location, rotation: [degrees(Math.atan2(y, Math.hypot(x, z))), degrees(Math.atan2(-x, -z)), 0] };
  };
  const keys = [pose(0, start), pose(47, end)];
  return { name, kind: 'camera', focal_length, location: start, rotation: keys[0].rotation, keys };
}
const shape = (name, kind, location, scale, color) => ({ name, kind, location, scale, color });
const sky = [66, 139, 177], cobalt = [33, 58, 113], chalk = [218, 232, 225], coral = [244, 121, 83];
const cuts = frame => [{ frame: 0, camera: 'Wide' }, { frame, camera: 'Detail' }];
const orbit = (frame, location) => ({ frame, location });
export const create = {
  frames: 48, fps: { numerator: 24, denominator: 1 }, cuts: cuts(20),
  actors: [
    shape('Floor', 'cube', [0, -0.1, 0], [24, 0.2, 24], cobalt),
    shape('Wall', 'cube', [0, 3, -4], [24, 6, 0.2], sky),
    shape('Plinth', 'cylinder', [0, 0.19, 0], [3.7, 0.19, 3.7], chalk),
    shape('RimBand', 'cylinder', [0, 0.42, 0], [3.5, 0.04, 3.5], coral),
    shape('Stage', 'cylinder', [0, 0.51, 0], [3.4, 0.05, 3.4], cobalt),
    { ...shape('Sunrise', 'cylinder', [-0.55, 1.7, -3.5], [2.9, 0.08, 2.9], [255, 199, 96]), rotation: [90, 0, 0] },
    // Stagger both rows so the two moving cameras reveal the sides of the towers.
    ...Array.from({ length: 10 }, (_, i) => {
      const step = i % 5, side = i < 5 ? -1 : 1;
      const h = [0.76, 1.38, 2.12, 2.9, 4.0][step];
      const x = side * (0.63 + 0.75 * step);
      return { ...shape('Tower' + i, 'cube', [x, h / 2, -2.65 + step * 0.25], [0.62, h, 0.68],
        [coral, chalk, [77, 176, 184], chalk, cobalt][step]), rotation: [0, side * 18, 0] };
    }),
    { ...shape('Orb', 'sphere', [-1, 1, 0], [0.82, 0.82, 0.82], [225, 80, 60]),
      keys: [orbit(0, [-1, 1, 0]), orbit(47, [-0.25, 1.5, 0])] },
    { ...shape('Prism', 'cube', [0.625, 1, -0.25], [0.75, 0.75, 0.75], chalk), rotation: [0, -20, 0] },
    { name: 'Sun', kind: 'directional_light', rotation: [-43, -32, 0], intensity: 0.22, color: [255, 243, 225] },
    { name: 'Rim', kind: 'point_light', location: [-1.25, 2.6, -1.4], intensity: 0.045, color: [115, 203, 255] },
    { name: 'Fill', kind: 'point_light', location: [2, 2, 1.5], intensity: 0.055, color: [255, 192, 144] },
    camera('Wide', 36, [-2.25, 2.5, 6.75], [0.25, 2.125, 5.25], [0, 1.25, 0]),
    camera('Detail', 32, [3.5, 2.25, 4.75], [1, 1.625, 4], [0, 1.25, 0]),
  ],
};

export const edit = {
  cuts: cuts(24),
  actors: [
    { name: 'Orb', kind: 'sphere', color: [255, 158, 56], keys: [
      orbit(0, [-1, 1, 0]), orbit(11, [-0.6875, 1.6875, 0]), orbit(24, [-0.25, 1, 0]),
      orbit(35, [-0.5625, 1.8125, 0]), orbit(47, [-1, 1, 0]),
    ] },
    { name: 'Prism', kind: 'cube', location: [0.75, 1.125, -0.125], color: [52, 182, 175], keys: [
      { frame: 0, location: [0.75, 1.125, -0.125], rotation: [0, -20, 0] },
      { frame: 47, location: [0.75, 1.4375, -0.125], rotation: [-25, -148, 40] },
    ] },
    shape('Pearl', 'sphere', [0.4375, 0.75, 0.5625], [0.38, 0.38, 0.38], chalk),
    camera('Detail', 33, [4, 2.5, 4], [1, 1.625, 3.625], [0, 1.3125, 0]),
  ],
};
