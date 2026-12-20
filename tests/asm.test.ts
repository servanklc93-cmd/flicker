import { expect, test } from 'vitest'
import { AssemblyError, assemble, disassemble } from '../src/index.js'
import { seeded } from './helpers.js'

const hex = (source: string) => Buffer.from(assemble(source).bytes).toString('hex')

test('every instruction, in every form', () => {
  const forms: [string, string][] = [
    ['cls', '00e0'], ['ret', '00ee'], ['scd 5', '00c5'], ['scu 3', '00d3'], ['scr', '00fb'], ['scl', '00fc'],
    ['exit', '00fd'], ['low', '00fe'], ['high', '00ff'], ['jp 0x234', '1234'], ['call 0xabc', '2abc'],
    ['se v1, 0x23', '3123'], ['sne va, 7', '4a07'], ['se v1, v2', '5120'], ['ld [i], v1-v4', '5142'],
    ['ld v4-v1, [i]', '5413'], ['ld v7, 255', '67ff'], ['add v7, -1', '77ff'], ['ld v1, v2', '8120'],
    ['or v1, v2', '8121'], ['and v1, v2', '8122'], ['xor v1, v2', '8123'], ['add v1, v2', '8124'],
    ['sub v1, v2', '8125'], ['shr v1, v2', '8126'], ['shr v3', '8336'], ['subn v1, v2', '8127'],
    ['shl v1, v2', '812e'], ['shl vf', '8ffe'], ['sne v1, v2', '9120'], ['ld i, 0x123', 'a123'],
    ['jp v0, 0x345', 'b345'], ['jp v3, 0x345', 'b345'], ['rnd v2, 0x0f', 'c20f'], ['drw v1, v2, 15', 'd12f'],
    ['skp v9', 'e99e'], ['sknp v9', 'e9a1'], ['ld i, long 0xabcd', 'f000abcd'], ['plane 3', 'f301'],
    ['audio', 'f002'], ['ld v4, dt', 'f407'], ['ld v4, k', 'f40a'], ['ld dt, v4', 'f415'], ['ld st, v4', 'f418'],
    ['add i, v4', 'f41e'], ['ld f, v4', 'f429'], ['ld hf, v4', 'f430'], ['ld b, v4', 'f433'], ['pitch v4', 'f43a'],
    ['ld [i], v4', 'f455'], ['ld v4, [i]', 'f465'], ['ld r, v4', 'f475'], ['ld v4, r', 'f485'],
    ['db 1, 0x10, 0b11, -1', '011003ff'], ['dw 0x1234, 5', '12340005'], ['db #..#.##., ........', '9600'],
    ['dw #..............#', '8001'], ['LD VA, 0X1f', '6a1f'],
  ]
  for (const [source, bytes] of forms) expect(hex(source), source).toBe(bytes)
})

test('labels, constants and arithmetic', () => {
  const a = assemble(`
        width = 64
        last = width - sprite_width     ; uses a constant defined further down
        sprite_width = 8
start:  ld v0, last
        ld i, data + 1
        jp start
        org 0x210
data:   db (1 + 2) * 3, 7 / 2, 7 % 4, 1 << 4 | 1, ~0 & 0x0f, 0xf0 ^ 0xff, -(2 - 5), 256 >> 4`)
  expect(Buffer.from(a.bytes).toString('hex')).toBe('6038' + 'a211' + '1200' + '00'.repeat(10) + '09030311' + '0f0f0310')
  expect([a.labels.get('start'), a.labels.get('data')]).toEqual([0x200, 0x210])
  expect([...a.lines]).toEqual([[0x200, 5], [0x202, 6], [0x204, 7]])
  expect(hex('one: two: jp two')).toBe('1200')
  expect(hex('db 2 + 3 * 4, 20 - 2 * 3 - 1, 1 << 2 + 1, 7 & 3 | 8')).toBe('0e0d080b')
})

