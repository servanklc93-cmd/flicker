// The machine: memory, registers, screen, and the helpers both cores share.

/** Where interpreters of the time disagreed with each other. */
export interface Quirks {
  /** 8XY6 and 8XYE shift VX in place instead of shifting VY into VX */
  shiftVX: boolean
  /** FX55 and FX65 leave I where it was instead of moving it past the last register */
  memLeaveI: boolean
  /** sprites are cut off at the edge of the screen instead of wrapping around */
  clip: boolean
  /** BXNN jumps to XNN + VX instead of NNN + V0 */
  jumpVX: boolean
  /** drawing waits for the next frame, as the COSMAC VIP's interrupt routine made it */
  vblank: boolean
  /** 8XY1, 8XY2 and 8XY3 clear VF */
  logicResetsVF: boolean
}

export interface Profile {
  name: string
  title: string
  /** 0: CHIP-8, 1: with SUPER-CHIP's instructions, 2: with XO-CHIP's too */
  level: 0 | 1 | 2
  /** bytes of memory; a power of two */
  memory: number
  /** instructions per frame, unless told otherwise */
  speed: number
  quirks: Quirks
}

export const profiles: Record<string, Profile> = {
  vip: {
    name: 'vip', title: 'CHIP-8 (COSMAC VIP, 1977)', level: 0, memory: 4096, speed: 15,
    quirks: { shiftVX: false, memLeaveI: false, clip: true, jumpVX: false, vblank: true, logicResetsVF: true },
  },
  schip: {
    name: 'schip', title: 'SUPER-CHIP (HP 48, 1991)', level: 1, memory: 4096, speed: 30,
    quirks: { shiftVX: true, memLeaveI: true, clip: true, jumpVX: true, vblank: false, logicResetsVF: false },
  },
  xo: {
    name: 'xo', title: 'XO-CHIP (Octo, 2014)', level: 2, memory: 65536, speed: 1000,
    quirks: { shiftVX: false, memLeaveI: false, clip: false, jumpVX: false, vblank: false, logicResetsVF: false },
  },
}

export const WIDTH = 128
export const HEIGHT = 64
export const START = 0x200
export const FONT = 0x50
export const BIG_FONT = 0xa0
export const MAX_ROM = 65536 - START

// Each digit is 4 pixels wide and 5 tall: the high half of five bytes.
const digits = [
  0xf0, 0x90, 0x90, 0x90, 0xf0, 0x20, 0x60, 0x20, 0x20, 0x70, 0xf0, 0x10, 0xf0, 0x80, 0xf0, 0xf0, 0x10, 0xf0, 0x10, 0xf0,
  0x90, 0x90, 0xf0, 0x10, 0x10, 0xf0, 0x80, 0xf0, 0x10, 0xf0, 0xf0, 0x80, 0xf0, 0x90, 0xf0, 0xf0, 0x10, 0x20, 0x40, 0x40,
  0xf0, 0x90, 0xf0, 0x90, 0xf0, 0xf0, 0x90, 0xf0, 0x10, 0xf0, 0xf0, 0x90, 0xf0, 0x90, 0x90, 0xe0, 0x90, 0xe0, 0x90, 0xe0,
  0xf0, 0x80, 0x80, 0x80, 0xf0, 0xe0, 0x90, 0x90, 0x90, 0xe0, 0xf0, 0x80, 0xf0, 0x80, 0xf0, 0xf0, 0x80, 0xf0, 0x80, 0x80,
]

/** The big digits are the small ones with every pixel doubled: 8 wide, 10 tall. */
function double(row: number): number {
  let wide = 0
  for (let bit = 0; bit < 4; bit++) if (row & (0x80 >> bit)) wide |= 0xc0 >> (2 * bit)
  return wide
}

export const enum Wait { no, frame, key }

export interface Snapshot {
  mem: Uint8Array
  screen: Uint8Array
  small: Uint8Array
  stack: Uint16Array
  scalars: (number | boolean | string | null)[]
}

export class Machine {
  readonly mem = new Uint8Array(65536)
  readonly v = new Uint8Array(16)
  readonly stack = new Uint16Array(16)
  /** one byte per pixel, a bit per plane; rows are `width` apart */
  readonly screen = new Uint8Array(WIDTH * HEIGHT)
  /** the HP 48's flag registers, kept between programs there */
  readonly flags = new Uint8Array(16)
  /** XO-CHIP's sound: 128 bits of square wave */
  readonly pattern = new Uint8Array(16)
  /** how many compiled blocks each byte of memory is part of; zero without a recompiler */
  readonly covered = new Uint16Array(65536)

