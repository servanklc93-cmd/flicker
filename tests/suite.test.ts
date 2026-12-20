// Timendus's test suite is what CHIP-8 emulators are measured against. It isn't ours to
// ship, so this test runs where SUITE_DIR points at a copy: the build fetches one.
// Each program draws its verdict on the screen; the expected screens are in tests/suite/.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { Interpreter, Machine, Recompiler, frame, profiles } from '../src/index.js'

const dir = process.env.SUITE_DIR
const expected = (name: string) => new URL(`./suite/${name}.txt`, import.meta.url)

/** [program, machine, what to put at 0x1FF to choose from its menu, frames to run] */
const runs: [string, string, number, number][] = [
  ['3-corax+', 'vip', 0, 400], ['3-corax+', 'schip', 0, 400], ['3-corax+', 'xo', 0, 400],
  ['4-flags', 'vip', 0, 400], ['4-flags', 'schip', 0, 400], ['4-flags', 'xo', 0, 400],
  ['5-quirks', 'vip', 1, 800], ['5-quirks', 'schip', 2, 800], ['5-quirks', 'xo', 3, 800],
  // scrolling: 1 is SUPER-CHIP in low resolution, 3 in high; 4 and 5 are XO-CHIP's
  ['8-scrolling', 'schip', 1, 800], ['8-scrolling', 'schip', 3, 800], ['8-scrolling', 'xo', 4, 800], ['8-scrolling', 'xo', 5, 800],
  // and one that must not pass: the 1977 machine judged as if it were XO-CHIP
  ['5-quirks', 'vip', 3, 800],
]

for (const [program, profile, choice, frames] of runs) {
  const name = `${program}.${profile}.${choice}`
  test.skipIf(!dir)(`the community test suite: ${program} on ${profile}`, () => {
    const screens = [false, true].map((jit) => {
      const m = new Machine(profiles[profile])
      m.load(new Uint8Array(readFileSync(join(dir!, `${program}.ch8`))))
      m.mem[0x1ff] = choice
      const core = jit ? new Recompiler(m) : new Interpreter(m)
      for (let f = 0; f < frames; f++) frame(m, core, 0)
      expect(m.halted, name).toBeNull()
      return m.text()
    })
    expect(screens[1], `${name}: the recompiler draws what the interpreter draws`).toBe(screens[0])
    if (!existsSync(expected(name))) {
      process.stderr.write(`\n--- ${name}: no expected screen yet, this is what it drew ---\n${screens[0]}\n---\n`)
      expect.fail(`tests/suite/${name}.txt is missing`)
    }
    expect(screens[0] + '\n', name).toBe(readFileSync(expected(name), 'utf8'))
  })
}
