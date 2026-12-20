// The page: a machine, its program as text, and a slider over its past.

import { AssemblyError, Core, History, Interpreter, MAX_ROM, Machine, Recompiler, assemble, decode, disassemble, hex, profiles } from '../src/index.js'
import ball from '../roms/ball.s'
import primes from '../roms/primes.s'
import prism from '../roms/prism.s'
import rain from '../roms/rain.s'
import sort from '../roms/sort.s'

const programs: Record<string, { title: string; source: string; profile: string }> = {
  rain: { title: 'Rain: a game for the 1977 machine', source: rain, profile: 'vip' },
  prism: { title: 'Prism: four colours and a tune (XO-CHIP)', source: prism, profile: 'xo' },
  sort: { title: 'Sort: bubble sort you can watch', source: sort, profile: 'xo' },
  primes: { title: 'Primes: nothing but arithmetic', source: primes, profile: 'xo' },
  ball: { title: 'Ball: a first program', source: ball, profile: 'vip' },
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = $<HTMLCanvasElement>('screen'), context = canvas.getContext('2d')!
const timeline = $<HTMLInputElement>('timeline'), speed = $<HTMLInputElement>('speed')
const profile = $<HTMLSelectElement>('profile'), romPicker = $<HTMLSelectElement>('rom')
const fast = $<HTMLInputElement>('fast'), soft = $<HTMLInputElement>('soft'), sound = $<HTMLInputElement>('sound')
const source = $<HTMLTextAreaElement>('source'), file = $<HTMLInputElement>('file')

// Without permission to make code from text there is no recompiler; the interpreter does it all.
let canCompile = true
try { new Function('return 1') } catch { canCompile = false; fast.checked = false; fast.disabled = true }

let m = new Machine(profiles.vip)
let core: Core = new Interpreter(m)
let history = new History(m, core)
let rom: Uint8Array = new Uint8Array(0)
let lines = new Map<number, number>()
let running = false
let keys = 0

function fail(message: string): void {
  $('error').textContent = message
}

function makeCore(): Core {
  return fast.checked && canCompile ? new Recompiler(m) : new Interpreter(m)
}

/** Starts a program from the beginning on the chosen machine. */
function boot(bytes: Uint8Array, sourceLines = new Map<number, number>()): void {
  const chosen = profiles[profile.value]
  if (bytes.length > chosen.memory - 0x200) return fail(`The program is ${bytes.length} bytes: too large for this machine. Try XO-CHIP.`)
  fail('')
  rom = bytes
  lines = sourceLines
  m = new Machine(chosen)
  m.load(rom, crypto.getRandomValues(new Uint32Array(1))[0])
  core = makeCore()
  history = new History(m, core)
  speed.value = String(m.speed)
  glow.fill(0)
  running = true
  paint()
}

function build(): void {
  try {
    const result = assemble(source.value)
    boot(result.bytes, result.lines)
  } catch (error) {
    if (!(error instanceof AssemblyError)) throw error
    fail(`Line ${error.line}: ${error.reason}`)
    const before = source.value.split('\n').slice(0, error.line - 1).join('\n').length
    const start = error.line === 1 ? 0 : before + 1
    source.focus()
    source.setSelectionRange(start, start + source.value.split('\n')[error.line - 1].length)
  }
}

// The screen. A pixel that goes out fades instead: sprites are erased and drawn again all
// the time, and on a display that forgets at once that shows as flicker.
const palette = [[11, 14, 20], [255, 209, 102], [76, 201, 167], [239, 111, 108]]
const glow = new Float32Array(128 * 64), last = new Uint8Array(128 * 64)
let image = context.createImageData(64, 32)

function draw(): void {
  const w = m.width, h = m.height
  if (canvas.width !== w) {
    canvas.width = w; canvas.height = h
    image = context.createImageData(w, h)
    glow.fill(0)
  }
  const fade = soft.checked && running ? 0.5 : 0
  for (let p = 0; p < w * h; p++) {
    const on = m.screen[p]
    if (on !== 0) { glow[p] = 1; last[p] = on } else glow[p] = glow[p] * fade < 0.05 ? 0 : glow[p] * fade
    const colour = palette[last[p]], g = glow[p]
    for (let c = 0; c < 3; c++) image.data[4 * p + c] = palette[0][c] + (colour[c] - palette[0][c]) * g
    image.data[4 * p + 3] = 255
  }
  context.putImageData(image, 0, 0)
}

// The sound: XO-CHIP's 128 bits, or a plain square wave on the older machines.
let audio: AudioContext | null = null, gain: GainNode | null = null, voice: AudioBufferSourceNode | null = null, playing = ''
const square = Uint8Array.from({ length: 16 }, (_, k) => (k & 1 ? 255 : 0))

function sing(): void {
  if (!audio || !gain) return
  const on = sound.checked && running && m.st > 0
  gain.gain.value = on ? 0.05 : 0
  if (!on) return
  const custom = m.level >= 2 && m.pattern.some((b) => b !== 0)
  const pattern = custom ? m.pattern : square, pitch = custom ? m.pitch : 100
  const name = pattern.join() + ':' + pitch
  if (name === playing) return
  playing = name
  const rate = 4000 * 2 ** ((pitch - 64) / 48)
  const length = Math.max(2, Math.round((128 * audio.sampleRate) / rate))
  const buffer = audio.createBuffer(1, length, audio.sampleRate), samples = buffer.getChannelData(0)
  for (let k = 0; k < length; k++) {
    const bit = Math.floor((k * 128) / length)
    samples[k] = pattern[bit >> 3] & (0x80 >> (bit & 7)) ? 1 : -1
  }
  voice?.stop()
  voice = audio.createBufferSource()
  voice.buffer = buffer
  voice.loop = true
  voice.connect(gain)
  voice.start()
}

sound.addEventListener('change', () => {
  if (!sound.checked || audio) return
  audio = new AudioContext()
  gain = audio.createGain()
  gain.gain.value = 0
  gain.connect(audio.destination)
})

// What is going on inside.
function inside(): void {
  const v = [...m.v].map((value, k) => `V${hex(k, 1)} ${hex(value)}`)
  $('registers').textContent = [
    v.slice(0, 8).join('  '), v.slice(8).join('  '),
    `PC ${hex(m.pc, 4)}  I ${hex(m.i, 4)}  DT ${hex(m.dt)}  ST ${hex(m.st)}  stack ${[...m.stack.subarray(0, m.sp)].map((a) => hex(a, 4)).join(' ') || 'empty'}`,
  ].join('\n')
  const memory = m.mem.subarray(0, m.mask + 1), listing: string[] = []
  for (let at = m.pc, k = 0; k < 8 && at < memory.length; k++) {
    const line = decode(memory, at), from = lines.get(at)
    listing.push(`${k === 0 ? '▶' : ' '} ${hex(at, 4)}  ${line.text.padEnd(22)}${from ? `line ${from}` : ''}`)
    at += line.size
  }
  $('listing').textContent = listing.join('\n')
  const made = core instanceof Recompiler ? `recompiler: ${core.compiled} functions made, ${core.discarded} thrown away because the program rewrote itself` : 'interpreter'
  $('status').textContent = `${m.cycles.toLocaleString('en')} instructions so far · ${made}`
}

function paint(): void {
  draw()
  inside()
  timeline.min = String(history.start)
  timeline.max = String(history.end)
  timeline.value = String(m.frame)
  const behind = history.end - m.frame
  $('when').textContent = m.halted !== null ? `Stopped: ${m.halted}. Drag the slider to go back to before it did.`
    : behind > 0 ? `Frame ${m.frame}, ${(behind / 60).toFixed(1)} s in the past. Run from here and a new future starts.`
    : `Frame ${m.frame}. The slider reaches back ${((history.end - history.start) / 60).toFixed(0)} s.`
  $('play').textContent = running ? 'Pause' : 'Run'
}

// Sixty frames a second, whatever the display does.
let before = 0, owed = 0, painted = 0
function tick(now: number): void {
  requestAnimationFrame(tick)
  owed = Math.min(owed + (now - before), 100)
  before = now
  let ran = false
  while (owed >= 1000 / 60) {
    owed -= 1000 / 60
    if (running && m.halted === null) { history.advance(keys); ran = true }
  }
  if (m.halted !== null && running) { running = false; paint() }
  if (!ran) return
  draw()
  sing()
  if (now - painted > 100) { painted = now; paint() }
}
requestAnimationFrame((now) => { before = now; tick(now) })

function pause(): void {
  running = false
  sing()
}

$('play').addEventListener('click', () => { running = !running && m.halted === null; paint() })
$('step').addEventListener('click', () => { pause(); history.advance(keys, 1, false); paint() })
$('forward').addEventListener('click', () => { pause(); if (m.frame < history.end) history.seek(m.frame + 1); else history.advance(keys); paint() })
$('back').addEventListener('click', () => { pause(); history.seek(m.frame - 1); paint() })
$('reset').addEventListener('click', () => boot(rom, lines))
timeline.addEventListener('input', () => { pause(); history.seek(Number(timeline.value)); paint() })
soft.addEventListener('change', paint)
fast.addEventListener('change', () => { core = history.core = makeCore(); paint() })
speed.addEventListener('change', () => {
  const value = Math.max(1, Math.min(200000, Math.floor(Number(speed.value)) || m.profile.speed))
  speed.value = String(value)
  m.speed = value
})
profile.addEventListener('change', () => boot(rom, lines))
$('run').addEventListener('click', build)
romPicker.addEventListener('change', () => {
  const chosen = programs[romPicker.value]
  if (!chosen) return
  source.value = chosen.source
  profile.value = chosen.profile
  build()
})

// Files are read here in the page and go nowhere else.
$('open').addEventListener('click', () => file.click())
file.addEventListener('change', async () => {
  const picked = file.files?.[0]
  file.value = ''
  if (!picked) return
  const text = /\.(s|asm|txt)$/i.test(picked.name)
  if (picked.size > (text ? 4 << 20 : MAX_ROM)) return fail(`${picked.name} is too large to be a program for these machines.`)
  romPicker.value = ''
  if (text) {
    source.value = await picked.text()
    return build()
  }
  const bytes = new Uint8Array(await picked.arrayBuffer())
  if (/\.sc8$/i.test(picked.name)) profile.value = 'schip'
  if (/\.xo8$/i.test(picked.name) || bytes.length > 4096 - 0x200) profile.value = 'xo'
  source.value = disassemble(bytes)
  boot(bytes)
})
$('save').addEventListener('click', () => {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([rom.slice()], { type: 'application/octet-stream' }))
  link.download = `${romPicker.value || 'program'}.ch8`
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
})