test('mistakes are reported with their line', () => {
  const cases: [string, number, string][] = [
    ['ld v0, 1\n jp nowhere', 2, 'nowhere is not defined'],
    ['a: cls\na: ret', 2, 'a is defined twice'],
    ['x = 1\nx = 2', 2, 'x is defined twice'],
    ['x = 1\nx: cls', 2, 'x is defined twice'],
    ['ld v0, 256', 1, "256 doesn't fit: a byte goes from -128 to 255"],
    ['jp 0x1000', 1, "4096 doesn't fit: an address goes from 0 to 4095"],
    ['drw v0, v1, 16', 1, "16 doesn't fit: this goes from 0 to 15"],
    ['ld v0', 1, "ld doesn't take these operands"],
    ['ld 5, v0', 1, "ld doesn't take these operands"],
    ['cls v0', 1, "cls doesn't take these operands"],
    ['mov v0, 1', 1, 'mov is not an instruction'],
    ['x = y\ny = x\nld v0, x', 1, 'x is defined in terms of itself'],
    ['x = y', 1, 'y is not defined'],
    ['db #..#', 1, 'a picture row is 8 or 16 dots, this one is 4'],
    ['ld v0, 12abc', 1, '12abc is not a number'],
    ['ld v0, 1 +', 1, 'a value is missing'],
    ['ld v0, (1', 1, 'a ) is missing'],
    ['ld v0, 1 2', 1, 'there is something extra after the value'],
    ['ld v0, 1 / 0', 1, 'division by zero'],
    ['ld v0, v1 + 1', 1, 'v1 is a register, and a number is needed here'],
    ['v1: cls', 1, "v1 can't be used as a name"],
    ['ld v0, "a"', 1, 'unexpected "\\""'],
    ['org 0x100', 1, 'org can only move forward, from 512 up to 65535'],
    ['org later\nlater: cls', 1, 'later must be defined before it is used here'],
    ['org 0xffff\n dw 1', 2, 'the program runs past the end of memory'],
    ['jp v2, 0x345', 1, 'a jump through v2 needs an address that starts with 2'],
    ['ld i, long 0x10000', 1, "65536 doesn't fit: a long address goes from 0 to 65535"],
    ['ld v0, 0x' + 'f'.repeat(20), 1, 'is not a number'],
    ['ld v0, 9007199254740991 * 4', 1, 'the number is too large'],
    ['1 + 2', 1, 'a line starts with a label or an instruction'],
    ['db 1,, 2', 1, 'something is missing between the commas'],
  ]
  for (const [source, line, reason] of cases) {
    let caught: unknown
    try { assemble(source) } catch (error) { caught = error }
    expect(caught, source).toBeInstanceOf(AssemblyError)
    expect((caught as AssemblyError).line, source).toBe(line)
    expect((caught as AssemblyError).reason, source).toContain(reason)
  }
})

test('all 65,536 words come back from the disassembler as they went in', () => {
  for (let chunk = 0; chunk < 8; chunk++) {
    const bytes = new Uint8Array(16384)
    for (let k = 0; k < 8192; k++) {
      const word = chunk * 8192 + k
      bytes[2 * k] = word >> 8
      bytes[2 * k + 1] = word & 255
    }
    expect(Buffer.from(assemble(disassemble(bytes)).bytes).equals(Buffer.from(bytes)), `chunk ${chunk}`).toBe(true)
  }
})

test('any bytes at all come back the same, odd lengths and long loads included', () => {
  const random = seeded(5)
  for (let n = 0; n < 400; n++) {
    const bytes = new Uint8Array(Math.floor(random() * 200))
    for (let k = 0; k < bytes.length; k++) bytes[k] = random() < 0.15 ? [0xf0, 0x00][k & 1] : Math.floor(random() * 256)
    expect(Buffer.from(assemble(disassemble(bytes)).bytes).equals(Buffer.from(bytes)), `case ${n}`).toBe(true)
  }
})

test('nonsense is refused politely, never with a crash', () => {
  const random = seeded(9)
  const parts = ['ld', 'jp', 'db', 'dw', 'org', 'v0', 'vf', 'i', '[i]', '[', ']', 'long', 'x', 'y', ':', '=', ',', '(', ')', '+', '-', '*', '/', '%',
    '<<', '>>', '~', '1', '0x', '0xfff', '99999', '#.#.#.#.', '#', '.', ' ', ' ', '\n', ';', '"', '\u0000', 'é', 'drw', 'plane', 'k']
  let accepted = 0
  for (let n = 0; n < 4000; n++) {
    let source = ''
    for (let k = Math.floor(random() * 30); k > 0; k--) source += parts[Math.floor(random() * parts.length)] + (random() < 0.5 ? ' ' : '')
    try { assemble(source); accepted++ } catch (error) { expect(error, JSON.stringify(source)).toBeInstanceOf(AssemblyError) }
  }
  expect(accepted).toBeGreaterThan(100)
  expect(() => assemble('db ' + '(('.repeat(300000))).toThrow(AssemblyError)
  expect(() => assemble('x'.repeat(5 << 20))).toThrow('too long')
})
