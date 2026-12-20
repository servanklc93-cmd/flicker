// The assembler: text to bytes, with labels, constants and arithmetic.
//
//     start:  ld   v0, 12          ; a comment
//             ld   i, ball
//             drw  v0, v1, 4
//             jp   start
//     ball:   db   .##....., ####...., ####...., .##.....

import { START } from './machine.js'

export class AssemblyError extends Error {
  constructor(readonly line: number, readonly reason: string) {
    super(`line ${line}: ${reason}`)
    this.name = 'AssemblyError'
  }
}

export interface Assembly {
  bytes: Uint8Array
  labels: Map<string, number>
  /** the source line each instruction came from, by address */
  lines: Map<number, number>
}

type Token = { kind: 'number'; value: number } | { kind: 'name'; text: string } | { kind: 'mark'; text: string }

type Operand =
  | { kind: 'register'; n: number }
  | { kind: 'range'; from: number; to: number }
  | { kind: 'special'; name: string }
  | { kind: 'value'; tokens: Token[]; long: boolean }

const specials = new Set(['i', 'dt', 'st', 'k', 'f', 'hf', 'b', 'r', '[i]'])
const marks = ['<<', '>>', '[', ']', '(', ')', ',', ':', '=', '+', '-', '*', '/', '%', '&', '|', '^', '~']
const MAX_LINE = 2000
const MAX_SOURCE = 4 << 20

function register(text: string): number {
  return /^v[0-9a-f]$/.test(text) ? parseInt(text[1], 16) : -1
}

