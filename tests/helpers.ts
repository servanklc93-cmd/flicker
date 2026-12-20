import { Interpreter, Machine, Recompiler, assemble, frame, profiles } from '../src/index.js'

/** A small random number generator, so that a failing case can be run again. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5
    return (s >>> 0) / 4294967296
  }
}

/** Assembles and runs a program for some frames; `keys` gives the keys held in each frame. */
export function run(source: string, options: { profile?: string; frames?: number; keys?: (frame: number) => number; jit?: boolean } = {}): Machine {
  const m = new Machine(profiles[options.profile ?? 'xo'])
  m.load(assemble(source).bytes)
  const core = options.jit ? new Recompiler(m) : new Interpreter(m)
  for (let f = 0; f < (options.frames ?? 10); f++) frame(m, core, options.keys?.(f) ?? 0)
  return m
}

/**
 * A random program: mostly real instructions, jumps that stay close, and I pointed
 * at the code itself now and then, so that programs rewrite themselves.
 */
export function randomProgram(random: () => number, size: number, level: number): Uint8Array {
  const rom = new Uint8Array(size)
  const pick = (n: number) => Math.floor(random() * n)
  const near = () => 0x200 + (pick(size) & (random() < 0.9 ? ~1 : ~0))
  for (let at = 0; at + 1 < size; at += 2) {
    const x = pick(16), y = pick(16), nn = pick(256), roll = random()
    let op: number
    const timers = [0x07, 0x0a, 0x15, 0x18, 0x1e, 0x29, 0x33, 0x55, 0x65]
    const more = level === 0 ? [] : level === 1 ? [0x30, 0x75, 0x85] : [0x30, 0x75, 0x85, 0x3a, 0x01, 0x02]
    if (roll < 0.05) op = 0x1000 | near()
    else if (roll < 0.1) op = 0x2000 | near()
    else if (roll < 0.12) op = 0x00ee
    else if (roll < 0.2) op = [0x3000, 0x4000][pick(2)] | (x << 8) | (random() < 0.5 ? pick(4) : nn)
    else if (roll < 0.25) op = [0x5000, 0x9000][pick(2)] | (x << 8) | (y << 4)
    else if (roll < 0.4) op = [0x6000, 0x7000, 0xc000][pick(3)] | (x << 8) | nn
    else if (roll < 0.55) op = 0x8000 | (x << 8) | (y << 4) | [0, 1, 2, 3, 4, 5, 6, 7, 14][pick(9)]
    else if (roll < 0.62) op = 0xa000 | (random() < 0.6 ? near() : pick(4096))
    else if (roll < 0.65) op = 0xb000 | (0x200 + pick(Math.max(1, size - 64)))
    else if (roll < 0.73) op = 0xd000 | (x << 8) | (y << 4) | pick(16)
    else if (roll < 0.77) op = [0xe09e, 0xe0a1][pick(2)] | (x << 8)
    else if (roll < 0.86) op = 0xf000 | (x << 8) | timers[pick(timers.length)]
    else if (roll < 0.9 && more.length > 0) op = 0xf000 | ((more.length > 3 ? pick(4) : x) << 8) | more[pick(more.length)]
    else if (roll < 0.93) op = 0xf000 | (x << 8) | [0x33, 0x55][pick(2)] // writes
    else if (roll < 0.96 && level >= 1) op = [0x00e0, 0x00fb, 0x00fc, 0x00fe, 0x00ff, 0x00c0 | pick(16)][pick(6)]
    else if (roll < 0.98 && level >= 2) op = random() < 0.3 ? 0x00d0 | pick(16) : [0x5002, 0x5003][pick(2)] | (x << 8) | (y << 4)
    else if (roll < 0.99 && level >= 2) op = 0xf000
    else if (roll < 0.997) op = 0x00e0
    else op = pick(65536)
    rom[at] = op >> 8
    rom[at + 1] = op & 255
  }
  return rom
}
