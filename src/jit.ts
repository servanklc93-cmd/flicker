// The recompiler: turns CHIP-8 code into JavaScript functions.
//
// Starting from the program counter it follows every jump, call and skip it can see and
// collects the straight runs of instructions between them: blocks. All the blocks found
// become one function, a loop around a switch, so a jump from block to block never leaves
// it. A skip becomes an `if` around the instruction after it. Whatever is rare or awkward
// is left out: the block ends in front of it and the interpreter runs that one instruction.
//
// Only numbers taken from the program go into the generated source, never its bytes as text.

import { Core, step } from './interp.js'
import { BIG_FONT, FONT, Machine, Wait, clear, decimal, draw, fetch, loadPattern, random, resolution, scroll, store } from './machine.js'

const helpers = { clear, decimal, draw, fetch, loadPattern, random, resolution, scroll, store }
type Compiled = (m: Machine, v: Uint8Array, mem: Uint8Array, stack: Uint16Array, h: typeof helpers, where: Int32Array, budget: number) => number

/** How one instruction is written out. */
interface Piece {
  /** runs before the instruction counts; may leave the function */
  before?: string
  body?: string
  /** the body may leave the function, after the instruction has counted */
  leaves?: boolean
  /** an instruction that ends the block: the address it goes to, or JavaScript that works it out */
  jump?: number | string
  /** more places worth compiling: where a call comes back to */
  also?: number
  /** for a skip: true when the next instruction is to be skipped */
  skip?: string
}

/** Where a block goes when it is done: one address, one of two, or one worked out as it runs. */
type Exit = { to: number } | { test: string; yes: number; no: number } | { computed: string }

interface Block {
  start: number
  /** one past the last byte the block was made from */
  end: number
  /** the most instructions one pass through it can run */
  length: number
  lines: string[]
  exit: Exit
}

interface Region {
  ranges: [start: number, end: number][]
  run: Compiled
}

const LONGEST = 64
// A function too large is one the JavaScript engine won't optimise: better several smaller ones.
const BLOCKS = 256
const INSTRUCTIONS = 1500
const REGIONS = 4096
/** With fewer instructions left in the frame than this, a new function isn't worth making. */
const WORTH = 24
/** A byte written this often while it was compiled code is code that keeps changing: interpret it. */
const PATIENCE = 8
const INTERPRET = -1

export class Recompiler implements Core {
  /** for the first byte of each block: its region and its number there, as region * 4096 + number + 1 */
  private where = new Int32Array(65536)
  private regions: (Region | null)[] = []
  private rewrites = new Uint8Array(65536)
  private restless = new Uint8Array(65536)
  /** regions compiled, and thrown away because the program wrote over them */
  compiled = 0
  discarded = 0

  constructor(readonly m: Machine) {
    this.forget()
  }

  run(budget: number): number {
    const m = this.m, where = this.where
    let done = 0
    while (done < budget && m.halted === null && m.wait === Wait.no) {
      if (m.dirty) this.clean()
      // not at the tail of a frame, where the interpreter has stepped into the middle of a block
      if (where[m.pc] === 0 && budget - done >= WORTH) this.compile(m.pc)
      const at = where[m.pc]
      let ran = 0
      if (at > 0) {
        ran = this.regions[(at - 1) >> 12]!.run(m, m.v, m.mem, m.stack, helpers, where, budget - done)
        m.cycles += ran
      }
      if (ran === 0) {
        if (step(m) === 0) break // it also finds out why a block wouldn't start
        ran = 1
      }
      done += ran
    }
    if (m.dirty) this.clean()
    return done
  }

  /** Throws everything away. */
  forget(): void {
    this.where.fill(0)
    this.regions = []
    this.rewrites.fill(0)
    this.restless.fill(0)
    this.m.covered.fill(0)
    this.m.dirty = false
    this.m.dirtyAt.length = 0
  }

  /** Throws away what was made from bytes that have changed since. */
  private clean(): void {
    const m = this.m
    if (m.dirtyAt.length === 0) return this.forget() // the machine was reset or restored
    for (const at of m.dirtyAt) {
      if (m.covered[at] === 0) continue
      if (++this.rewrites[at] >= PATIENCE) this.restless[at] = 1
      for (let no = 0; no < this.regions.length; no++) {
        const region = this.regions[no]
        if (region === null || !region.ranges.some(([start, end]) => at >= start && at < end)) continue
        for (const [start, end] of region.ranges) {
          this.where[start] = 0
          for (let k = start; k < end; k++) m.covered[k]--
        }
        this.regions[no] = null
        this.discarded++
      }
    }
    m.dirty = false
    m.dirtyAt.length = 0
  }

