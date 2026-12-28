// A kinetic sculpture framed by a copper arch. Houdini looks down -Z with Y up.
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
const plum = [65, 38, 69], dusk = [49, 76, 108], ivory = [255, 223, 180], copper = [221, 110, 64];
const cuts = frame => [{ frame: 0, camera: 'Wide' }, { frame, camera: 'Detail' }];
const orbit = (frame, location) => ({ frame, location });
export const create = {
  frames: 48, fps: { numerator: 24, denominator: 1 }, cuts: cuts(20),
  actors: [
    shape('Floor', 'cube', [0, -0.1, 0], [24, 0.2, 24], dusk),
    shape('Wall', 'cube', [0, 3, -4], [24, 6, 0.2], plum),
    shape('Plinth', 'cylinder', [0, 0.19, 0], [3.7, 0.19, 3.7], ivory),
    shape('Brass', 'cylinder', [0, 0.42, 0], [3.5, 0.04, 3.5], copper),
    shape('Stage', 'cylinder', [0, 0.51, 0], [3.4, 0.05, 3.4], dusk),
    // Concentric drums behind the stage. Each cylinder is two metres tall before scaling.
    ...[copper, ivory, plum].map((color, i) => {
      const diameter = [5.3, 4.55, 4.38][i];
      return { ...shape('Arch' + i, 'cylinder', [0, 0.58, -3.5 + i * 0.22],
        [diameter, 0.08, diameter], color), rotation: [90, 0, 0] };
    }),
    ...Array.from({ length: 8 }, (_, i) => {
      const step = i % 4, h = 0.92 + step * 0.87;
      const x = (i < 4 ? -1 : 1) * (1.23 + 0.73 * step);
      return shape('Flute' + i, 'cylinder', [x, h / 2, -2.32 + step * 0.25], [0.62, h / 2, 0.62],
        step % 2 ? [134, 174, 193] : ivory);
    }),
    { ...shape('Orb', 'sphere', [-1, 1, 0], [0.82, 0.82, 0.82], [225, 80, 60]),
      keys: [orbit(0, [-1, 1, 0]), orbit(47, [-0.25, 1.5, 0])] },
    { ...shape('Prism', 'cube', [0.625, 1, -0.25], [0.75, 0.75, 0.75], ivory), rotation: [0, -20, 0] },
    { name: 'Sun', kind: 'directional_light', rotation: [-43, -32, 0], intensity: 1.12, color: [255, 243, 225] },
    { name: 'Rim', kind: 'point_light', location: [-1.25, 2.6, -1.4], intensity: 4, color: [115, 203, 255] },
    { name: 'Fill', kind: 'point_light', location: [2, 2, 1.5], intensity: 4.25, color: [255, 192, 144] },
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
    shape('Pearl', 'sphere', [0.4375, 0.75, 0.5625], [0.38, 0.38, 0.38], ivory),
    camera('Detail', 33, [4, 2.5, 4], [1, 1.625, 3.625], [0, 1.3125, 0]),
  ],
};
