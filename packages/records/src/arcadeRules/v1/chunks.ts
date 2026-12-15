// FROZEN: the arcade rules 1, copied from packages/core/src/arcade/chunks.ts by
// `npm run arcade:freeze`. Never edit: the records Worker replays the runs of rules 1 with it.
/**
 * The arcade's pieces of cave, drawn by hand and laid end to end as the run goes (world.ts).
 *
 * A piece is 7, 9, 11 or 13 rows high. The strip's open band grows with the distance (7 rows,
 * then 9, 11, 13: bandAt in world.ts), and a piece goes in a band 0 to 2 rows higher than itself,
 * the rest of the band filled with rock, above or below it. Its first and last columns are its
 * edges: the rows open there (floor) are its doors, and a piece only follows another at a height
 * where at least one of its left doors meets a right door of the strip's end, so the walls of
 * the two meet with no empty column between them. chunks.test.ts checks that each piece, from
 * any of its left doors, lets the player reach every one of its right doors: a run always goes
 * on. Some pieces wind, and send the player back left a while.
 *
 * Legend: `.` floor, `,` gravel (a barrel may leave it, never come back), `#` wall, `~` water
 * (deadly), `B` barrel (sinks into water as a bridge), `k` key (carried from piece to piece), `D`
 * door (takes a key). A piece needs no key brought from an earlier one.
 * `level`: the phase from which the piece may come (0 walls, 1 water and barrels, 2 harder).
 *
 * Families: a variant of a piece (the same idea, its way out or its things moved) names that
 * piece as its `family`. A family is drawn as one piece, whatever its number of variants, and two
 * pieces of one family never follow each other (world.ts).
 */
export interface ChunkDef {
  id: string;
  /** the piece it is a variant of (the family's first piece, which names none) */
  family?: string;
  /** the level of the game it winks at, if any (its English name) */
  from?: string;
  level: number;
  /** the piece cannot be crossed without pushing a barrel, or opening a door (tested) */
  needs?: 'push' | 'door';
  rows: readonly string[];
}

/** The heights a piece may have. */
export const CHUNK_HEIGHTS = [7, 9, 11, 13] as const;
/** The strip's rows, wall rows included: the highest band and a wall row above and below. */
export const STRIP_ROWS = 15;
/** How many rows of rock a piece may leave in its band. */
export const MAX_FILL = 2;

