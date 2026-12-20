import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { Interpreter, Machine, Recompiler, assemble, frame, profiles } from '../src/index.js'
import { run } from './helpers.js'

const all = ['vip', 'schip', 'xo']
const rom = (name: string) => assemble(readFileSync(new URL(`../roms/${name}.s`, import.meta.url), 'utf8')).bytes

test('arithmetic sets the flag last, even when the flag is where the answer goes', () => {
  for (const profile of all) {
    const m = run(`
      ld v0, 200
      ld v1, 100
      add v0, v1      ; 300: 44 and a carry
      ld v2, vf
      ld v3, 5
      ld v4, 9
      sub v3, v4      ; 5 - 9: 252 and a borrow, so the flag is 0
      ld v5, vf
      subn v4, v3     ; 252 - 9, into v4
      ld v6, vf
      ld vf, 255
      ld v7, 1
      add vf, v7      ; 256: the answer would be 0, but the carry is written after it
      ld v8, vf
      ld vf, 3
      ld v9, 3
      sub vf, v9      ; 0, and no borrow
      ld v9, vf
    `, { profile })
    expect([...m.v.subarray(0, 10)], profile).toEqual([44, 100, 1, 252, 243, 0, 1, 1, 1, 1])
  }
})

test('shifts: the old machine shifts VY into VX, the HP 48 shifts VX where it is', () => {
  const source = 'ld v0, 0\n ld v1, 0x83\n shr v0, v1\n ld v2, vf\n ld v3, 0x41\n ld v4, 0x81\n shl v3, v4\n ld v5, vf'
  expect([...run(source, { profile: 'vip' }).v.subarray(0, 6)]).toEqual([0x41, 0x83, 1, 0x02, 0x81, 1])
  expect([...run(source, { profile: 'xo' }).v.subarray(0, 6)]).toEqual([0x41, 0x83, 1, 0x02, 0x81, 1])
  expect([...run(source, { profile: 'schip' }).v.subarray(0, 6)]).toEqual([0, 0x83, 0, 0x82, 0x81, 0])
})

test('or, and, xor clear the flag only on the old machine', () => {
  const source = 'ld vf, 7\n ld v0, 12\n ld v1, 10\n or v0, v1\n ld v2, vf\n ld vf, 7\n and v0, v1\n ld v3, vf\n ld vf, 7\n xor v0, v1\n ld v4, vf'
  expect([...run(source, { profile: 'vip' }).v.subarray(0, 5)]).toEqual([0, 10, 0, 0, 0])
  expect([...run(source, { profile: 'schip' }).v.subarray(0, 5)]).toEqual([0, 10, 7, 7, 7])
})

test('saving and loading registers moves I, except on the HP 48', () => {
  const source = 'ld i, 0x400\n ld v0, 1\n ld v1, 2\n ld v2, 3\n ld [i], v2\n ld v5, 0\n add i, v5\n ld v0, 9\n ld v1, [i]'
  for (const profile of all) {
    const m = run(source, { profile })
    expect([...m.mem.subarray(0x400, 0x403)]).toEqual([1, 2, 3])
    expect(m.i, profile).toBe(profile === 'schip' ? 0x400 : 0x405)
    expect(m.v[0], profile).toBe(profile === 'schip' ? 1 : 0)
  }
})

test('a jump with an offset uses V0, or on the HP 48 the register the address starts with', () => {
  const source = `
        ld v0, 2
        ld v2, 4
        jp v2, table
        org 0x280
table:  ld v5, 1
        ld v5, 2
        ld v5, 3
        ld v5, 4
        exit`
  expect(assemble(source).labels.get('table')).toBe(0x280)
  expect(run(source, { profile: 'xo' }).v[5]).toBe(4)
  // on the HP 48 the same bytes skip two instructions, not one
  expect(run(source.replace('ld v5, 3', 'jp 0x2f0'), { profile: 'schip' }).pc).toBe(0x2f0)
})

