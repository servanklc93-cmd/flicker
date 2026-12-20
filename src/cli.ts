#!/usr/bin/env node
// flicker asm game.s -o game.ch8 | flicker dis game.ch8 | flicker run game.ch8 | flicker bench game.ch8

import { readFileSync, writeFileSync } from 'node:fs'
import { AssemblyError, assemble } from './asm.js'
import { disassemble } from './disasm.js'
import { Interpreter, frame } from './interp.js'
import { Recompiler } from './jit.js'
import { MAX_ROM, Machine, profiles } from './machine.js'

const usage = `usage:
  flicker asm <source> [-o <rom>]       assemble; without -o, print the bytes as hex
  flicker dis <rom>                     disassemble
  flicker run <rom or source> [--profile vip|schip|xo] [--frames 600] [--keys 4,5,…]
                                        run without a window and print the screen
  flicker bench <rom or source> [--profile …] [--frames 600]
                                        time the interpreter against the recompiler`

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

function program(path: string): Uint8Array {
  let data: Buffer
  try { data = readFileSync(path) } catch { fail(`can't read ${path}`) }
  if (!/\.(s|asm)$/i.test(path)) {
    if (data.length > MAX_ROM) fail(`${path} is too large to be a program for these machines`)
    return new Uint8Array(data)
  }
  try {
    return assemble(data.toString('utf8')).bytes
  } catch (error) {
    if (error instanceof AssemblyError) fail(`${path}: ${error.message}`)
    throw error
  }
}

const [command, file, ...rest] = process.argv.slice(2)
const option = (name: string) => { const at = rest.indexOf(name); return at >= 0 ? rest[at + 1] : undefined }
if (!command || !file || command === '--help') fail(usage)
const profile = profiles[option('--profile') ?? 'xo'] ?? fail(`profiles: ${Object.keys(profiles).join(', ')}`)
const frames = Number(option('--frames') ?? 600)
if (!Number.isInteger(frames) || frames < 0 || frames > 1e7) fail('--frames takes a whole number')

if (command === 'asm') {
  const bytes = program(file), out = option('-o')
  if (out) writeFileSync(out, bytes)
  else console.log(Buffer.from(bytes).toString('hex').replace(/(.{32})/g, '$1\n').trim())
} else if (command === 'dis') {
  process.stdout.write(disassemble(program(file)))
} else if (command === 'run' || command === 'bench') {
  const rom = program(file)
  if (rom.length > profile.memory - 0x200) fail(`the program doesn't fit in this machine's memory`)
  const keys = (option('--keys') ?? '').split(',').filter(Boolean).reduce((mask, k) => mask | (1 << (parseInt(k, 16) & 15)), 0)
  const time = (fast: boolean) => {
    const m = new Machine(profile)
    m.load(rom)
    if (command === 'bench') m.speed = 100000
    const core = fast ? new Recompiler(m) : new Interpreter(m)
    const start = performance.now()
    for (let f = 0; f < frames && m.halted === null; f++) frame(m, core, keys)
    return { m, seconds: (performance.now() - start) / 1000 }
  }
  if (command === 'run') {
    const { m } = time(true)
    console.log(m.text())
    if (m.halted) console.log(`stopped: ${m.halted}`)
  } else {
    time(true)
    const slow = time(false), fast = time(true)
    if (slow.m.fingerprint() !== fast.m.fingerprint()) fail('the two cores disagree: that is a bug')
    const rate = (r: { m: Machine; seconds: number }) => `${(r.m.cycles / r.seconds / 1e6).toFixed(0)} million instructions a second`
    console.log(`interpreter  ${rate(slow)}\nrecompiler   ${rate(fast)}\n${(slow.seconds / fast.seconds).toFixed(1)} times as fast`)
  }
} else fail(usage)
