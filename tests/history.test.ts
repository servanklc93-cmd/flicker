import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { History, Interpreter, Machine, Recompiler, assemble, profiles } from '../src/index.js'
import { seeded } from './helpers.js'

const rain = assemble(readFileSync(new URL('../roms/rain.s', import.meta.url), 'utf8')).bytes

test('any frame of the past can be gone back to, and is exactly what it was', () => {
  for (const jit of [false, true]) {
    const m = new Machine(profiles.xo)
    m.load(rain)
    const history = new History(m, jit ? new Recompiler(m) : new Interpreter(m), 30)
    const random = seeded(3), seen = [m.fingerprint()]
    let keys = 0
    for (let f = 0; f < 600; f++) {
      if (random() < 0.1) keys = [0, 1 << 4, 1 << 6, 1 << 9][Math.floor(random() * 4)]
      // now and then a single instruction, as a debugger steps, or a frame at another speed
      if (random() < 0.05) history.advance(keys, 1, false)
      else history.advance(keys, random() < 0.1 ? 37 : m.speed)
      seen.push(m.fingerprint())
    }
    expect(new Set(seen).size).toBeGreaterThan(300)
    expect([history.start, history.end]).toEqual([0, 600])
    for (let n = 0; n < 60; n++) {
      const to = n < 4 ? [0, 600, 599, 30][n] : Math.floor(random() * 601)
      history.seek(to)
      expect(m.frame).toBe(to)
      expect(m.fingerprint(), `frame ${to}`).toBe(seen[to])
    }
  }
})

test('going on from the past starts a new future and forgets the old one', () => {
  const m = new Machine(profiles.xo)
  m.load(rain)
  const history = new History(m, new Recompiler(m), 30)
  for (let f = 0; f < 200; f++) history.advance(0)
  const stoodStill = m.fingerprint()
  history.seek(45)
  for (let f = 45; f < 200; f++) history.advance(1 << 6)
  expect(history.end).toBe(200)
  expect(m.fingerprint()).not.toBe(stoodStill)
  const moved = m.fingerprint()
  history.seek(100)
  history.seek(200)
  expect(m.fingerprint()).toBe(moved)
  history.seek(-5)
  expect(m.frame).toBe(0)
  history.seek(1e9)
  expect(m.frame).toBe(200)
})

test('old snapshots are forgotten when memory runs out, and what is left still works', () => {
  const m = new Machine(profiles.xo)
  m.load(rain)
  const history = new History(m, new Interpreter(m), 10, 400_000) // room for five snapshots
  const seen = new Map<number, number>()
  for (let f = 0; f < 300; f++) { seen.set(m.frame, m.fingerprint()); history.advance(f % 7 === 0 ? 1 << 4 : 0) }
  expect(history.start).toBeGreaterThan(200)
  expect(history.start).toBeLessThan(270)
  history.seek(0)
  expect(m.frame).toBe(history.start)
  for (const to of [history.start, history.start + 1, 289, 299]) {
    history.seek(to)
    expect(m.fingerprint()).toBe(seen.get(to))
  }
})

test('a program that has stopped stays stopped, and can be taken back to before it did', () => {
  const m = new Machine(profiles.xo)
  m.load(assemble('ld v0, 3\n ld dt, v0\nwait: ld v1, dt\n se v1, 0\n jp wait\n dw 0xffff').bytes)
  const history = new History(m, new Recompiler(m))
  for (let f = 0; f < 20; f++) history.advance(0)
  expect(m.halted).toContain('FFFF is not an instruction')
  expect(history.end).toBe(4)
  history.seek(2)
  expect([m.halted, m.frame, m.dt]).toEqual([null, 2, 1])
})