// The keypad: 1 2 3 C / 4 5 6 D / 7 8 9 E / A 0 B F, on the keys 1234 QWER ASDF ZXCV.
const layout = [1, 2, 3, 0xc, 4, 5, 6, 0xd, 7, 8, 9, 0xe, 0xa, 0, 0xb, 0xf]
const letters = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyZ', 'KeyX', 'KeyC', 'KeyV']
const buttons = new Map<number, HTMLButtonElement>()
function press(key: number, down: boolean): void {
  keys = down ? keys | (1 << key) : keys & ~(1 << key)
  buttons.get(key)?.classList.toggle('down', down)
}
layout.forEach((key, at) => {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = hex(key, 1)
  const small = document.createElement('small')
  small.textContent = letters[at].replace(/Digit|Key/, '')
  button.append(small)
  button.addEventListener('pointerdown', (event) => { event.preventDefault(); press(key, true) })
  for (const end of ['pointerup', 'pointerleave', 'pointercancel']) button.addEventListener(end, () => press(key, false))
  buttons.set(key, button)
  $('keypad').append(button)
})
const typing = (target: EventTarget | null) => target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement || target instanceof HTMLSelectElement
addEventListener('keydown', (event) => {
  const at = letters.indexOf(event.code)
  if (at < 0 || typing(event.target) || event.ctrlKey || event.metaKey || event.altKey) return
  event.preventDefault()
  press(layout[at], true)
})
addEventListener('keyup', (event) => {
  const at = letters.indexOf(event.code)
  if (at >= 0) press(layout[at], false)
})
addEventListener('blur', () => layout.forEach((key) => press(key, false)))

for (const p of Object.values(profiles)) profile.add(new Option(p.title, p.name))
for (const [name, p] of Object.entries(programs)) romPicker.add(new Option(p.title, name))
romPicker.add(new Option('(your own)', ''))
romPicker.value = 'rain'
romPicker.dispatchEvent(new Event('change'))
