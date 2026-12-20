import { expect, test } from 'vitest'
import { Interpreter, Machine, Recompiler, frame, profiles } from '../src/index.js'
import { randomProgram, seeded } from './helpers.js'

const CASES = Number(process.env.FUZZ_CASES ?? 3000)
const SEED = Number(process.env.FUZZ_SEED ?? 1)

// The recompiler has one job: to be the interpreter, faster. So both run the same random
// programs with the same keys, and after every frame everything a program can see must match.
for (const name of Object.keys(profiles)) {
  test(`the recompiler and the interpreter agree on random programs (${name})`, () => {
    const random = seeded(SEED * 7919 + name.length)
    let compiled = 0, discarded = 0, instructions = 0
    for (let n = 0; n < CASES; n++) {
      const size = [16, 64, 256, 1024][n % 4]
      const rom = randomProgram(random, size, profiles[name].level)
      const a = new Machine(profiles[name]), b = new Machine(profiles[name])
      a.load(rom, n + 1); b.load(rom, n + 1)
      a.speed = b.speed = [1, 30, 60, 200, 1000][n % 5]
      const slow = new Interpreter(a), fast = new Recompiler(b)
      for (let f = 0; f < 40; f++) {
        const keys = random() < 0.3 ? Math.floor(random() * 65536) : 0
        frame(a, slow, keys); frame(b, fast, keys)
        if (a.fingerprint() !== b.fingerprint()) {
          expect({ case: n, frame: f, pc: b.pc, cycles: b.cycles, halted: b.halted, v: [...b.v] })
            .toEqual({ case: n, frame: f, pc: a.pc, cycles: a.cycles, halted: a.halted, v: [...a.v] })
          expect.fail(`case ${n} differs at frame ${f} in something other than the registers`)
        }
        if (a.halted !== null) break
      }
      compiled += fast.compiled; discarded += fast.discarded; instructions += a.cycles
    }
    process.stderr.write(`${name}: ${instructions} instructions, ${compiled} functions made, ${discarded} thrown away\n`)
    // the test means nothing unless blocks are compiled, and thrown away when code changes
    expect(compiled).toBeGreaterThan(CASES)
    expect(discarded).toBeGreaterThan(CASES / 200)
    expect(instructions).toBeGreaterThan(CASES * 100)
  }, 900_000)
}
