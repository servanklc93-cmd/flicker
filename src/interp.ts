// The interpreter: one instruction at a time. It is the reference the recompiler is held to.

import { BIG_FONT, FONT, Machine, Wait, clear, decimal, draw, fail, fetch, hex, key, loadPattern, random, resolution, scroll, store } from './machine.js'

function unknown(m: Machine, op: number): 0 {
  return fail(m, `${hex(op, 4)} is not an instruction on this machine`)
}

/** The address after the instruction at `at`: XO-CHIP has one that is four bytes long. */
function after(m: Machine, at: number): number {
  const long = m.level >= 2 && m.mem[at] === 0xf0 && m.mem[(at + 1) & m.mask] === 0
  return (at + (long ? 4 : 2)) & m.mask
}

/** Runs one instruction. Returns 1, or 0 if the machine is waiting or has stopped. */
export function step(m: Machine): number {
  const mem = m.mem, v = m.v, mask = m.mask, pc = m.pc
  const op = (mem[pc] << 8) | mem[(pc + 1) & mask]
  const x = (op >> 8) & 15, y = (op >> 4) & 15, n = op & 15, nn = op & 255, nnn = op & 4095
  let next = (pc + 2) & mask
  let t: number

  switch (op >> 12) {
    case 0x0:
      if (op === 0x00e0) clear(m)
      else if (op === 0x00ee) {
        if (m.sp === 0) return fail(m, 'a return with no call to return from')
        next = m.stack[--m.sp]
      } else if (m.level >= 1 && (op & 0xfff0) === 0x00c0) scroll(m, 0, n)
      else if (m.level >= 2 && (op & 0xfff0) === 0x00d0) scroll(m, 0, -n)
      else if (m.level >= 1 && op === 0x00fb) scroll(m, 4, 0)
      else if (m.level >= 1 && op === 0x00fc) scroll(m, -4, 0)
      else if (m.level >= 1 && op === 0x00fd) { m.halted = 'the program ended'; return 0 }
      else if (m.level >= 1 && op === 0x00fe) resolution(m, false)
      else if (m.level >= 1 && op === 0x00ff) resolution(m, true)
      else return unknown(m, op)
      break
    case 0x1: next = nnn; break
    case 0x2:
      if (m.sp > 15) return fail(m, 'calls nested more than 16 deep')
      m.stack[m.sp++] = next
      next = nnn
      break
    case 0x3: if (v[x] === nn) next = after(m, next); break
    case 0x4: if (v[x] !== nn) next = after(m, next); break
    case 0x5:
      if (n === 0) { if (v[x] === v[y]) next = after(m, next) }
      else if (n === 2 && m.level >= 2) store(m, x, y)
      else if (n === 3 && m.level >= 2) fetch(m, x, y)
      else return unknown(m, op)
      break
    case 0x6: v[x] = nn; break
    case 0x7: v[x] += nn; break
    case 0x8:
      switch (n) {
        case 0x0: v[x] = v[y]; break
        case 0x1: v[x] |= v[y]; if (m.q.logicResetsVF) v[15] = 0; break
        case 0x2: v[x] &= v[y]; if (m.q.logicResetsVF) v[15] = 0; break
        case 0x3: v[x] ^= v[y]; if (m.q.logicResetsVF) v[15] = 0; break
        // the flag is written last: if VX is VF, the flag is what stays
        case 0x4: t = v[x] + v[y]; v[x] = t; v[15] = t > 255 ? 1 : 0; break
        case 0x5: t = v[x] - v[y]; v[x] = t; v[15] = t >= 0 ? 1 : 0; break
        case 0x6: t = m.q.shiftVX ? v[x] : v[y]; v[x] = t >> 1; v[15] = t & 1; break
        case 0x7: t = v[y] - v[x]; v[x] = t; v[15] = t >= 0 ? 1 : 0; break
        case 0xe: t = m.q.shiftVX ? v[x] : v[y]; v[x] = t << 1; v[15] = t >> 7; break
        default: return unknown(m, op)
      }
      break
    case 0x9:
      if (n !== 0) return unknown(m, op)
      if (v[x] !== v[y]) next = after(m, next)
      break
    case 0xa: m.i = nnn; break
    case 0xb: next = (nnn + v[m.q.jumpVX ? x : 0]) & mask; break
    case 0xc: v[x] = random(m) & nn; break
    case 0xd:
      if (m.q.vblank) {
        if (!m.drawReady) { m.wait = Wait.frame; return 0 }
        m.drawReady = false
      }
      v[15] = draw(m, v[x], v[y], n)
      break
    case 0xe:
      if (nn === 0x9e) { if (m.keys & (1 << (v[x] & 15))) next = after(m, next) }
      else if (nn === 0xa1) { if (!(m.keys & (1 << (v[x] & 15)))) next = after(m, next) }
      else return unknown(m, op)
      break
    default:
      if (op === 0xf000 && m.level >= 2) {
        m.i = (mem[next] << 8) | mem[(next + 1) & mask]
        next = (next + 2) & mask
      } else if (nn === 0x01 && m.level >= 2 && x < 4) m.plane = x
      else if (op === 0xf002 && m.level >= 2) loadPattern(m)
      else {
        switch (nn) {
          case 0x07: v[x] = m.dt; break
          case 0x0a: if (!key(m, x)) return 0; break
          case 0x15: m.dt = v[x]; break
          case 0x18: m.st = v[x]; break
          case 0x1e: m.i = (m.i + v[x]) & 0xffff; break
          case 0x29: m.i = FONT + 5 * (v[x] & 15); break
          case 0x33: decimal(m, v[x]); break
          case 0x55: store(m, 0, x); if (!m.q.memLeaveI) m.i = (m.i + x + 1) & 0xffff; break
          case 0x65: fetch(m, 0, x); if (!m.q.memLeaveI) m.i = (m.i + x + 1) & 0xffff; break
          case 0x30: if (m.level < 1) return unknown(m, op); m.i = BIG_FONT + 10 * (v[x] & 15); break
          case 0x75: if (m.level < 1) return unknown(m, op); m.flags.set(v.subarray(0, x + 1)); break
          case 0x85: if (m.level < 1) return unknown(m, op); v.set(m.flags.subarray(0, x + 1)); break
          case 0x3a: if (m.level < 2) return unknown(m, op); m.pitch = v[x]; break
          default: return unknown(m, op)
        }
      }
  }
  m.pc = next
  m.cycles++
  return 1
}

/** What runs a frame's worth of instructions: the interpreter, or a recompiler in front of it. */
export interface Core {
  /** Runs up to `budget` instructions; returns how many it ran. */
  run(budget: number): number
}

export class Interpreter implements Core {
  constructor(readonly m: Machine) {}
  run(budget: number): number {
    const m = this.m
    let done = 0
    while (done < budget && step(m) === 1) done++
    m.dirty = false
    m.dirtyAt.length = 0
    return done
  }
}

/**
 * One sixtieth of a second: the keys as they are now, the frame's instructions, then the timers.
 * A debugger's single step is a frame of one instruction in which no time passes.
 */
export function frame(m: Machine, core: Core, keys = 0, instructions = m.speed, tick = true): void {
  if (m.halted !== null) return
  m.keys = keys & 0xffff
  m.wait = Wait.no
  m.drawReady = true
  let left = instructions
  while (left > 0 && m.halted === null && m.wait === Wait.no) {
    const ran = core.run(left)
    if (ran === 0) break
    left -= ran
  }
  if (tick) {
    if (m.dt > 0) m.dt--
    if (m.st > 0) m.st--
  }
  m.frame++
}
