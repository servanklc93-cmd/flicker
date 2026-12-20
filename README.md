# flicker

[![tests](https://github.com/servanklc93-cmd/flicker/actions/workflows/tests.yml/badge.svg)](https://github.com/servanklc93-cmd/flicker/actions/workflows/tests.yml)

**Three CHIP-8 machines in TypeScript, with a recompiler that turns their programs into
JavaScript, an assembler, and a debugger that runs time backwards.**

**[Open it in the browser](https://servanklc93-cmd.github.io/flicker/)**: play a game, edit its
source next to it, and drag the slider to go back to before you lost.

CHIP-8 is a small virtual machine from 1977: 35 instructions, a 64 by 32 screen, sixteen keys.
It is the usual first emulator, and a first emulator runs one instruction at a time and stops
there. This one goes on:

- **Three machines**, not one. The original on the COSMAC VIP, the SUPER-CHIP of the HP 48
  calculators, and XO-CHIP with four colours, 64 KB and sampled sound. They disagree on what
  six instructions do, and each is right for the programs written for it.
- **A recompiler.** Programs are translated into JavaScript functions as they run, three to four
  times as fast as the interpreter, and checked against it on millions of random instructions.
- **An assembler and disassembler**, so every program here is source you can read and change.
- **A way back.** Every frame of the last minutes can be returned to, exactly.

No runtime dependencies, about 1,300 lines.

## Is it right?

The community's measure for CHIP-8 emulators is
[Timendus's test suite](https://github.com/Timendus/chip8-test-suite). The build fetches it
and runs it on both cores; every program has to end on the screen that means a pass.

| test | CHIP-8 | SUPER-CHIP | XO-CHIP |
|---|:-:|:-:|:-:|
| instructions (corax+) | ✓ | ✓ | ✓ |
| flags of every arithmetic instruction | ✓ | ✓ | ✓ |
| quirks, judged as that machine | ✓ | ✓ | ✓ |
| scrolling, low and high resolution | – | ✓ ✓ | ✓ ✓ |

A fourteenth run has to fail: XO-CHIP judged as if it were the 1977 machine gets three
crosses, which shows the checkmarks above are not just what the suite always draws.

The rest is checked against something that can't be wrong in the same way:

- **The recompiler against the interpreter.** Both run the same random programs with the same
  keys, and after every frame everything a program could observe must be equal: memory,
  registers, screen, timers. The programs jump into the middle of instructions, overflow the
  stack and write over their own code. The build runs 120,000 of them.
  Of fifteen bugs put into the recompiler on purpose, fourteen were found this way; the
  fifteenth only made it compile the same code twice.
- **The disassembler against the assembler.** All 65,536 possible instruction words, and
  random bytes of odd lengths, come back from text exactly as they went in.
- **Time travel against time.** A run of 600 frames records a fingerprint of the machine at
  each one. Going back to any of them must give that fingerprint again.
- **Broken code.** A mutation test breaks the source on purpose in 41 places, such as a
  flag written before its result or a snapshot that forgets a key. The tests catch all 41;
  nine of them only after tests were added for what had slipped through.

## The recompiler

The interpreter fetches two bytes, takes them apart and finds the right case, for every
instruction, every time. The recompiler does that once. From wherever the program is, it
follows each jump, call and skip it can see, and writes all the code it finds as one
JavaScript function:

```
loop:   add  v0, 1          case 0:
        se   v0, 60           if (c + 2 > budget) { m.pc = 512; return c; }
        jp   loop             v[0] += 1;
                              c += 2;
                              if (v[0] === 60) { b = 2; continue; } else { b = 1; continue; }
                            case 1:
                              if (c + 1 > budget) { m.pc = 516; return c; }
                              c += 1;
                              b = 0; continue;
```

A jump inside the function is `continue` in a loop around a `switch`, so a hot loop never
leaves it. V8 then compiles that JavaScript to machine code.

| program | interpreter | recompiler | |
|---|---:|---:|---:|
| `primes.s`, nothing but arithmetic | 202 | 777 | 3.9× |
| `sort.s`, memory and drawing too | 224 | 739 | 3.3× |

Millions of instructions a second, on one core of an Apple M3 with Node 24:
`node dist/cli.js bench roms/sort.s`. The honest footnote is that nothing needs this: the interpreter
is already thousands of times faster than any CHIP-8 program asks for. It is here because
it is the interesting part of emulation, and because it had to be made right.

What made it hard:

- **Programs rewrite themselves.** Every write to memory checks whether it landed on compiled
  code. If it did, that function is thrown away, even if it is the one running. A byte that
  keeps changing is given up on, and the instruction on it is interpreted from then on.
- **A frame is an exact number of instructions.** Both cores must stop at the same one, so a
  block only runs if all of it fits in what is left of the frame.
- **The first version was no faster.** It compiled one block at a time, and the cost of going
  back to the dispatcher after every jump ate all the gain: 211 against 220 million
  instructions a second. Putting whole regions into one function is what made the difference.

Only numbers from the program go into the generated code, never its bytes as text, so a
program can't smuggle JavaScript in.

## Going back in time

A machine given the same keys does the same thing. So the past doesn't have to be stored:
a snapshot every half second, and the keys of every frame, are enough. To go to frame 1,234
the debugger restores the snapshot at 1,230 and runs four frames. The random number
generator is part of the machine's state, so even the rain falls the same way twice.

A single step in the debugger is recorded as a frame of one instruction in which no time
passes, so stepping and rewinding mix freely. Run from a point in the past and a new future
starts there.

## The assembler

```
; A ball that bounces off the walls.
        ld   v0, 30             ; x
        ld   i, ball
loop:   drw  v0, v1, 4
        jp   loop
ball:   db   .##....., ####...., ####...., .##.....
```

Labels, constants that can be defined after they are used, arithmetic, `org`, and sprites
drawn in the source with dots and hashes. Mistakes come with their line:
`line 12: 256 doesn't fit: a byte goes from -128 to 255`. The five programs in
[`roms/`](roms) are written in it, by hand, for this project:

| | | machine |
|---|---|---|
| `rain.s` | a game: dodge what falls | CHIP-8 |
| `prism.s` | two discs, a third colour where they cross, a tune | XO-CHIP |
| `sort.s` | bubble sort you can watch | any |
| `primes.s` | counts primes by trial division | any |
| `ball.s` | a first program | any |

`rain` moves each drop with a single sprite that erases it and draws it two pixels lower,
because the 1977 machine can draw only one sprite per frame.

## The three machines

| | CHIP-8 (1977) | SUPER-CHIP (1991) | XO-CHIP (2014) |
|---|---|---|---|
| screen | 64 × 32 | also 128 × 64 | two bit planes: 4 colours |
| memory | 4 KB | 4 KB | 64 KB |
| a shift takes its value from | VY | VX | VY |
| saving registers moves I | yes | no | yes |
| sprites at the edge | are cut | are cut | wrap around |
| `BNNN` adds | V0 | the register named by the top digit | V0 |
| drawing waits for the next frame | yes | no | no |
| OR, AND, XOR clear VF | yes | no | no |

An instruction a machine doesn't have stops the program and says where:
`00FF is not an instruction on this machine, at 0200`.

## Use it

```bash
git clone https://github.com/servanklc93-cmd/flicker && cd flicker
npm install
node dist/cli.js run roms/primes.s            # runs without a window, prints the screen
node dist/cli.js asm roms/rain.s -o rain.ch8
node dist/cli.js dis rain.ch8
node dist/cli.js bench roms/sort.s
```

```js
import { Machine, Recompiler, History, assemble, frame, profiles } from 'flicker'

const m = new Machine(profiles.xo)
m.load(assemble(source).bytes)
const core = new Recompiler(m)
frame(m, core, 1 << 5)        // one sixtieth of a second with key 5 held
console.log(m.text())

const history = new History(m, core)
history.advance(0)
history.seek(history.end - 30) // half a second ago
```

Node 20 or newer.

## Safety

A ROM is input, and so is assembly source. A program can do anything to its own 64 KB and
nothing outside it: every address is masked, the stack is checked, and what the machine
can't do stops it with a message. The recompiler needs permission to make code from text
(`'unsafe-eval'` in the page's policy); what it makes is built from numbers only, and where
that permission is missing the interpreter runs everything. The assembler was fed 4,000
random sources and refused them all politely. The page loads nothing from other sites and
sends nothing anywhere: files you open are read in the page.

## Development

```bash
npm test                                  # about half a minute
FUZZ_CASES=40000 npx vitest run tests/jit.test.ts
npm run site -- --serve                   # the page on http://127.0.0.1:8315
```

## License

MIT. The test suite the build runs is Timendus's, under its own license, and isn't part of
this repository.
