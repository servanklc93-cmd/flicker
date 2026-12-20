// The disassembler: bytes back to the assembler's own text.

import { START, hex } from './machine.js'

export interface Line {
  at: number
  /** 2, or 4 for XO-CHIP's long load, or 1 for a last odd byte */
  size: number
  text: string
}

const v = (n: number) => 'v' + n.toString(16)
const h = (n: number, width = 2) => '0x' + hex(n, width)

/** The instruction `op` as text, or null if it isn't one. `extra` is the word after it. */
export function instruction(op: number, extra = 0): string | null {
  const x = (op >> 8) & 15, y = (op >> 4) & 15, n = op & 15, nn = op & 255, nnn = op & 4095
  switch (op >> 12) {
    case 0x0:
      if ((op & 0xfff0) === 0x00c0) return `scd ${n}`
      if ((op & 0xfff0) === 0x00d0) return `scu ${n}`
      return ({ 0xe0: 'cls', 0xee: 'ret', 0xfb: 'scr', 0xfc: 'scl', 0xfd: 'exit', 0xfe: 'low', 0xff: 'high' } as Record<number, string>)[op] ?? null
    case 0x1: return `jp ${h(nnn, 3)}`
    case 0x2: return `call ${h(nnn, 3)}`
    case 0x3: return `se ${v(x)}, ${h(nn)}`
    case 0x4: return `sne ${v(x)}, ${h(nn)}`
    case 0x5: return n === 0 ? `se ${v(x)}, ${v(y)}` : n === 2 ? `ld [i], ${v(x)}-${v(y)}` : n === 3 ? `ld ${v(x)}-${v(y)}, [i]` : null
    case 0x6: return `ld ${v(x)}, ${h(nn)}`
    case 0x7: return `add ${v(x)}, ${h(nn)}`
    case 0x8: {
      const name = ['ld', 'or', 'and', 'xor', 'add', 'sub', 'shr', 'subn', '', '', '', '', '', '', 'shl'][n]
      return name ? `${name} ${v(x)}, ${v(y)}` : null
    }
    case 0x9: return n === 0 ? `sne ${v(x)}, ${v(y)}` : null
    case 0xa: return `ld i, ${h(nnn, 3)}`
    case 0xb: return `jp v0, ${h(nnn, 3)}`
    case 0xc: return `rnd ${v(x)}, ${h(nn)}`
    case 0xd: return `drw ${v(x)}, ${v(y)}, ${n}`
    case 0xe: return nn === 0x9e ? `skp ${v(x)}` : nn === 0xa1 ? `sknp ${v(x)}` : null
    default:
      if (op === 0xf000) return `ld i, long ${h(extra, 4)}`
      if (op === 0xf002) return 'audio'
      if (nn === 0x01) return x < 4 ? `plane ${x}` : null
      switch (nn) {
        case 0x07: return `ld ${v(x)}, dt`
        case 0x0a: return `ld ${v(x)}, k`
        case 0x15: return `ld dt, ${v(x)}`
        case 0x18: return `ld st, ${v(x)}`
        case 0x1e: return `add i, ${v(x)}`
        case 0x29: return `ld f, ${v(x)}`
        case 0x30: return `ld hf, ${v(x)}`
        case 0x33: return `ld b, ${v(x)}`
        case 0x3a: return `pitch ${v(x)}`
        case 0x55: return `ld [i], ${v(x)}`
        case 0x65: return `ld ${v(x)}, [i]`
        case 0x75: return `ld r, ${v(x)}`
        case 0x85: return `ld ${v(x)}, r`
      }
      return null
  }
}

/** Decodes what is at `at` in `memory`. */
export function decode(memory: Uint8Array, at: number): Line {
  if (at + 1 >= memory.length) return { at, size: 1, text: `db ${h(memory[at])}` }
  const op = (memory[at] << 8) | memory[at + 1]
  if (op === 0xf000 && at + 3 < memory.length) {
    return { at, size: 4, text: instruction(op, (memory[at + 2] << 8) | memory[at + 3])! }
  }
  return { at, size: 2, text: instruction(op === 0xf000 ? -1 : op) ?? `dw ${h(op, 4)}` }
}

/** A whole program as source that assembles back to the same bytes. */
export function disassemble(rom: Uint8Array): string {
  const out: string[] = []
  for (let at = 0; at < rom.length; ) {
    const line = decode(rom, at)
    out.push(`        ${line.text.padEnd(24)}; ${hex(START + at, 4)}`)
    at += line.size
  }
  return out.join('\n') + '\n'
}