  pc = START
  i = 0
  sp = 0
  dt = 0
  st = 0
  hires = false
  plane = 1
  pitch = 64
  /** keys that are down, one bit each; set once per frame */
  keys = 0
  /** the key FX0A saw go down and is waiting to see come up */
  held = -1
  rng = 1
  frame = 0
  /** instructions run so far */
  cycles = 0
  /** why the program stopped, if it did */
  halted: string | null = null

  // Only meaningful within a frame.
  wait: Wait = Wait.no
  drawReady = true
  /** a write changed code that had been compiled */
  dirty = false
  readonly dirtyAt: number[] = []
  /** the screen changed since someone last cleared this */
  drawn = true

  readonly level: number
  readonly mask: number
  readonly q: Quirks
  speed: number

  constructor(readonly profile: Profile = profiles.xo) {
    this.level = profile.level
    this.mask = profile.memory - 1
    this.q = profile.quirks
    this.speed = profile.speed
    this.reset()
  }

  get width(): number { return this.hires ? 128 : 64 }
  get height(): number { return this.hires ? 64 : 32 }

  /** Clears everything but the HP 48's flags and puts the digits in memory. */
  reset(seed = 0x2545f491): void {
    this.mem.fill(0); this.v.fill(0); this.stack.fill(0); this.screen.fill(0); this.pattern.fill(0)
    this.pc = START; this.i = 0; this.sp = 0; this.dt = 0; this.st = 0
    this.hires = false; this.plane = 1; this.pitch = 64; this.keys = 0; this.held = -1
    this.rng = seed >>> 0 || 1; this.frame = 0; this.cycles = 0; this.halted = null
    this.wait = Wait.no; this.drawReady = true; this.drawn = true
    this.dirty = true; this.dirtyAt.length = 0 // tells a recompiler to forget everything
    this.mem.set(digits, FONT)
    for (let k = 0; k < digits.length; k++) {
      this.mem[BIG_FONT + 2 * k] = this.mem[BIG_FONT + 2 * k + 1] = double(digits[k])
    }
  }

  /** Resets and loads a program at 0x200. */
  load(rom: Uint8Array, seed?: number): void {
    const room = this.profile.memory - START
    if (rom.length > room) throw new RangeError(`the program is ${rom.length} bytes and this machine has room for ${room}`)
    this.reset(seed)
    this.mem.set(rom, START)
  }

  snapshot(): Snapshot {
    const small = new Uint8Array(48)
    small.set(this.v); small.set(this.flags, 16); small.set(this.pattern, 32)
    return {
      mem: this.mem.slice(0, this.mask + 1), screen: this.screen.slice(), small, stack: this.stack.slice(),
      scalars: [this.pc, this.i, this.sp, this.dt, this.st, this.hires, this.plane, this.pitch, this.held, this.rng, this.frame, this.cycles, this.halted],
    }
  }

  restore(s: Snapshot): void {
    this.mem.set(s.mem); this.screen.set(s.screen); this.stack.set(s.stack)
    this.v.set(s.small.subarray(0, 16)); this.flags.set(s.small.subarray(16, 32)); this.pattern.set(s.small.subarray(32))
    const [pc, i, sp, dt, st, hires, plane, pitch, held, rng, frame, cycles, halted] = s.scalars
    this.pc = pc as number; this.i = i as number; this.sp = sp as number; this.dt = dt as number; this.st = st as number
    this.hires = hires as boolean; this.plane = plane as number; this.pitch = pitch as number; this.held = held as number
    this.rng = rng as number; this.frame = frame as number; this.cycles = cycles as number; this.halted = halted as string | null
    this.wait = Wait.no; this.drawReady = true; this.drawn = true
    this.dirty = true; this.dirtyAt.length = 0
  }

  /** A number that changes when anything a program could notice changes. */
  fingerprint(): number {
    let h = 0x811c9dc5
    const mix = (n: number) => { h = Math.imul(h ^ (n & 0xffff), 0x01000193) }
    for (const part of [this.mem.subarray(0, this.mask + 1), this.screen, this.v, this.stack, this.flags, this.pattern]) {
      for (let k = 0; k < part.length; k++) h = Math.imul(h ^ part[k], 0x01000193)
    }
    for (const n of [this.pc, this.i, this.sp, this.dt, this.st, +this.hires, this.plane, this.pitch, this.held, this.rng, this.rng >>> 16, this.cycles, this.cycles >>> 16]) mix(n)
    for (const c of this.halted ?? '') mix(c.charCodeAt(0))
    return h >>> 0
  }

  /** The screen as text, two characters per colour: for tests and terminals. */
  text(marks = ' #+@'): string {
    const rows: string[] = []
    for (let y = 0; y < this.height; y++) {
      let row = ''
      for (let x = 0; x < this.width; x++) row += marks[this.screen[y * this.width + x]]
      rows.push(row.trimEnd())
    }
    return rows.join('\n')
  }
}

