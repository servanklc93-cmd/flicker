// The recompiler: turns runs of CHIP-8 instructions into JavaScript functions.
//
// A block starts where the program counter is and goes on until the code jumps away. A skip
// becomes an `if` around the instruction after it. Whatever is rare or awkward is left out:
// the block ends in front of it and the interpreter runs that one instruction.
//
// Only numbers taken from the program go into the generated source, never its bytes as text.

import { Core, step } from './interp.js'
import { BIG_FONT, FONT, Machine, Wait, clear, decimal, draw, fetch, loadPattern, random, resolution, scroll, store } from './machine.js'

const helpers = { clear, decimal, draw, fetch, loadPattern, random, resolution, scroll, store }
type Compiled = (m: Machine, v: Uint8Array, mem: Uint8Array, stack: Uint16Array, h: typeof helpers) => number

interface Block {
  start: number
  /** one past the last byte the block was made from */
  end: number
  /** the most instructions one call can run; 0 for a block that can't be compiled */
  length: number
  run: Compiled | null
}

/** How one instruction is written out. */
interface Piece {
  /** runs before the instruction counts; may leave the block */
  before?: string
  body?: string
  /** the body may leave the block, after the instruction has counted */
  leaves?: boolean
  /** where to go next, for an instruction that ends the block */
  jump?: string
  /** for a skip: true when the next instruction is to be skipped */
  skip?: string
}

const LONGEST = 48
/** A block rewritten this often is code that changes itself in a loop: leave it to the interpreter. */
const PATIENCE = 12

export class Recompiler implements Core {
  private blocks: (Block | undefined)[] = new Array(65536)
  private live: Block[] = []
  private rewrites = new Uint8Array(65536)
  /** blocks compiled, and thrown away because the program wrote over them */
  compiled = 0
  discarded = 0

  constructor(readonly m: Machine) {
    this.forget()
  }

  run(budget: number): number {
    const m = this.m
    let done = 0
    while (done < budget && m.halted === null && m.wait === Wait.no) {
      if (m.dirty) this.clean()
      const block = this.blocks[m.pc] ?? this.compile(m.pc)
      let ran = 0
      if (block.run !== null && block.length <= budget - done) {
        ran = block.run(m, m.v, m.mem, m.stack, helpers)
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

  /** Throws every block away. */
  forget(): void {
    this.blocks = new Array(65536)
    this.live = []
    this.rewrites.fill(0)
    this.m.covered.fill(0)
    this.m.dirty = false
    this.m.dirtyAt.length = 0
  }

  /** Throws away the blocks made from bytes that have changed since. */
  private clean(): void {
    const m = this.m
    if (m.dirtyAt.length === 0) return this.forget() // the machine was reset or restored
    for (const at of m.dirtyAt) {
      if (m.covered[at] === 0) continue
      this.live = this.live.filter((block) => {
        if (at < block.start || at >= block.end) return true
        for (let k = block.start; k < block.end; k++) m.covered[k]--
        this.blocks[block.start] = undefined
        if (this.rewrites[block.start] < 255) this.rewrites[block.start]++
        this.discarded++
        return false
      })
    }
    m.dirty = false
    m.dirtyAt.length = 0
  }

  private compile(start: number): Block {
    const m = this.m, mem = m.mem, mask = m.mask
    const lines: string[] = ['let c = 0, t = 0;']
    let pending = 0, pc = start, length = 0
    const count = () => { if (pending > 0) { lines.push(`c += ${pending};`); pending = 0 } }
    const leave = (to: string | number) => { count(); lines.push(`m.pc = ${to}; return c;`) }
    const fits = (at: number) => at + 3 <= mask
    const read = (at: number) => (mem[at] << 8) | mem[at + 1]
    const size = (at: number) => (m.level >= 2 && read(at) === 0xf000 ? 4 : 2)

    if (this.rewrites[start] >= PATIENCE) pc = -1
    while (pc >= 0) {
      if (length >= LONGEST || !fits(pc)) { leave(pc); break }
      const piece = this.piece(read(pc), pc)
      if (piece === null) { leave(pc); break }
      const next = pc + size(pc)

      if (piece.skip !== undefined) {
        pending++; length++
        const inner = fits(next) ? this.piece(read(next), next) : null
        const past = next + (fits(next) ? size(next) : 2)
        if (inner === null || inner.jump !== undefined || inner.skip !== undefined) {
          leave(`${piece.skip} ? ${past & mask} : ${next}`)
          pc = past
          break
        }
        count()
        lines.push(`if (!(${piece.skip})) {`, inner.before ?? '', 'c++;', inner.body ?? '', '}')
        length++
        pc = past
        continue
      }

      if (piece.before !== undefined) { count(); lines.push(piece.before) }
      pending++; length++
      if (piece.leaves) count()
      if (piece.body !== undefined) lines.push(piece.body)
      pc = next
      if (piece.jump !== undefined) { leave(piece.jump); break }
    }

    const block: Block = { start, end: Math.max(pc, start + 2), length, run: null }
    if (length > 0) {
      block.run = new Function('m', 'v', 'mem', 'stack', 'h', lines.join('\n')) as Compiled
      for (let k = block.start; k < block.end; k++) m.covered[k]++
      this.live.push(block)
      this.compiled++
    }
    this.blocks[start] = block
    return block
  }

  /** The JavaScript for one instruction, or null to leave it to the interpreter. */
  private piece(op: number, pc: number): Piece | null {
    const m = this.m, q = m.q, mask = m.mask
    const x = (op >> 8) & 15, y = (op >> 4) & 15, n = op & 15, nn = op & 255, nnn = op & 4095
    const next = (pc + 2) & mask
    const flag = q.logicResetsVF ? ' v[15] = 0;' : ''
    // a write may have changed this very block: go and look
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
      case 0x1: return { jump: `${nnn}` }
      case 0x2: return { before: `if (m.sp > 15) { m.pc = ${pc}; return c; }`, body: `stack[m.sp++] = ${next};`, jump: `${nnn}` }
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
          case 0x65: return { body: `h.fetch(m, 0, ${x});${moveI}` }
          case 0x30: return m.level >= 1 ? { body: `m.i = ${BIG_FONT} + 10 * (v[${x}] & 15);` } : null
          case 0x3a: return m.level >= 2 ? { body: `m.pitch = v[${x}];` } : null
        }
        return null
    }
  }
}