test('sprites: collisions, clipping at the edge, wrapping where the machine wraps', () => {
  const source = `
        ld i, block
        ld v0, 62
        ld v1, 31
        drw v0, v1, 2
        ld v2, vf
        ld v3, 190        ; 190 wraps to 62 before drawing
        ld v4, 95
        drw v3, v4, 2
        ld v5, vf
        exit
block:  db ####...., ####....`
  for (const profile of ['schip', 'xo']) {
    const m = run(source, { profile })
    expect([m.v[2], m.v[5]], profile).toEqual([0, 1])
    expect(m.text().trim(), profile).toBe('') // drawn twice, so gone: at the edge and around it
  }
  const clipped = run(source.replace(/ld v3[^]*?ld v5, vf/, ''), { profile: 'schip' })
  expect(clipped.text().split('\n')[31]).toBe(' '.repeat(62) + '##')
  expect(clipped.text().split('\n')[0]).toBe('')
  const wrapped = run(source.replace(/ld v3[^]*?ld v5, vf/, ''), { profile: 'xo' })
  expect(wrapped.text().split('\n')[31]).toBe('##' + ' '.repeat(60) + '##')
  expect(wrapped.text().split('\n')[0]).toBe('##' + ' '.repeat(60) + '##')
})

test('a height of 0 draws nothing in CHIP-8 and a 16 by 16 sprite after it', () => {
  const source = 'ld i, big\n drw v0, v0, 0\n exit\nbig: dw ' + Array(16).fill('################').join(', ')
  expect(run(source.replace('exit', 'jp 0x204'), { profile: 'vip' }).text().trim()).toBe('')
  const m = run(source, { profile: 'schip' })
  expect(m.text().split('\n').filter((row) => row === '#'.repeat(16)).length).toBe(16)
})

test('the old machine draws one sprite per frame, the others as many as they like', () => {
  const source = 'ld i, dot\n' + ' add v0, 2\n drw v0, v1, 1\n'.repeat(5) + 'loop: jp loop\ndot: db #.......'
  const count = (m: Machine) => m.text().split('#').length - 1
  expect(count(run(source, { profile: 'vip', frames: 1 }))).toBe(1)
  expect(count(run(source, { profile: 'vip', frames: 3 }))).toBe(3)
  expect(count(run(source, { profile: 'schip', frames: 1 }))).toBe(5)
  expect(count(run(source, { profile: 'vip', frames: 3, jit: true }))).toBe(3)
})

test('waiting for a key takes the key going down and coming up again', () => {
  const source = 'ld v3, k\n ld v4, 1\nloop: jp loop'
  const keys = (frame: number) => (frame >= 3 && frame < 6 ? 1 << 0xb : 0)
  for (const jit of [false, true]) {
    expect(run(source, { frames: 3, keys, jit }).v[4]).toBe(0)
    expect(run(source, { frames: 6, keys, jit }).v[4]).toBe(0)
    const m = run(source, { frames: 8, keys, jit })
    expect([m.v[3], m.v[4]]).toEqual([0xb, 1])
  }
})

test('key skips, timers and decimal digits', () => {
  const m = run(`
        ld v0, 7
        skp v0
        ld v1, 1          ; skipped: 7 is down
        sknp v0
        ld v2, 1          ; not skipped
        ld v3, 60
        ld dt, v3
        ld st, v3
        ld v4, 234
        ld i, 0x300
        ld b, v4
loop:   ld v5, dt
        jp loop`, { frames: 21, keys: () => 1 << 7 })
  expect([m.v[1], m.v[2]]).toEqual([0, 1])
  expect([m.dt, m.st, m.v[5]]).toEqual([39, 39, 40])
  expect([...m.mem.subarray(0x300, 0x303)]).toEqual([2, 3, 4])
})

test('a skip jumps over the whole of a four-byte instruction, where there is one', () => {
  const source = 'ld v0, 1\n se v0, 1\n ld i, long 0x1234\n ld v1, 5\n exit'
  expect(run(source, { profile: 'xo' }).i).toBe(0)
  expect(run(source, { profile: 'xo' }).v[1]).toBe(5)
  expect(run(source, { profile: 'xo', jit: true }).v[1]).toBe(5)
  expect(run(source.replace('se v0, 1', 'se v0, 2'), { profile: 'xo' }).i).toBe(0x1234)
})

