// Time travel. A machine fed the same keys does the same thing, so the past doesn't have to
// be stored: a snapshot now and then, and the keys of every frame, are enough to get back to
// any frame by running forward from the snapshot before it.

import { Core, frame } from './interp.js'
import { Machine, Snapshot } from './machine.js'

interface Step {
  keys: number
  instructions: number
  tick: boolean
}

export class History {
  private snapshots: { frame: number; state: Snapshot; bytes: number }[] = []
  private steps: Step[] = []
  /** the frame steps[0] belongs to */
  private base: number
  private bytes = 0
  /** the newest frame there is: the present, unless the machine has been sent back */
  end: number

  /**
   * @param every frames between snapshots: more is less memory and a slower way back
   * @param budget bytes of snapshots to keep; the oldest are forgotten first
   */
  constructor(readonly m: Machine, readonly core: Core, readonly every = 30, readonly budget = 32 << 20) {
    this.base = this.end = m.frame
    this.keep()
  }

  /** the oldest frame that can still be reached */
  get start(): number { return this.snapshots[0].frame }

  /** Runs one frame and remembers it. From a point in the past, this is where a new future starts. */
  advance(keys: number, instructions = this.m.speed, tick = true): void {
    const m = this.m
    if (m.halted !== null) return
    if (m.frame < this.end) {
      this.steps.length = m.frame - this.base
      while (this.snapshots[this.snapshots.length - 1].frame > m.frame) this.bytes -= this.snapshots.pop()!.bytes
    }
    if (m.frame - this.snapshots[this.snapshots.length - 1].frame >= this.every) this.keep()
    this.steps.push({ keys, instructions, tick })
    frame(m, this.core, keys, instructions, tick)
    this.end = m.frame
  }

  /** Puts the machine at the start of frame `to`, as near as the history reaches. */
  seek(to: number): void {
    const m = this.m
    to = Math.max(this.start, Math.min(this.end, Math.floor(to)))
    let k = this.snapshots.length - 1
    while (this.snapshots[k].frame > to) k--
    m.restore(this.snapshots[k].state)
    while (m.frame < to && m.halted === null) {
      const s = this.steps[m.frame - this.base]
      frame(m, this.core, s.keys, s.instructions, s.tick)
    }
  }

  private keep(): void {
    const state = this.m.snapshot()
    const bytes = state.mem.length + state.screen.length + 256
    this.snapshots.push({ frame: this.m.frame, state, bytes })
    this.bytes += bytes
    while (this.bytes > this.budget && this.snapshots.length > 2) this.bytes -= this.snapshots.shift()!.bytes
    const first = this.snapshots[0].frame
    this.steps.splice(0, first - this.base)
    this.base = first
  }
}