export const CHUNKS: readonly ChunkDef[] = [
  // ---- 7 rows: the start (walls only), then water, barrels and gravel
  {
    // in at the top: right, down, back left, down, right again
    id: 'snake7',
    level: 0,
    rows: [
      '##########', //
      '.......###',
      '######.###',
      '#......###',
      '#.########',
      '#.........',
      '##########',
    ],
  },
  {
    // up and over: the way out is above
    id: 'switchback7',
    level: 0,
    rows: [
      '###.....##', //
      '###.###.##',
      '#...#.#.##',
      '..#.#.#...',
      '#.#.#.#.##',
      '#.#...#..#',
      '#.#####..#',
    ],
  },
  {
    id: 'twoRooms7',
    from: 'Two Doors',
    level: 0,
    rows: [
      '#....#....#', //
      '#.##.#.##.#',
      '#..#...#..#',
      '...#.#.#...',
      '#..#...#..#',
      '#.##.#.##.#',
      '#....#....#',
    ],
  },
  {
    id: 'corridors7',
    level: 0,
    rows: [
      '###.......#', //
      '#...#####.#',
      '#.#.....#..',
      '..#####.#.#',
      '#.....#.#..',
      '#.###.#...#',
      '#...#######',
    ],
  },
  {
    id: 'gaps7',
    level: 0,
    rows: [
      '####.###', //
      '####.###',
      '.....###',
      '###..###',
      '###.....',
      '###.####',
      '###.####',
    ],
  },
  {
    id: 'hook7',
    level: 0,
    rows: [
      '#########', //
      '....#...#',
      '###.#.#.#',
      '#...#.#..',
      '#.###.#.#',
      '#.....#.#',
      '#########',
    ],
  },
  {
    id: 'river7',
    level: 1,
    needs: 'push',
    rows: [
      '###.#~#.#', //
      '#...#~#..',
      '#.B..~...',
      '#...#~#.#',
      '....#~#.#',
      '###.#~###',
      '###.#~###',
    ],
  },
  {
    // two channels, their crossings on different rows
    id: 'twinChannels7',
    from: 'Twin Channels',
    level: 1,
    needs: 'push',
    rows: [
      '#..#~#...#~##', //
      '#.B.~...#.~.#',
      '#..#~#.B.#~.#',
      '...#~#...#~.#',
      '#..#~#..B.~..',
      '#..#~#...#~.#',
      '####~#####~##',
    ],
  },
  {
    // a river two cells wide: two barrels for one crossing
    id: 'ford7',
    from: 'The Ford',
    level: 1,
    needs: 'push',
    rows: [
      '##..~~.#', //
      '#...~~..',
      '#.B.~~.#',
      '#.B.~~.#',
      '....~~.#',
      '#...~~.#',
      '##..~~##',
    ],
  },
  {
    // the barrel keeps to the floor, the gravel its rails and its stops: round the bends to the water
    id: 'switchyard7',
    from: 'Switchyard',
    level: 1,
    needs: 'push',
    rows: [
      '############',
      '#,,,,,,,,~.#',
      '#,B..,...~.#',
      '.,,,.,.,,~..',
      '#,,,...,,~.#',
      '#,,,,,,,,~.#',
      '############',
    ],
  },
  {
    // the barrel goes down the shaft into the water below: the only way on
    id: 'dropShaft7',
    from: 'Drop Shaft',
    level: 1,
    needs: 'push',
    rows: [
      '###..#####', //
      '....B.####',
      '####.#####',
      '####.#####',
      '####.#####',
      '####~.....',
      '##########',
    ],
  },
  {
    // in at the top, out in the middle
    id: 'stairs7',
    level: 0,
    rows: [
      '.....#####', //
      '####.#####',
      '####...###',
      '######....',
      '######.###',
      '######.###',
      '##########',
    ],
  },
  {
    // down and round, back up to the way out
    id: 'dip7',
    level: 0,
    rows: [
      '##########', //
      '#...######',
      '..#.######',
      '#.#.....##',
      '#.###.#...',
      '#.....#.##',
      '##########',
    ],
  },
  {
    // in low, out high
    id: 'ledge7',
    level: 0,
    rows: [
      '##########', //
      '####......',
      '####.#####',
      '#....#####',
      '..#.######',
      '#...######',
      '##########',
    ],
  },
  // ---- 9 rows
  {
    // a wall down the piece, one door in it; the spare key behind water, the barrel far
    id: 'cellars9',
    level: 2,
    needs: 'door',
    rows: [
      '###########',
      '#k#...#....',
      '#~#.#.D..##',
      '#.....#..##',
      '#.#B..#.###',
      '#.#.#.#...#',
      '....#.#.#.#',
      '#.k#..#...#',
      '###########',
    ],
  },
  {
    // in at the top: right, down, back left, down, right, down, right
    id: 'snake9',
    level: 0,
    rows: [
      '##########',
      '.......###',
      '######.###',
      '#......###',
      '#.########',
      '#........#',
      '########.#',
      '#.........',
      '##########',
    ],
  },
  {
    id: 'chambers9',
    level: 0,
    rows: [
      '###.########',
      '#...#....#.#',
      '#.#.#.##.#.#',
      '#.#...#..#..',
      '#.#####.##.#',
      '....#...#..#',
      '#.#.#.#.#.##',
      '#.#...#...##',
      '############',
    ],
  },
  {
    // round the outside, into the middle for the key, out through the door
    id: 'longWayRound9',
    from: 'The Long Way Round',
    level: 0,
    needs: 'door',
    rows: [
      '###########',
      '#.........#',
      '#.#######.#',
      '#.#..k..#.#',
      '..#.###.#D.',
      '#.#.....#.#',
      '#.###.###.#',
      '#.........#',
      '###########',
    ],
  },
  {
    // narrow ways between the pools
    id: 'causeway9',
    from: 'Causeway',
    level: 1,
    rows: [
      '#~~~~~~~~#',
      '.....~~~~#',
      '~~~~.~~~~#',
      '~~~~....~#',
      '~~~~~~~.~#',
      '~~~.....~#',
      '~~~.~~~~~#',
      '~~~.......',
      '#~~~~~~~~#',
    ],
  },
  {
    // a door in every stretch, its key in a blind alley before it
    id: 'thirteenDoors9',
    from: 'Thirteen Doors',
    level: 2,
    needs: 'door',
    rows: [
      '##############',
      '##k#######k###',
      '##.#######.###',
      '##.#######.###',
      '...D...D...D..',
      '######.#######',
      '######.#######',
      '######k#######',
      '##############',
    ],
  },
  {
    // two gates one behind the other: a key in the yard, the other under the water
    id: 'tollGate9',
    from: 'Toll Gate',
    level: 2,
    needs: 'door',
    rows: [
      '############',
      '#k..#....###',
      '##..D.##.###',
      '#...#....###',
      '....#.B#.D..',
      '#...#..#.###',
      '#...#~~#.###',
      '#....#k#.###',
      '############',
    ],
  },
  {
    // the key at the end of a blind alley, the door far below
    id: 'keyring9',
    from: 'Keyring',
    level: 2,
    needs: 'door',
    rows: [
      '############',
      '#........k##',
      '#.##########',
      '#.##########',
      '..########D.',
      '#.########.#',
      '#.########.#',
      '#..........#',
      '############',
    ],
  },
  // ---- 11 rows
  {
    // in at the top: back left twice before getting out at the bottom
    id: 'snake11',
    level: 0,
    rows: [
      '############',
      '.........###',
      '########.###',
      '#........###',
      '#.##########',
      '#.........##',
      '#########.##',
      '#.........##',
      '#.##########',
      '#...........',
      '############',
    ],
  },
  {
    id: 'maze11',
    level: 2,
    needs: 'door',
    rows: [
      '###########',
      '#...#.....#',
      '#.#.#.###.#',
      '#.#...#k#.#',
      '#.#####.#.#',
      '....#...#.#',
      '#.#.#.#####',
      '#.#...#...#',
      '#.#####.#.#',
      '#.......#D.',
      '###########',
    ],
  },
  {
    // maze11 the other way: the long way round the top leads out, the bottom is the blind alley
    id: 'maze11b',
    family: 'maze11',
    level: 2,
    needs: 'door',
    rows: [
      '###########',
      '#...#.....#',
      '#.#.#.###.#',
      '#.#...#k#.#',
      '#.#####.#.#',
      '....#...#D.',
      '#.#.#.#####',
      '#.#...#...#',
      '#.#####.#.#',
      '#.......#.#',
      '###########',
    ],
  },
  {
    // two channels two cells wide, their crossings on different rows
    id: 'twinChannels11',
    from: 'Twin Channels',
    level: 2,
    needs: 'push',
    rows: [
      '#############',
      '#...~~.#.~~.#',
      '#.B.~~...~~.#',
      '#...~~.#.~~.#',
      '#.B.~~.B.~~.#',
      '....~~...~~..',
      '#...~~.B.~~.#',
      '#...~~...~~.#',
      '#...~~.#.~~.#',
      '#...~~.#.~~.#',
      '#############',
    ],
  },
  {
    // twinChannels11 crossed on other rows: the left barrels one over the other
    id: 'twinChannels11b',
    family: 'twinChannels11',
    from: 'Twin Channels',
    level: 2,
    needs: 'push',
    rows: [
      '#############',
      '#...~~.#.~~.#',
      '#...~~.B.~~.#',
      '#.B.~~.#.~~.#',
      '#.B.~~..B~~.#',
      '....~~.#.~~..',
      '#...~~...~~.#',
      '#...~~.#.~~.#',
      '#...~~...~~.#',
      '#...~~...~~.#',
      '#############',
    ],
  },
  {
    // pillars, barrels, gravel, water, keys and doors on a grid; a door before the way out
    id: 'bomberman11',
    from: 'Bomberman',
    level: 2,
    needs: 'door',
    rows: [
      '#############',
      '#.,.~.,.B.,.#',
      '#.#,#B#.#,#.#',
      '#.B.,...k.~.#',
      '#.#~#.#D#.#.#',
      '....B.,.B.#D.',
      '#.#,#.#.#,#.#',
      '#.~..k..D.B.#',
      '#.#B#,#.#.#.#',
      '#.,.~...~.,.#',
      '#############',
    ],
  },
  {
    // the grid of bomberman11, its things moved: two ways in, out at the top behind a door
    id: 'bomberman11b',
    family: 'bomberman11',
    from: 'Bomberman',
    level: 2,
    needs: 'door',
    rows: [
      '#############',
      '#..,.B.~.,..#',
      '#.#.#.#,#B#.#',
      '..B.~.,.k.#D.',
      '#.#B#.#.#.#.#',
      '#...,.B...~.#',
      '#.#.#,#D#.#.#',
      '....B...,.B.#',
      '#.#~#.#.#,#.#',
      '#..,.k.~.B..#',
      '#############',
    ],
  },
  {
    // the water cuts the piece in four: two ways round, each bridge's barrel moved first
    id: 'crossroads11',
    from: 'Crossroads',
    level: 2,
    needs: 'push',
    rows: [
      '############',
      '#....~~....#',
      '.....~~....#',
      '#.#B.~~.B#.#',
      '#.,B.~~.,..#',
      '#~~~~~~~~~~#',
      '#.....~....#',
      '#.#B..~..#.#',
      '#..,..~.,...',
      '#.....~....#',
      '############',
    ],
  },
  {
    // crossroads11's barrels moved: shortest by the top right (35 moves), the bottom left longer (43); the barrel by the bottom left's pillar cannot reach the right-hand channel
    id: 'crossroads11b',
    family: 'crossroads11',
    from: 'Crossroads',
    level: 2,
    needs: 'push',
    rows: [
      '############',
      '#...B~~....#',
      '..BB.~~....#',
      '#.#..~~.B#.#',
      '#.,..~~.,..#',
      '#~~~~~~~~~~#',
      '#.....~....#',
      '#.#...~..#.#',
      '#.B,..~.,...',
      '#.....~....#',
      '############',
    ],
  },
  {
    // two doors out, one key in the moat: open the top door first, for two more keys
    id: 'pickADoor11',
    from: 'Pick a Door',
    level: 2,
    needs: 'door',
    rows: [
      '###########',
      '#.k..######',
      '#k...######',
      '#D#########',
      '..........#',
      '#....~~~..#',
      '#..B.~k~..#',
      '#....~~~..#',
      '#########D#',
      '#........D.',
      '###########',
    ],
  },
  {
    // pickADoor11 inside out: the keys' room at the top right, one door at the bottom left to the way out (the moat's key is enough, the room's keys are for later)
    id: 'pickADoor11b',
    family: 'pickADoor11',
    from: 'Pick a Door',
    level: 2,
    needs: 'door',
    rows: [
      '###########',
      '######..k.#',
      '######...k#',
      '#########D#',
      '..........#',
      '#..~~~....#',
      '#..~k~.B..#',
      '#..~~~....#',
      '#D#########',
      '#..........',
      '###########',
    ],
  },
  {
    // back and forth, top to bottom
    id: 'switchback11',
    level: 0,
    rows: [
      '###########',
      '#.....#...#',
      '..###.#.#.#',
      '#...#.#.#.#',
      '###.#...#.#',
      '#...#####.#',
      '#.#####...#',
      '#.....#.###',
      '#####.#....',
      '#.....#.###',
      '###########',
    ],
  },
  // ---- 13 rows
  {
    // round the top, down the middle, back and forth to the way out
    id: 'switchback13',
    level: 0,
    rows: [
      '############',
      '#.......####',
      '#.#####.####',
      '..#...#.####',
      '###.#.#.####',
      '#...#...####',
      '#.##########',
      '#......#....',
      '######.#.###',
      '#......#.###',
      '#.######.###',
      '#........###',
      '############',
    ],
  },
  {
    // walled yards, a key in each, the way out behind a door
    id: 'castle13',
    from: 'Castle',
    level: 2,
    needs: 'door',
    rows: [
      '#############',
      '#.....#..k#.#',
      '#.###.#.###.#',
      '#.#k#.#.#.#.#',
      '#.#.#...#.D..',
      '#.#D#####.#.#',
      '#.........#.#',
      '###.#####.###',
      '#...#k..#...#',
      '..#.#.#.#.#.#',
      '#.#...#...#.#',
      '#.#########.#',
      '#############',
    ],
  },
  {
    // castle13's keys moved: the yard at the top holds the bottom's, out at the bottom right behind a door
    id: 'castle13b',
    family: 'castle13',
    from: 'Castle',
    level: 2,
    needs: 'door',
    rows: [
      '#############',
      '#.....#..k#k#',
      '#.###.#.###.#',
      '#.#k#.#.#.#.#',
      '#.#.#...#...#',
      '#.#D#####.#.#',
      '#.........#.#',
      '###.#####.###',
      '#...#...#.D.#',
      '..#.#.#.#.#..',
      '#.#...#...#.#',
      '#.#########.#',
      '#############',
    ],
  },
  {
    // the key at the heart of the spiral, its inner ring open on the way down, the door out
    id: 'room13',
    level: 0,
    needs: 'door',
    rows: [
      '#############',
      '...........##',
      '##########.##',
      '#........#.##',
      '#.######.#.##',
      '#.#....#.#.##',
      '#.#.##.#.#.D.',
      '#.#.#k.#.#.##',
      '#.#.####.#.##',
      '#.#........##',
      '#.########.##',
      '#..........##',
      '#############',
    ],
  },
  {
    id: 'gaps13',
    level: 0,
    rows: [
      '#########',
      '#...#...#',
      '....#.#.#',
      '#.###.#.#',
      '#...#.#.#',
      '###.#.#.#',
      '#...#...#',
      '#.#######',
      '#...#...#',
      '###.#.#.#',
      '#.....#..',
      '#.###.###',
      '#########',
    ],
  },
  {
    id: 'maze13',
    level: 2,
    rows: [
      '##########',
      '#.#......#',
      '#.#.####.#',
      '#...#....#',
      '#####.####',
      '......#..#',
      '#####.#.##',
      '#.....#..#',
      '#.###.##.#',
      '#...#....#',
      '###.######',
      '#.........',
      '##########',
    ],
  },
  {
    // maze13 the other way: up from the crossing leads out, the whole bottom is a blind alley
    id: 'maze13b',
    family: 'maze13',
    level: 2,
    rows: [
      '##########',
      '#.#.......',
      '#.#.######',
      '#........#',
      '#####.####',
      '......#..#',
      '#####.#.##',
      '#.....#..#',
      '#.###.##.#',
      '#...#....#',
      '###.######',
      '#........#',
      '##########',
    ],
  },
  {
    // maze13 out in the middle, at the end of the hook from the bottom; top and bottom are blind
    id: 'maze13c',
    family: 'maze13',
    level: 2,
    rows: [
      '##########',
      '#.#......#',
      '#.#.####.#',
      '#...#....#',
      '#####.####',
      '......#...',
      '#####.#.##',
      '#.....#..#',
      '#.###.##.#',
      '#...#....#',
      '###.######',
      '#........#',
      '##########',
    ],
  },
  {
    // every barrel on the left: one bridges the first channel, the other is taken over that
    // bridge, up the middle, and into the second channel further up
    id: 'ferry13',
    level: 2,
    needs: 'push',
    rows: [
      '#############',
      '####~####~###',
      '####~....~..#',
      '####~....~...',
      '#...~.#..~..#',
      '#...~...#~###',
      '..B.~...#~###',
      '#...~.#..~###',
      '#.B.~....~###',
      '#...~....~###',
      '####~####~###',
      '####~####~###',
      '#############',
    ],
  },
  {
    // ferry13 across: in low, out high
    id: 'ferry13b',
    family: 'ferry13',
    level: 2,
    needs: 'push',
    rows: [
      '#############',
      '####~####~###',
      '####~....~..#',
      '####~.#..~...',
      '#...~...#~..#',
      '#.B.~....~###',
      '#...~.#..~###',
      '#...~...#~###',
      '..B.~....~###',
      '#...~....~###',
      '####~####~###',
      '####~####~###',
      '#############',
    ],
  },
  {
    // the grid of Bomberman, bigger, with gravel; a door before the way out
    id: 'bomberman13',
    from: 'Bomberman',
    level: 2,
    needs: 'door',
    rows: [
      '#.~.,,.B..k.#',
      '##B#.#.#.#~##',
      '#..B,,~..B..#',
      '#.#.D#.#.#.##',
      '#k...B,,,~..#',
      '##~#.#B#.#D##',
      '.....~.....D.',
      '##.#D#.#.#~##',
      '#..B,,,k.B..#',
      '##B#.#~#.#.##',
      '#~...D,,,B..#',
      '##.#.#.#B#.##',
      '#.k,,,...~..#',
    ],
  },
  {
    // the grid of bomberman13, its things moved: in at rows 4 and 10, out at row 8 behind a door
    id: 'bomberman13b',
    family: 'bomberman13',
    from: 'Bomberman',
    level: 2,
    needs: 'door',
    rows: [
      '#..,~.k.,,..#',
      '##.#B#.#,#.##',
      '#.B..~..B.,.#',
      '##,#.#D#.#.##',
      '..,.B...k.B.#',
      '##~#,#.#B#~##',
      '#k.B,,~...,.#',
      '##D#.#.#.#.##',
      '#...B.,.,B.D.',
      '##.#.#B#~#.##',
      '..,.D..~..k.#',
      '##B#.#.#.#,##',
      '#.,,.k...B..#',
    ],
  },
  {
    // a corridor bent like a roof between two lines of water at 45°: no barrel, a careful walk
    id: 'chevron13',
    level: 1,
    rows: [
      '#################',
      '#######~.~#######',
      '######~...~######',
      '#####~..~..~#####',
      '####~..~#~..~####',
      '###~..~###~..~###',
      '##~..~#####~..~##',
      '#~..~#######~..~#',
      '~..~#########~..~',
      '..~###########~..',
      '.~#############~.',
      '~###############~',
      '#################',
    ],
  },
  {
    // three corridors zigzagging side by side, water between: in by any, no way across (they meet in the last column but one, so that each way in leads to each way out)
    id: 'waves13',
    level: 1,
    rows: [
      '###################',
      '###.#####.#####.###',
      '##...###...###...##',
      '#..~..#..~..#..~..#',
      '..~.~...~.~...~.~..',
      '#~...~.~...~.~....#',
      '~..~..~..~..~..~..~',
      '..~.~...~.~...~.~..',
      '#~...~.~...~.~....#',
      '~..#..~..#..~..#..~',
      '..###...###...###..',
      '######.#####.######',
      '###################',
    ],
  },
  {
    // waves13 with zigzags a row lower: a bend every two columns
    id: 'waves13b',
    family: 'waves13',
    level: 1,
    rows: [
      '###################',
      '###################',
      '##.###.###.###.####',
      '#...#...#...#...#..',
      '..~...~...~...~...~',
      '#~.~.~.~.~.~.~.~...',
      '~...~...~...~...~.#',
      '..~...~...~...~...~',
      '#~.~.~.~.~.~.~.~...',
      '~...~...~...~...~.#',
      '..#...#...#...#...#',
      '####.###.###.###.##',
      '###################',
    ],
  },
];

/** The open rows of a piece's edge column `x` (rows of the piece, from 0). */
export function edgeRows(rows: readonly string[], x: number): number[] {
  const open: number[] = [];
  rows.forEach((row, y) => {
    if (row[x] === '.' || row[x] === ',') open.push(y);
  });
  return open;
}

export const leftDoors = (rows: readonly string[]): number[] => edgeRows(rows, 0);
export const rightDoors = (rows: readonly string[]): number[] =>
  edgeRows(rows, rows[0]!.length - 1);

/** The piece upside down (the same piece, for variety): its doors flip too. */
export function flipped(rows: readonly string[]): string[] {
  return rows.slice().reverse();
}

/** The family of a piece: the piece it is a variant of, or its own id. */
export const familyOf = (def: ChunkDef): string => def.family ?? def.id;

/** How many pieces each family has. */
export const FAMILY_SIZES: ReadonlyMap<string, number> = CHUNKS.reduce(
  (m, def) => m.set(familyOf(def), (m.get(familyOf(def)) ?? 0) + 1),
  new Map<string, number>(),
);
