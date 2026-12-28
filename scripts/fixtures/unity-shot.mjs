// An orrery in a stepped pavilion. Unity uses metres, Y up and +Z forward.
const degrees = radians => radians * 180 / Math.PI;
function camera(name, focal_length, start, end, target) {
  const pose = (frame, location) => {
    const [x, y, z] = target.map((v, i) => v - location[i]);
    return { frame, location, rotation: [degrees(Math.atan2(-y, Math.hypot(x, z))), degrees(Math.atan2(x, z)), 0] };
  };
  const keys = [pose(0, start), pose(47, end)];
  return { name, kind: 'camera', focal_length, location: start, rotation: keys[0].rotation, keys };
}
const shape = (name, kind, location, scale, color) => ({ name, kind, location, scale, color });
const navy = [21, 45, 76], lagoon = [36, 121, 137], porcelain = [193, 228, 222], gold = [255, 158, 56];
const cuts = frame => [{ frame: 0, camera: 'Wide' }, { frame, camera: 'Detail' }];
const orbit = (frame, location) => ({ frame, location });
export const create = {
  frames: 48, fps: { numerator: 24, denominator: 1 }, cuts: cuts(20),
  actors: [
    shape('Floor', 'cube', [0, -0.1, 0], [24, 0.2, 24], lagoon),
    shape('Wall', 'cube', [0, 3, 4], [24, 6, 0.2], navy),
    // Unity cylinders have unit diameter and a height of two.
    shape('Plinth', 'cylinder', [0, 0.19, 0], [3.7, 0.19, 3.7], porcelain),
    shape('Brass', 'cylinder', [0, 0.42, 0], [3.5, 0.04, 3.5], gold),
    shape('Stage', 'cylinder', [0, 0.51, 0], [3.4, 0.05, 3.4], navy),
    { ...shape('Halo', 'cylinder', [-0.5, 1.65, 3.5], [3.1, 0.08, 3.1], [255, 188, 98]), rotation: [90, 0, 0] },
    { ...shape('Eclipse', 'cylinder', [-0.33, 1.49, 3.3], [2.8, 0.08, 2.8], lagoon), rotation: [90, 0, 0] },
    ...Array.from({ length: 9 }, (_, i) => {
      const h = 0.72 + 0.21 * (i - 4) ** 2;
      return shape('Pipe' + i, 'cylinder', [(i - 4) * 0.87, h / 2, 2.3], [0.68, h / 2, 0.68],
        i % 2 ? porcelain : [76, 160, 174]);
    }),
    { ...shape('Orb', 'sphere', [-1, 1, 0], [0.82, 0.82, 0.82], [225, 80, 60]),
      keys: [orbit(0, [-1, 1, 0]), orbit(47, [-0.25, 1.5, 0])] },
    { ...shape('Prism', 'cube', [0.625, 1, 0.25], [0.75, 0.75, 0.75], porcelain), rotation: [0, 20, 0] },
    { name: 'Sun', kind: 'directional_light', rotation: [43, 32, 0], intensity: 0.64, color: [255, 243, 225] },
    { name: 'Rim', kind: 'point_light', location: [-1.25, 2.6, 1.4], intensity: 0.32, color: [115, 203, 255] },
    { name: 'Fill', kind: 'point_light', location: [2, 2, -1.5], intensity: 0.2, color: [255, 192, 144] },
    camera('Wide', 43, [-2.25, 2.5, -6.75], [0.25, 2.125, -5.25], [0, 1.25, 0]),
    camera('Detail', 38, [3.5, 2.25, -4.75], [1, 1.625, -4], [0, 1.25, 0]),
  ],
};

export const edit = {
  cuts: cuts(24),
  actors: [
    { name: 'Orb', kind: 'sphere', color: gold, keys: [
      orbit(0, [-1, 1, 0]), orbit(11, [-0.6875, 1.6875, 0]), orbit(24, [-0.25, 1, 0]),
      orbit(35, [-0.5625, 1.8125, 0]), orbit(47, [-1, 1, 0]),
    ] },
    { name: 'Prism', kind: 'cube', location: [0.75, 1.125, 0.125], color: [52, 182, 175], keys: [
      { frame: 0, location: [0.75, 1.125, 0.125], rotation: [0, 20, 0] },
      { frame: 47, location: [0.75, 1.4375, 0.125], rotation: [25, 148, 40] },
    ] },
    shape('Pearl', 'sphere', [0.4375, 0.75, -0.5625], [0.38, 0.38, 0.38], porcelain),
    camera('Detail', 40, [4, 2.5, -4], [1, 1.625, -3.625], [0, 1.3125, 0]),
  ],
};