test('XO-CHIP: planes, range saves in either direction, scrolling one plane only', () => {
  const m = run(`
        ld i, dot
        plane 1
        drw v0, v0, 1     ; (0, 0) in the first plane
        plane 2
        drw v0, v0, 1     ; and in the second
        scd 3             ; only the second moves down
        plane 3
        ld v1, 8
        ld v2, 9
        ld v3, 10
        ld i, 0x500
        ld [i], v3-v1     ; backwards
        ld v6-v7, [i]
        exit
dot:    db #.......`, { profile: 'xo' })
  expect(m.screen[0]).toBe(1)
  expect(m.screen[3 * 64]).toBe(2)
  expect([...m.mem.subarray(0x500, 0x503)]).toEqual([10, 9, 8])
  expect([m.v[6], m.v[7]]).toEqual([10, 9])
})

test('SUPER-CHIP: high resolution, scrolling sideways, big digits, saved flags', () => {
  const m = run(`
        high
        ld v0, 7
        ld hf, v0
        ld v1, 100
        drw v1, v1, 10    ; off the bottom: cut
        ld v2, 4
        ld v3, 2
        drw v2, v3, 10
        scr
        ld r, v3
        ld v2, 0
        ld v3, 0
        ld v3, r
        exit`, { profile: 'schip' })
  const rows = m.text().split('\n')
  expect(m.width).toBe(128)
  expect(rows.slice(2, 12)).toEqual(['        ########', '        ########', '              ##', '              ##', '            ##', '            ##', '          ##', '          ##', '          ##', '          ##'])
  expect([m.v[2], m.v[3]]).toEqual([4, 2])
})

test('planes keep to themselves: clearing, collisions, loading a range backwards', () => {
  const m = run(`
        ld i, dot
        plane 1
        drw v0, v0, 1
        plane 2
        drw v0, v0, 1     ; the same place in the other plane: nothing was hit
        ld v1, vf
        drw v2, v3, 1     ; (0, 0) again, in the second plane: now something is
        ld v2, vf
        drw v4, v4, 1
        cls               ; clears the second plane only
        ld i, data
        ld v9-v7, [i]
        exit
dot:    db #.......
data:   db 1, 2, 3`, { profile: 'xo' })
  expect([m.v[1], m.v[2]]).toEqual([0, 1])
  expect(m.screen[0]).toBe(1)
  expect([m.v[9], m.v[8], m.v[7]]).toEqual([1, 2, 3])
})

test('a single step runs one instruction and no time passes', () => {
  const m = new Machine(profiles.xo)
  m.load(assemble('ld v0, 9\n ld dt, v0\n ld v1, 1\n ld v2, 2').bytes)
  const core = new Interpreter(m)
  frame(m, core, 0, 2, false)
  expect([m.cycles, m.dt, m.frame]).toEqual([2, 9, 1])
  frame(m, core, 0, 1)
  expect([m.cycles, m.dt, m.v[1], m.v[2]]).toEqual([3, 8, 1, 0])
})

test('a snapshot taken while a key is awaited remembers which key', () => {
  const m = new Machine(profiles.xo)
  m.load(assemble('ld v3, k\nloop: jp loop').bytes)
  const core = new Interpreter(m)
  frame(m, core, 1 << 7)
  const waiting = m.snapshot()
  frame(m, core, 0)
  expect(m.v[3]).toBe(7)
  m.restore(waiting)
  expect(m.v[3]).toBe(0)
  frame(m, core, 0)
  expect(m.v[3]).toBe(7)
})