function tokens(text: string, line: number): Token[] {
  const out: Token[] = []
  let at = 0
  while (at < text.length) {
    const c = text[at]
    if (c === ';') break
    if (c === ' ' || c === '\t' || c === '\r') { at++; continue }
    const picture = /^[.#]+/.exec(text.slice(at))
    if (picture) {
      const bits = picture[0]
      if (bits.length !== 8 && bits.length !== 16) throw new AssemblyError(line, `a picture row is 8 or 16 dots, this one is ${bits.length}`)
      out.push({ kind: 'number', value: parseInt(bits.replace(/\./g, '0').replace(/#/g, '1'), 2) })
      at += bits.length
      continue
    }
    const word = /^[A-Za-z_][A-Za-z_0-9]*|^[0-9][A-Za-z_0-9]*/.exec(text.slice(at))
    if (word) {
      const w = word[0]
      at += w.length
      if (/^[0-9]/.test(w)) {
        const ok = /^(0x[0-9a-f]+|0b[01]+|[0-9]+)$/i.test(w)
        const value = ok ? Number(w) : NaN
        if (!Number.isSafeInteger(value)) throw new AssemblyError(line, `${w} is not a number`)
        out.push({ kind: 'number', value })
      } else out.push({ kind: 'name', text: w.toLowerCase() })
      continue
    }
    const mark = marks.find((m) => text.startsWith(m, at))
    if (!mark) throw new AssemblyError(line, `unexpected ${JSON.stringify(c)}`)
    out.push({ kind: 'mark', text: mark })
    at += mark.length
  }
  return out
}

interface Statement {
  line: number
  at: number
  word: string
  operands: Operand[]
}

/** Assembles a program meant to be loaded at 0x200. */
export function assemble(source: string): Assembly {
  if (source.length > MAX_SOURCE) throw new AssemblyError(1, 'the source is too long')
  const labels = new Map<string, number>()
  const constants = new Map<string, { tokens: Token[]; line: number; busy: boolean; value?: number }>()
  const statements: Statement[] = []
  let at = START, end = START

  /** Arithmetic with the usual precedence, lowest first. */
  function evaluate(ts: Token[], line: number, early = false): number {
    let p = 0
    const levels = [['|'], ['^'], ['&'], ['<<', '>>'], ['+', '-'], ['*', '/', '%']]
    const peek = () => { const t = ts[p]; return t?.kind === 'mark' ? t.text : '' }
    function atom(): number {
      const t = ts[p++]
      if (t === undefined) throw new AssemblyError(line, 'a value is missing')
      if (t.kind === 'number') return t.value
      if (t.kind === 'mark') {
        if (t.text === '-') return -atom()
        if (t.text === '~') return ~atom()
        if (t.text === '(') {
          const inside = binary(0)
          if (peek() !== ')') throw new AssemblyError(line, 'a ) is missing')
          p++
          return inside
        }
        throw new AssemblyError(line, `unexpected ${t.text}`)
      }
      if (register(t.text) >= 0 || specials.has(t.text)) throw new AssemblyError(line, `${t.text} is a register, and a number is needed here`)
      const constant = constants.get(t.text)
      if (constant) {
        if (constant.value === undefined) {
          if (constant.busy) throw new AssemblyError(constant.line, `${t.text} is defined in terms of itself`)
          constant.busy = true
          constant.value = evaluate(constant.tokens, constant.line, early)
          constant.busy = false
        }
        return constant.value
      }
      const label = labels.get(t.text)
      if (label === undefined) throw new AssemblyError(line, early ? `${t.text} must be defined before it is used here` : `${t.text} is not defined`)
      return label
    }
    function binary(level: number): number {
      if (level === levels.length) return atom()
      let left = binary(level + 1)
      while (levels[level].includes(peek())) {
        const op = peek()
        p++
        const right = binary(level + 1)
        if ((op === '/' || op === '%') && right === 0) throw new AssemblyError(line, 'division by zero')
        left = op === '|' ? left | right : op === '^' ? left ^ right : op === '&' ? left & right
          : op === '<<' ? left << (right & 31) : op === '>>' ? left >> (right & 31)
          : op === '+' ? left + right : op === '-' ? left - right
          : op === '*' ? left * right : op === '/' ? Math.trunc(left / right) : left % right
        if (!Number.isSafeInteger(left)) throw new AssemblyError(line, 'the number is too large')
      }
      return left
    }
    const value = binary(0)
    if (p < ts.length) throw new AssemblyError(line, 'there is something extra after the value')
    return value
  }

  function operand(ts: Token[], line: number): Operand {
    const first = ts[0], text = first?.kind === 'name' ? first.text : ''
    if (ts.length === 3 && ts.map((t) => (t.kind === 'number' ? '' : t.text)).join('') === '[i]') return { kind: 'special', name: '[i]' }
    const from = register(text)
    if (from >= 0 && ts.length === 1) return { kind: 'register', n: from }
    if (from >= 0 && ts.length === 3 && ts[1].kind === 'mark' && ts[1].text === '-' && ts[2].kind === 'name' && register(ts[2].text) >= 0) {
      return { kind: 'range', from, to: register(ts[2].text) }
    }
    if (specials.has(text) && ts.length === 1) return { kind: 'special', name: text }
    if (text === 'long') return { kind: 'value', tokens: ts.slice(1), long: true }
    if (ts.length === 0) throw new AssemblyError(line, 'something is missing between the commas')
    return { kind: 'value', tokens: ts, long: false }
  }

  // First pass: where everything is.
  const source_lines = source.split('\n')
  for (let n = 0; n < source_lines.length; n++) {
    const line = n + 1
    if (source_lines[n].length > MAX_LINE) throw new AssemblyError(line, 'the line is too long')
    let ts = tokens(source_lines[n], line)
    const define = (name: string) => {
      if (register(name) >= 0 || specials.has(name) || name === 'long') throw new AssemblyError(line, `${name} can't be used as a name`)
      if (labels.has(name) || constants.has(name)) throw new AssemblyError(line, `${name} is defined twice`)
    }
    while (ts.length >= 2 && ts[0].kind === 'name' && ts[1].kind === 'mark' && ts[1].text === ':') {
      define(ts[0].text)
      labels.set(ts[0].text, at)
      ts = ts.slice(2)
    }
    if (ts.length === 0) continue
    const head = ts[0]
    if (head.kind !== 'name') throw new AssemblyError(line, 'a line starts with a label or an instruction')
    if (ts[1]?.kind === 'mark' && ts[1].text === '=') {
      define(head.text)
      constants.set(head.text, { tokens: ts.slice(2), line, busy: false })
      continue
    }
    const operands: Operand[] = []
    let piece: Token[] = [], depth = 0
    for (const t of ts.slice(1)) {
      if (t.kind === 'mark' && t.text === '(') depth++
      if (t.kind === 'mark' && t.text === ')') depth--
      if (t.kind === 'mark' && t.text === ',' && depth === 0) { operands.push(operand(piece, line)); piece = [] }
      else piece.push(t)
    }
    if (piece.length > 0 || operands.length > 0) operands.push(operand(piece, line))

    if (head.text === 'org') {
      const one = operands[0]
      if (operands.length !== 1 || one.kind !== 'value') throw new AssemblyError(line, 'org takes one address')
      const to = evaluate(one.tokens, line, true)
      if (to < at || to > 0xffff) throw new AssemblyError(line, `org can only move forward, from ${at} up to 65535`)
      at = to
      continue
    }
    statements.push({ line, at, word: head.text, operands })
    const long = operands.some((o) => o.kind === 'value' && o.long)
    at += head.text === 'db' ? operands.length : head.text === 'dw' ? 2 * operands.length : long ? 4 : 2
    if (at > 0x10000) throw new AssemblyError(line, 'the program runs past the end of memory')
    end = at
  }

  // Second pass: the bytes.
  const bytes = new Uint8Array(end - START)
  const lines = new Map<number, number>()
  for (const s of statements) {
    const { line, operands: ops } = s
    const bad = (): never => { throw new AssemblyError(line, `${s.word} doesn't take these operands`) }
    const put = (...values: number[]) => values.forEach((b, k) => { bytes[s.at - START + k] = b })
    const word = (op: number, extra?: number) => {
      lines.set(s.at, line)
      if (extra === undefined) put(op >> 8, op & 255)
      else put(op >> 8, op & 255, extra >> 8, extra & 255)
    }
    const value = (o: Operand | undefined, low: number, high: number, what: string): number => {
      if (o?.kind !== 'value' || o.long) return bad()
      const n = evaluate(o.tokens, line)
      if (n < low || n > high) throw new AssemblyError(line, `${n} doesn't fit: ${what} goes from ${low} to ${high}`)
      return n
    }
    const byte = (o: Operand | undefined) => value(o, -128, 255, 'a byte') & 255
    const address = (o: Operand | undefined) => value(o, 0, 0xfff, 'an address')
    const nibble = (o: Operand | undefined) => value(o, 0, 15, 'this')
    const kinds = ops.map((o) => (o.kind === 'special' ? o.name : o.kind)).join(' ')
    const r = (k: number) => (ops[k] as { n: number }).n

    switch (s.word) {
      case 'db': put(...ops.map(byte)); break
      case 'dw': put(...ops.flatMap((o) => { const n = value(o, -32768, 0xffff, 'a word') & 0xffff; return [n >> 8, n & 255] })); break
      case 'cls': if (kinds) bad(); word(0x00e0); break
      case 'ret': if (kinds) bad(); word(0x00ee); break
      case 'scr': if (kinds) bad(); word(0x00fb); break
      case 'scl': if (kinds) bad(); word(0x00fc); break
      case 'exit': if (kinds) bad(); word(0x00fd); break
      case 'low': if (kinds) bad(); word(0x00fe); break
      case 'high': if (kinds) bad(); word(0x00ff); break
      case 'audio': if (kinds) bad(); word(0xf002); break
      case 'scd': if (kinds !== 'value') bad(); word(0x00c0 | nibble(ops[0])); break
      case 'scu': if (kinds !== 'value') bad(); word(0x00d0 | nibble(ops[0])); break
      case 'plane': if (kinds !== 'value') bad(); word(0xf001 | (value(ops[0], 0, 3, 'a plane') << 8)); break
      case 'call': if (kinds !== 'value') bad(); word(0x2000 | address(ops[0])); break
      case 'jp':
        if (kinds === 'value') word(0x1000 | address(ops[0]))
        else if (kinds === 'register value') {
          const to = address(ops[1])
          // on the SUPER-CHIP the register is whichever the address starts with
          if (r(0) !== 0 && r(0) !== to >> 8) throw new AssemblyError(line, `a jump through v${r(0).toString(16)} needs an address that starts with ${r(0).toString(16)}`)
          word(0xb000 | to)
        } else bad()
        break
      case 'se': case 'sne': {
        const equal = s.word === 'se'
        if (kinds === 'register value') word((equal ? 0x3000 : 0x4000) | (r(0) << 8) | byte(ops[1]))
        else if (kinds === 'register register') word((equal ? 0x5000 : 0x9000) | (r(0) << 8) | (r(1) << 4))
        else bad()
        break
      }
      case 'ld': {
        const a = ops[0], b = ops[1]
        if (kinds === 'register value') word(0x6000 | (r(0) << 8) | byte(b))
        else if (kinds === 'register register') word(0x8000 | (r(0) << 8) | (r(1) << 4))
        else if (kinds === 'i value') {
          if (b.kind === 'value' && b.long) word(0xf000, value({ ...b, long: false }, 0, 0xffff, 'a long address'))
          else word(0xa000 | address(b))
        } else if (kinds === 'register dt') word(0xf007 | (r(0) << 8))
        else if (kinds === 'register k') word(0xf00a | (r(0) << 8))
        else if (kinds === 'dt register') word(0xf015 | (r(1) << 8))
        else if (kinds === 'st register') word(0xf018 | (r(1) << 8))
        else if (kinds === 'f register') word(0xf029 | (r(1) << 8))
        else if (kinds === 'hf register') word(0xf030 | (r(1) << 8))
        else if (kinds === 'b register') word(0xf033 | (r(1) << 8))
        else if (kinds === '[i] register') word(0xf055 | (r(1) << 8))
        else if (kinds === 'register [i]') word(0xf065 | (r(0) << 8))
        else if (kinds === 'r register') word(0xf075 | (r(1) << 8))
        else if (kinds === 'register r') word(0xf085 | (r(0) << 8))
        else if (kinds === '[i] range' && b.kind === 'range') word(0x5002 | (b.from << 8) | (b.to << 4))
        else if (kinds === 'range [i]' && a.kind === 'range') word(0x5003 | (a.from << 8) | (a.to << 4))
        else bad()
        break
      }
      case 'add':
        if (kinds === 'register value') word(0x7000 | (r(0) << 8) | byte(ops[1]))
        else if (kinds === 'register register') word(0x8004 | (r(0) << 8) | (r(1) << 4))
        else if (kinds === 'i register') word(0xf01e | (r(1) << 8))
        else bad()
        break
      case 'or': case 'and': case 'xor': case 'sub': case 'subn': {
        if (kinds !== 'register register') bad()
        const n = { or: 1, and: 2, xor: 3, sub: 5, subn: 7 }[s.word]
        word(0x8000 | (r(0) << 8) | (r(1) << 4) | n)
        break
      }
      case 'shr': case 'shl': {
        const n = s.word === 'shr' ? 6 : 0xe
        if (kinds === 'register') word(0x8000 | (r(0) << 8) | (r(0) << 4) | n)
        else if (kinds === 'register register') word(0x8000 | (r(0) << 8) | (r(1) << 4) | n)
        else bad()
        break
      }
      case 'rnd': if (kinds !== 'register value') bad(); word(0xc000 | (r(0) << 8) | byte(ops[1])); break
      case 'drw': if (kinds !== 'register register value') bad(); word(0xd000 | (r(0) << 8) | (r(1) << 4) | nibble(ops[2])); break
      case 'skp': if (kinds !== 'register') bad(); word(0xe09e | (r(0) << 8)); break
      case 'sknp': if (kinds !== 'register') bad(); word(0xe0a1 | (r(0) << 8)); break
      case 'pitch': if (kinds !== 'register') bad(); word(0xf03a | (r(0) << 8)); break
      default: throw new AssemblyError(line, `${s.word} is not an instruction`)
    }
  }
  for (const [name, c] of constants) if (c.value === undefined) evaluate([{ kind: 'name', text: name }], c.line)
  return { bytes, labels, lines }
}