  private compile(entry: number): void {
    if (this.regions.length >= REGIONS) this.forget() // a program that never stops rewriting itself
    const m = this.m, where = this.where, no = this.regions.length
    const blocks: Block[] = [], number = new Map<number, number>(), work = [entry]
    let total = 0
    while (work.length > 0 && blocks.length < BLOCKS && total < INSTRUCTIONS) {
      const start = work.pop()!
      if (number.has(start) || where[start] !== 0) continue
      const block = this.block(start)
      if (block.length === 0) { where[start] = INTERPRET; continue }
      number.set(start, blocks.length)
      blocks.push(block)
      total += block.length
      const e = block.exit
      if ('to' in e) work.push(e.to)
      else if ('test' in e) work.push(e.yes, e.no)
      for (const line of block.lines) {
        const also = /^\/\/ also (\d+)$/.exec(line)
        if (also) work.push(Number(also[1]))
      }
    }
    if (blocks.length === 0) return

    const go = (to: number) => (number.has(to) ? `b = ${number.get(to)}; continue;` : `m.pc = ${to}; return c;`)
    const source = ['let c = 0, t = 0, b = (where[m.pc] - 1) & 4095;', 'for (;;) switch (b) {']
    blocks.forEach((block, k) => {
      source.push(`case ${k}:`, `if (c + ${block.length} > budget) { m.pc = ${block.start}; return c; }`, ...block.lines)
      const e = block.exit
      if ('to' in e) source.push(go(e.to))
      else if ('test' in e) source.push(`if (${e.test}) { ${go(e.yes)} } else { ${go(e.no)} }`)
      else source.push(`t = ${e.computed}; b = where[t] - 1; if (b >> 12 !== ${no}) { m.pc = t; return c; } b &= 4095; continue;`)
    })
    source.push('}')

    const region: Region = { ranges: blocks.map((b) => [b.start, b.end]), run: new Function('m', 'v', 'mem', 'stack', 'h', 'where', 'budget', source.join('\n')) as Compiled }
    blocks.forEach((block, k) => {
      where[block.start] = no * 4096 + k + 1
      for (let at = block.start; at < block.end; at++) m.covered[at]++
    })
    this.regions.push(region)
    this.compiled++
  }

  /** The straight run of instructions that starts at `start`. */
  private block(start: number): Block {
    const m = this.m, mem = m.mem, mask = m.mask, restless = this.restless
    const lines: string[] = []
    let pending = 0, pc = start, length = 0
    const count = () => { if (pending > 0) { lines.push(`c += ${pending};`); pending = 0 } }
    const fits = (at: number) => at + 3 <= mask
    const read = (at: number) => (mem[at] << 8) | mem[at + 1]
    const size = (at: number) => (m.level >= 2 && read(at) === 0xf000 ? 4 : 2)
    const piece = (at: number) => {
      if (!fits(at) || restless[at] | restless[at + 1] | restless[at + 2] | restless[at + 3]) return null
      return this.piece(read(at), at)
    }
    let exit: Exit

    for (;;) {
      const p = length < LONGEST ? piece(pc) : null
      const next = pc + (p === null ? 0 : size(pc))
      if (p === null) { exit = { to: pc }; break }

      if (p.skip !== undefined) {
        const inner = piece(next)
        // what follows a skip decides how far it skips: if that can't be relied on, neither can this
        if (inner === null && (!fits(next) || restless[next] | restless[next + 1] | restless[next + 2] | restless[next + 3])) { exit = { to: pc }; break }
        const past = (next + size(next)) & mask
        pending++; length++
        pc = past
        if (inner === null || inner.jump !== undefined || inner.skip !== undefined) {
          exit = { test: p.skip, yes: past, no: next }
          pc = next + size(next)
          break
        }
        count()
        lines.push(`if (!(${p.skip})) {`, inner.before ?? '', 'c++;', inner.body ?? '', '}')
        length++
        continue
      }

      if (p.before !== undefined) { count(); lines.push(p.before) }
      pending++; length++
      if (p.leaves) count()
      if (p.body !== undefined) lines.push(p.body)
      pc = next
      if (p.jump !== undefined) {
        if (p.also !== undefined) lines.push(`// also ${p.also}`)
        exit = typeof p.jump === 'number' ? { to: p.jump } : { computed: p.jump }
        break
      }
    }
    count()
    return { start, end: pc, length, lines, exit }
  }

