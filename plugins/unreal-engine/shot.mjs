import { shotSchemas, validateShot } from 'openfilm/shot-schema';

const asset = { type: 'string', maxLength: 240, description: 'Local asset package path such as /Game/Props/Chair, without the .Chair suffix.',
  pattern: '^/(Game|Engine)/[\\p{L}\\p{M}\\p{N}_-]+(?:/[\\p{L}\\p{M}\\p{N}_-]+)*$' };

export const schemas = shotSchemas({
  project: 'Absolute path to a local .uproject file.',
  engine: 'Installed major.minor version. Defaults to the discovered editor.',
  versionPattern: '^5\\.\\d+$',
  targets: { map: asset, sequence: asset },
  location: 'World X, Y, Z in centimeters.',
  rotation: 'Roll, pitch and yaw in degrees.',
  kinds: ['cube', 'sphere', 'cylinder', 'cone', 'plane', 'camera', 'mesh', 'point_light', 'directional_light', 'rect_light'],
  fields: { mesh: asset, material: asset },
});

export function validate(action, args) {
  validateShot(schemas, action, args);
  if (!args.map) return;
  if (![args.map, args.sequence].every(p => p.startsWith('/Game/')) || args.map.toLowerCase() === args.sequence.toLowerCase()) {
    throw new Error('Choose distinct /Game/ package paths for the map and sequence.');
  }
}
