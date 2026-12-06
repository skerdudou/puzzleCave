// Writes src/levels.gen.json, the levels the Worker bundles: each level's data, fingerprint and
// baseline record from its saved solution. Run by `dev` and `deploy` (Node, tsx).
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadPack } from '@puzzlecave/tiled';
import {
  bestKnownMoves,
  provenOptima,
  readArchives,
  readSolutions,
} from '../../game/src/server/solutions';
import { levelEntries, type LevelsFile } from '../src/levels';

const dir = fileURLToPath(new URL('../../../levels', import.meta.url));
const out = fileURLToPath(new URL('../src/levels.gen.json', import.meta.url));

const pack = loadPack(dir);
if (pack.errors.length) {
  console.error(`levels: ${pack.errors.length} error(s)\n${pack.errors.join('\n')}`);
  process.exit(1);
}
const file: LevelsFile = {
  levels: levelEntries(
    pack.levels,
    {
      best: bestKnownMoves(dir),
      archives: readArchives(dir),
      proven: provenOptima(dir),
      solutions: readSolutions(dir),
    },
    pack.chapters,
  ),
  chapters: pack.chapters.map((c) => [...c.levels]),
};
writeFileSync(out, JSON.stringify(file));
console.log(`${out}: ${pack.levels.length} levels`);