  /** The JavaScript for one instruction, or null to leave it to the interpreter. */
  private piece(op: number, pc: number): Piece | null {
    const m = this.m, q = m.q, mask = m.mask
    const x = (op >> 8) & 15, y = (op >> 4) & 15, n = op & 15, nn = op & 255, nnn = op & 4095
    const next = (pc + 2) & mask
    const flag = q.logicResetsVF ? ' v[15] = 0;' : ''
    // a write may have changed this very code: go and look
    const wrote = `if (m.dirty) { m.pc = ${next}; return c; }`
    const moveI = q.memLeaveI ? '' : ` m.i = (m.i + ${x + 1}) & 65535;`

    switch (op >> 12) {
      case 0x0:
        if (op === 0x00e0) return { body: 'h.clear(m);' }
        if (op === 0x00ee) return { before: `if (m.sp === 0) { m.pc = ${pc}; return c; }`, jump: 'stack[--m.sp]' }
        if (m.level >= 1 && (op & 0xfff0) === 0x00c0) return { body: `h.scroll(m, 0, ${n});` }
        if (m.level >= 2 && (op & 0xfff0) === 0x00d0) return { body: `h.scroll(m, 0, ${-n});` }
        if (m.level >= 1 && op === 0x00fb) return { body: 'h.scroll(m, 4, 0);' }
        if (m.level >= 1 && op === 0x00fc) return { body: 'h.scroll(m, -4, 0);' }
        if (m.level >= 1 && op === 0x00fe) return { body: 'h.resolution(m, false);' }
        if (m.level >= 1 && op === 0x00ff) return { body: 'h.resolution(m, true);' }
        return null
      case 0x1: return { jump: nnn }
      case 0x2: return { before: `if (m.sp > 15) { m.pc = ${pc}; return c; }`, body: `stack[m.sp++] = ${next};`, jump: nnn, also: next }
      case 0x3: return { skip: `v[${x}] === ${nn}` }
      case 0x4: return { skip: `v[${x}] !== ${nn}` }
      case 0x5:
        if (n === 0) return { skip: `v[${x}] === v[${y}]` }
        if (n === 2 && m.level >= 2) return { body: `h.store(m, ${x}, ${y}); ${wrote}`, leaves: true }
        if (n === 3 && m.level >= 2) return { body: `h.fetch(m, ${x}, ${y});` }
        return null
      case 0x6: return { body: `v[${x}] = ${nn};` }
      case 0x7: return { body: `v[${x}] += ${nn};` }
      case 0x8: {
        const from = q.shiftVX ? x : y
        switch (n) {
          case 0x0: return { body: `v[${x}] = v[${y}];` }
          case 0x1: return { body: `v[${x}] |= v[${y}];${flag}` }
          case 0x2: return { body: `v[${x}] &= v[${y}];${flag}` }
          case 0x3: return { body: `v[${x}] ^= v[${y}];${flag}` }
          case 0x4: return { body: `t = v[${x}] + v[${y}]; v[${x}] = t; v[15] = t > 255 ? 1 : 0;` }
          case 0x5: return { body: `t = v[${x}] - v[${y}]; v[${x}] = t; v[15] = t >= 0 ? 1 : 0;` }
          case 0x6: return { body: `t = v[${from}]; v[${x}] = t >> 1; v[15] = t & 1;` }
          case 0x7: return { body: `t = v[${y}] - v[${x}]; v[${x}] = t; v[15] = t >= 0 ? 1 : 0;` }
          case 0xe: return { body: `t = v[${from}]; v[${x}] = t << 1; v[15] = t >> 7;` }
        }
        return null
      }
      case 0x9: return n === 0 ? { skip: `v[${x}] !== v[${y}]` } : null
      case 0xa: return { body: `m.i = ${nnn};` }
      case 0xb: return { jump: `(${nnn} + v[${q.jumpVX ? x : 0}]) & ${mask}` }
      case 0xc: return { body: `v[${x}] = h.random(m) & ${nn};` }
      case 0xd: {
        const body = `v[15] = h.draw(m, v[${x}], v[${y}], ${n});`
        if (!q.vblank) return { body }
        return { before: `if (!m.drawReady) { m.wait = ${Wait.frame}; m.pc = ${pc}; return c; } m.drawReady = false;`, body }
      }
      case 0xe:
        if (nn === 0x9e) return { skip: `(m.keys & (1 << (v[${x}] & 15))) !== 0` }
        if (nn === 0xa1) return { skip: `(m.keys & (1 << (v[${x}] & 15))) === 0` }
        return null
      default:
        if (op === 0xf000 && m.level >= 2) return { body: `m.i = (mem[${next}] << 8) | mem[${(next + 1) & mask}];` }
        if (nn === 0x01 && m.level >= 2 && x < 4) return { body: `m.plane = ${x};` }
        if (op === 0xf002 && m.level >= 2) return { body: 'h.loadPattern(m);' }
        switch (nn) {
          case 0x07: return { body: `v[${x}] = m.dt;` }
          case 0x15: return { body: `m.dt = v[${x}];` }
          case 0x18: return { body: `m.st = v[${x}];` }
          case 0x1e: return { body: `m.i = (m.i + v[${x}]) & 65535;` }
          case 0x29: return { body: `m.i = ${FONT} + 5 * (v[${x}] & 15);` }
          case 0x33: return { body: `h.decimal(m, v[${x}]); ${wrote}`, leaves: true }
          case 0x55: return { body: `h.store(m, 0, ${x});${moveI} ${wrote}`, leaves: true }
          case 0x65: {
            // registers straight from memory, with no call
            let body = 't = m.i;'
            for (let k = 0; k <= x; k++) body += ` v[${k}] = mem[(t + ${k}) & ${mask}];`
            return { body: body + moveI }
          }
          case 0x30: return m.level >= 1 ? { body: `m.i = ${BIG_FONT} + 10 * (v[${x}] & 15);` } : null
          case 0x3a: return m.level >= 2 ? { body: `m.pitch = v[${x}];` } : null
        }
        return null
    }
  }
}
