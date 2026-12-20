import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const cli = new URL('../dist/cli.js', import.meta.url).pathname
const rom = (name: string) => new URL(`../roms/${name}.s`, import.meta.url).pathname
const flicker = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' })

test('the command line assembles, disassembles and runs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'flicker-'))
  const out = join(dir, 'ball.ch8')
  expect(flicker('asm', rom('ball'), '-o', out).status).toBe(0)
  const bytes = readFileSync(out)
  expect(bytes.length).toBe(52)
  expect(flicker('asm', rom('ball')).stdout.replace(/\n/g, '')).toBe(bytes.toString('hex'))

  const listing = flicker('dis', out).stdout
  expect(listing.split('\n')[0]).toBe('        ld v0, 0x1E             ; 0200')
  const again = join(dir, 'again.s')
  writeFileSync(again, listing)
  expect(flicker('asm', again).stdout.replace(/\n/g, '')).toBe(bytes.toString('hex'))

  const primes = flicker('run', rom('primes'), '--frames', '400')
  expect(primes.stdout.split('\n').slice(13, 18)).toEqual([
    '                        #### #### #  #', '                        #  # #    #  #', '                        #  # #### ####',
    '                        #  #    #    #', '                        #### ####    #'])
  expect(flicker('run', out, '--profile', 'vip', '--frames', '3').stdout).toContain('##')
  expect(flicker('bench', rom('sort'), '--frames', '20').stdout).toMatch(/times as fast/)
})

test('the command line says what is wrong and exits with 1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'flicker-'))
  const bad = join(dir, 'bad.s'), huge = join(dir, 'huge.ch8'), wide = join(dir, 'wide.ch8')
  writeFileSync(bad, 'cls\n jp nowhere\n')
  writeFileSync(huge, new Uint8Array(70000))
  writeFileSync(wide, new Uint8Array(5000))
  const cases: [string[], string][] = [
    [[], 'usage:'],
    [['asm', join(dir, 'missing.s')], "can't read"],
    [['asm', bad], 'bad.s: line 2: nowhere is not defined'],
    [['run', huge], 'too large'],
    [['run', wide, '--profile', 'vip'], "doesn't fit"],
    [['run', rom('ball'), '--profile', 'gameboy'], 'profiles: vip, schip, xo'],
    [['run', rom('ball'), '--frames', 'many'], '--frames takes a whole number'],
    [['dance', rom('ball')], 'usage:'],
  ]
  for (const [args, message] of cases) {
    const result = flicker(...args)
    expect(result.status, args.join(' ')).toBe(1)
    expect(result.stderr, args.join(' ')).toContain(message)
  }
  const stopped = join(dir, 'stop.s')
  writeFileSync(stopped, 'ret\n')
  expect(flicker('run', stopped).stdout).toContain('stopped: a return with no call to return from, at 0200')
})
