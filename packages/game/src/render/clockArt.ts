import type { Rgba } from './upscale';

/**
 * The arcade's clock (a bonus: picked, it stops the fire 5 s), 16 × 16, drawn here like the
 * barrel's pebbles: a round brass clock on two feet, its winding knob on top, a pale face and its
 * hands at three o'clock. '.' is clear.
 */
const CLOCK = [
  '................',
  '......oooo......',
  '......oggo......',
  '....oooooooo....',
  '...oggggggggo...',
  '..oggffffffggo..',
  '..ogfffhffffgo..',
  '..ogfffhffffgo..',
  '..ogfffhhhhfgo..',
  '..ogffffffffgo..',
  '..ogffffffffgo..',
  '..oggffffffggo..',
  '...oggggggggo...',
  '....oooooooo....',
  '...oo......oo...',
  '................',
];
const COLOURS: Record<string, number> = {
  o: 0x3a2414, // the outline
  g: 0xd9a531, // the brass
  f: 0xf4ecd0, // the face
  h: 0x2a1a10, // the hands
};

/** The clock's pixels (the CLOCK texture, made at start-up by the boot screen). */
export function clockArt(): Rgba {
  const w = CLOCK[0]!.length;
  const h = CLOCK.length;
  const data = new Uint8Array(w * h * 4);
  CLOCK.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      const rgb = COLOURS[ch];
      if (rgb === undefined) return;
      data.set([(rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff, 0xff], (y * w + x) * 4);
    }),
  );
  return { w, h, data };
}
