interface Point {
  x: number;
  y: number;
}

/** Frame times and click-to-move times for the test scene, from what is actually drawn. */
export class Readout {
  private frames: number[] = [];
  private answers: number[] = [];
  private last: { at: number; pos: Point | null } | null = null;
  private pending: { goal: Point; at: number } | null = null;

  /** An order was given. One still waiting is counted at the time it has waited so far. */
  order(goal: Point, now: number): void {
    if (this.pending) this.answered(now);
    this.pending = { goal, at: now };
  }

  /** Call once per drawn frame with the middle of the ordered units as drawn. */
  frame(now: number, pos: Point | null): void {
    if (this.last) this.frames = [...this.frames, now - this.last.at].slice(-120);
    const from = this.last?.pos;
    if (this.pending && pos && from) {
      const move = { x: pos.x - from.x, y: pos.y - from.y };
      const want = { x: this.pending.goal.x - from.x, y: this.pending.goal.y - from.y };
      // Within 60 degrees of the click counts as heading there.
      const size = Math.hypot(move.x, move.y) * Math.hypot(want.x, want.y);
      if (size > 0 && move.x * want.x + move.y * want.y > size / 2) this.answered(now);
    }
    this.last = { at: now, pos };
  }

  text(): string {
    return `Frame ${summary(this.frames)}\nClick to move ${summary(this.answers)}`;
  }

  private answered(now: number): void {
    this.answers = [...this.answers, now - this.pending!.at].slice(-20);
    this.pending = null;
  }
}

function summary(times: number[]): string {
  if (times.length === 0) return "–";
  const sorted = [...times].sort((a, b) => a - b);
  return `${Math.round(sorted[Math.floor((sorted.length - 1) / 2)]!)} ms, slowest ${Math.round(sorted.at(-1)!)}`;
}
