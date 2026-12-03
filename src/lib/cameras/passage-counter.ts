import type { Box } from './vehicle-vision';

export const COUNT_LINE = 0.5;
type Sample = { box: Box; side: number; counted: boolean };
const sideOf = (b: Box) => {
  const offset = b.y + b.h / 2 - COUNT_LINE;
  return Math.abs(offset) <= .015 ? 0 : Math.sign(offset);
};

// Short-lived, one-camera associations only. Ambiguous matches start fresh:
// in busy lanes a missed passage is preferable to a fabricated one.
export class PassageCounter {
  private last: Sample[] = [];
  private lastAt = -Infinity;
  private up = 0;
  private down = 0;

  breakSequence() { this.last = []; this.lastAt = -Infinity; }

  observe(boxes: Box[], at: number) {
    const previous = at > this.lastAt && at - this.lastAt < 2400 ? this.last : [];
    const candidates = boxes.map(b => previous.flatMap(({ box: a }, index) => {
      const dx = Math.abs((b.x + b.w / 2) - (a.x + a.w / 2)), dy = Math.abs((b.y + b.h / 2) - (a.y + a.h / 2));
      const ratio = (b.w * b.h) / (a.w * a.h);
      return ratio > .45 && ratio < 2.2 && dx < Math.min(.09, Math.max(.025, a.w * .9))
        && dy < Math.min(.16, Math.max(.035, a.h * 1.4)) ? [index] : [];
    }));
    const uses = new Map<number, number>();
    for (const options of candidates) for (const i of options) uses.set(i, (uses.get(i) ?? 0) + 1);
    this.last = boxes.map((box, i) => {
      const [index] = candidates[i], p = candidates[i].length === 1 && uses.get(index) === 1 ? previous[index] : undefined;
      const side = sideOf(box);
      const crossed = !!p && !p.counted && side !== 0 && p.side !== 0 && side !== p.side;
      if (crossed) { if (side < 0) this.up++; else this.down++; }
      return { box, side: side || p?.side || 0, counted: crossed || !!p?.counted };
    });
    this.lastAt = at;
    return { up: this.up, down: this.down };
  }
}