test('code that keeps rewriting itself is given up on, not recompiled for ever', () => {
  // the instruction at "here" is written again on every turn of the loop
  const source = 'loop: ld i, here\n ld v0, 0x70\n ld v1, 0x01\n ld [i], v1\nhere: add v0, 1\n add v5, 1\n jp loop'
  const m = run(source, { frames: 30, jit: true }), slow = run(source, { frames: 30 })
  expect(m.fingerprint()).toBe(slow.fingerprint())
  const core = new Recompiler(m)
  for (let f = 0; f < 30; f++) frame(m, core)
  expect(core.discarded).toBeGreaterThan(2)
  expect(core.discarded).toBeLessThan(20)
})

test('what a machine does not have stops the program and says where', () => {
  expect(run('high', { profile: 'vip' }).halted).toBe('00FF is not an instruction on this machine, at 0200')
  expect(run('plane 2', { profile: 'schip' }).halted).toBe('F201 is not an instruction on this machine, at 0200')
  expect(run('ld v0, 1\n ret').halted).toBe('a return with no call to return from, at 0202')
  expect(run('again: call again').halted).toBe('calls nested more than 16 deep, at 0200')
  expect(run('dw 0x8008').halted).toBe('8008 is not an instruction on this machine, at 0200')
  expect(run('exit', { profile: 'schip' }).halted).toBe('the program ended')
  for (const jit of [false, true]) expect(run('again: call again', { jit }).cycles).toBe(16)
  expect(() => new Machine(profiles.vip).load(new Uint8Array(3585))).toThrow('3585 bytes')
})

test('a snapshot brings back exactly the machine that was', () => {
  for (const jit of [false, true]) {
    const m = new Machine(profiles.vip)
    m.load(rom('rain'))
    const core = jit ? new Recompiler(m) : new Interpreter(m)
    const keys = (f: number) => (f % 50 < 20 ? 1 << 4 : f % 50 < 35 ? 1 << 6 : 0)
    for (let f = 0; f < 100; f++) frame(m, core, keys(f))
    const then = m.snapshot(), fingerprint = m.fingerprint()
    for (let f = 100; f < 400; f++) frame(m, core, keys(f))
    const later = m.fingerprint()
    expect(later).not.toBe(fingerprint)
    m.restore(then)
    expect(m.fingerprint()).toBe(fingerprint)
    for (let f = 100; f < 400; f++) frame(m, core, keys(f))
    expect(m.fingerprint()).toBe(later)
  }
})

test('the programs that come with it do what they say, the same on both cores', () => {
  const play = (name: string, profile: string, jit: boolean, frames: number) => {
    const m = new Machine(profiles[profile])
    m.load(rom(name))
    const core = jit ? new Recompiler(m) : new Interpreter(m)
    for (let f = 0; f < frames; f++) frame(m, core, f % 90 < 30 ? 1 << 6 : f % 90 < 50 ? 1 << 4 : 0)
    return m
  }
  for (const [name, profile] of [['ball', 'vip'], ['rain', 'vip'], ['rain', 'xo'], ['sort', 'xo'], ['primes', 'schip'], ['prism', 'xo']]) {
    const slow = play(name, profile, false, 700), fast = play(name, profile, true, 700)
    expect(slow.halted, name).toBeNull()
    expect(fast.fingerprint(), name).toBe(slow.fingerprint())
    expect(slow.cycles, name).toBeGreaterThan(5000)
  }
  // 54 primes below 256
  expect(play('primes', 'xo', true, 600).text()).toBe(play('primes', 'xo', true, 3000).text())
  expect([...play('primes', 'xo', true, 600).mem.subarray(0x200 + rom('primes').length - 3, 0x200 + rom('primes').length)]).toEqual([0, 5, 4])
  // the sort ends with every dot at least as high as the one before
  const sorted = play('sort', 'xo', true, 100)
  const heights = [...sorted.mem.subarray(0x200 + rom('sort').length, 0x200 + rom('sort').length + 64)]
  expect(sorted.dt).toBeGreaterThan(0)
  expect(heights).toEqual([...heights].sort((a, b) => a - b))
  expect(new Set(heights).size).toBeGreaterThan(10)
  // the tune reaches its last note
  expect(play('prism', 'xo', false, 120).pitch).toBe(92)
})