export function fail(m: Machine, what: string): 0 {
  m.halted = `${what}, at ${hex(m.pc, 4)}`
  return 0
}

export function hex(n: number, width = 2): string {
  return n.toString(16).toUpperCase().padStart(width, '0')
}

export function random(m: Machine): number {
  let x = m.rng
  x ^= x << 13; x ^= x >>> 17; x ^= x << 5
  m.rng = x >>> 0
  return (x >>> 8) & 0xff
}

/** A write that notices when it lands on compiled code. */
export function poke(m: Machine, at: number, value: number): void {
  m.mem[at] = value
  if (m.covered[at] !== 0) { m.dirty = true; m.dirtyAt.push(at) }
}

export function clear(m: Machine): void {
  const keep = ~m.plane & 3, s = m.screen
  for (let k = 0; k < s.length; k++) s[k] &= keep
  m.drawn = true
}

export function resolution(m: Machine, hires: boolean): void {
  m.hires = hires
  m.screen.fill(0)
  m.drawn = true
}

/** Moves the selected planes by (dx, dy); what leaves the screen is gone. */
export function scroll(m: Machine, dx: number, dy: number): void {
  const w = m.width, h = m.height, s = m.screen, plane = m.plane, keep = ~plane & 3
  const ys = dy > 0 ? -1 : 1, xs = dx > 0 ? -1 : 1
  for (let y = dy > 0 ? h - 1 : 0; y >= 0 && y < h; y += ys) {
    for (let x = dx > 0 ? w - 1 : 0; x >= 0 && x < w; x += xs) {
      const fx = x - dx, fy = y - dy
      const from = fx >= 0 && fx < w && fy >= 0 && fy < h ? s[fy * w + fx] & plane : 0
      s[y * w + x] = (s[y * w + x] & keep) | from
    }
  }
  m.drawn = true
}

/** DXYN. Returns 1 if a lit pixel was turned off. */
export function draw(m: Machine, x0: number, y0: number, n: number): number {
  const w = m.width, h = m.height, s = m.screen, mem = m.mem, mask = m.mask, clip = m.q.clip
  const big = n === 0 && m.level >= 1
  const rows = big ? 16 : n, columns = big ? 16 : 8
  let at = m.i, hit = 0
  x0 %= w; y0 %= h
  for (let plane = 1; plane <= 2; plane <<= 1) {
    if ((m.plane & plane) === 0) continue
    for (let r = 0; r < rows; r++) {
      let bits = mem[at++ & mask]
      if (big) bits = (bits << 8) | mem[at++ & mask]
      let y = y0 + r
      if (y >= h) { if (clip) continue; y -= h }
      for (let c = 0; c < columns; c++) {
        if ((bits & (1 << (columns - 1 - c))) === 0) continue
        let x = x0 + c
        if (x >= w) { if (clip) break; x -= w }
        const p = y * w + x
        if (s[p] & plane) hit = 1
        s[p] ^= plane
      }
    }
  }
  m.drawn = true
  return hit
}

/** FX33: VX as three decimal digits. */
export function decimal(m: Machine, value: number): void {
  const i = m.i, mask = m.mask
  poke(m, i & mask, (value / 100) | 0)
  poke(m, (i + 1) & mask, ((value / 10) | 0) % 10)
  poke(m, (i + 2) & mask, value % 10)
}

/** FX55 and 5XY2: registers from..to into memory at I. They may run backwards. */
export function store(m: Machine, from: number, to: number): void {
  const step = from <= to ? 1 : -1, count = Math.abs(to - from) + 1
  for (let k = 0; k < count; k++) poke(m, (m.i + k) & m.mask, m.v[from + k * step])
}

export function fetch(m: Machine, from: number, to: number): void {
  const step = from <= to ? 1 : -1, count = Math.abs(to - from) + 1
  for (let k = 0; k < count; k++) m.v[from + k * step] = m.mem[(m.i + k) & m.mask]
}

export function loadPattern(m: Machine): void {
  for (let k = 0; k < 16; k++) m.pattern[k] = m.mem[(m.i + k) & m.mask]
}

/** FX0A: waits for a key to go down and come up again. True when it has. */
export function key(m: Machine, x: number): boolean {
  if (m.held < 0) {
    for (let k = 0; k < 16; k++) if (m.keys & (1 << k)) { m.held = k; break }
  } else if ((m.keys & (1 << m.held)) === 0) {
    m.v[x] = m.held
    m.held = -1
    return true
  }
  m.wait = Wait.key
  return false
}
