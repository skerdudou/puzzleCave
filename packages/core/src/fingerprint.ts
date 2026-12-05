import type { LevelData } from './types';

/**
 * A short identity of a level's layout: 8 hex characters (FNV-1a, 32 bits) over what changes how it
 * plays. Name, author and thresholds are left out, so renaming or re-tuning a level keeps its
 * records valid, while any change to the map invalidates them.
 */
export function levelFingerprint(level: LevelData): string {
  const text = JSON.stringify([
    level.width,
    level.height,
    level.terrain,
    level.objects,
    level.start,
    level.initialKeys,
  ]);
  let h = 0x811c9dc5;
  // the text is hashed as UTF-8 bytes so the result does not depend on the platform
  for (const byte of new TextEncoder().encode(text)) {
    h ^= byte;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
