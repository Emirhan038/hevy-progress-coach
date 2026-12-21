import { describe, expect, it } from 'vitest';
import { band, e1rm, LB_STEPS, nextTarget, points, prReps, recovery, scoreLift, strengthRate, summarize, TopSet } from './engine';

const set = (date: string, weight: number, reps: number, exercise = 'x'): TopSet => ({ exercise, date, weight, reps });
const hist = (...s: [number, number][]) => s.map(([w, r], i) => set(`2026-12-${String(i + 1).padStart(2, '0')}`, w, r));

describe('scoring rules', () => {
  it('Brzycki 125x10', () => expect(e1rm(125, 10)).toBeCloseTo(166.67, 2));
  it('band edges', () => {
    expect(band(-1.5)).toBe(9);
    expect(band(-3.0)).toBe(7);
  });
  it('crunch -3.01% -> 5', () => expect(points(e1rm(88.3, 10), 121.39, 88.3, 88.3).points).toBe(5));
  it('tie OHE 70x9 vs 90.00 -> 9, not PR', () => {
    const r = points(e1rm(70, 9), 90, 70, 75);
    expect(r.points).toBe(9);
    expect(r.pr).toBe(false);
  });
  it('bonus hack 170x7 after 152.5 -> 7', () => expect(points(e1rm(170, 7), 211.15, 170, 152.5).points).toBe(7));
  it('bonus cap incline 127.5x9 after 125 -> 9', () => expect(points(e1rm(127.5, 9), e1rm(125, 10), 127.5, 125).points).toBe(9));
  it('Hevy rule hit 170x8 -> 10', () => expect(points(e1rm(170, 8), 211.15, 170, 152.5, true).points).toBe(10));
  it('Hevy rule miss 175x7 -> 9', () => expect(points(e1rm(175, 7), 211.15, 175, 170, true).points).toBe(9));
  it('new exercise is not scored', () => expect(scoreLift(set('2026-12-20', 50, 8), [])).toBeNull());

  it('a 13-lift session -> 82, tiles 4/5/1/3', () => {
    // [weight, reps, best before, previous weight] per lift
    const rows: [number, number, number, number][] = [
      [175, 7, 211.15, 170], [102.5, 10, 133.33, 97.5], [95.3, 8, 120.99, 95.3], [107.3, 11, 148.24, 109.3],
      [127.5, 9, 166.67, 125], [66.3, 7, 84.41, 64], [14.75, 8, 18.96, 14.75], [130, 10, 173.08, 125],
      [70, 9, 90.0, 75], [24, 6, 27.31, 22], [88.3, 10, 121.39, 88.3], [34, 11, 47.08, 34], [65, 8, 80.69, 65],
    ];
    const s = summarize(rows.map(([w, r, b, p]) => points(e1rm(w, r), b, w, p)))!;
    expect(s.score).toBe(82);
    expect(s.label).toBe('Strong session');
    expect(s.tiles).toEqual({ pr: 4, nine: 5, smallDip: 1, biggerDip: 3 });
  });
});

describe('recovery bar', () => {
  it('84,84,82,78 -> 71 green', () => expect(recovery([84, 84, 82, 78])).toMatchObject({ value: 71, zone: 'green' }));
  it('84,78,82 -> 81 green', () => expect(recovery([84, 78, 82])).toMatchObject({ value: 81, zone: 'green' }));
});

describe('next-session rules', () => {
  const arms = { min: 7, addAt: 11 };
  const compound = { min: 7, addAt: 11 };
  const lateral = { min: 8, addAt: 12 };
  it('OHE 75x7 four times -> 70, rule 6 x4', () => {
    const t = nextTarget(hist([75, 7], [75, 7], [75, 7], [75, 7]), [70, 75], arms, 'green');
    expect(t).toMatchObject({ weight: 70, rule: expect.stringMatching(/^6 stall x4/) });
  });
  it('pushdown 34x11 three times -> next rung, rule 6 x3', () => {
    const t = nextTarget(hist([34, 11], [34, 11], [34, 11]), [30, 34, 36.3], arms, 'green');
    expect(t).toMatchObject({ weight: 36.3, rule: expect.stringMatching(/^6 stall x3/) });
  });
  it('incline 125x10 then 127.5x9 -> 127.5x10, rule 8', () => {
    expect(nextTarget(hist([125, 10], [127.5, 9]), [125, 127.5], compound, 'green'))
      .toMatchObject({ weight: 127.5, reps: 10, rule: expect.stringMatching(/^8/) });
  });
  it('hack 170x8 then 175x7 -> 175x8, rule 8', () => {
    expect(nextTarget(hist([170, 8], [175, 7]), [170, 175], compound, 'green'))
      .toMatchObject({ weight: 175, reps: 8, rule: expect.stringMatching(/^8/) });
  });
  it('lateral 14.75x9 then 15.8x6 way too heavy -> 14.75x10, rule 4', () => {
    expect(nextTarget(hist([14.75, 9], [15.8, 6]), [14.75, 15.8], lateral, 'green', { formBreak: true }))
      .toMatchObject({ weight: 14.75, reps: 10, rule: expect.stringMatching(/^4/) });
  });
  it('PR-rep targets from 3.3', () => {
    expect(prReps(22, 27.87)).toBe(9);
    expect(prReps(127.5, 166.67)).toBe(10);
    expect(prReps(175, 211.15)).toBe(8);
  });
  it('yellow zone holds even with a stated plan', () => {
    expect(nextTarget(hist([24, 6]), [22, 24], arms, 'yellow', { plan: { weight: 22, reps: 9 } }))
      .toMatchObject({ weight: 24, reps: 6 });
  });
});

describe('goal', () => {
  it('bulk: holding scores 7, small dip 5, PR still 10', () => {
    expect(band(-1.0, 'bulk')).toBe(7);
    expect(band(-2.0, 'bulk')).toBe(5);
    expect(band(-9, 'bulk')).toBe(1);
    expect(points(e1rm(70, 10), 90, 70, 70, false, 'bulk').points).toBe(10);
  });
  it('maintain scores like cut', () => expect(band(-1.0, 'maintain')).toBe(9));
  it('bulk: weight bonus adds 2 on the lower band (-1.64% -> 5 + 2)', () =>
    expect(points(e1rm(127.5, 9), e1rm(125, 10), 127.5, 125, false, 'bulk').points).toBe(7));
  it('strength rate compares with the best from 4+ weeks ago', () => {
    const history = [set('2026-11-01', 100, 10), set('2026-12-15', 120, 10)];
    expect(strengthRate([set('2026-12-20', 102, 10)], history)).toBeCloseTo(2, 5);
    expect(strengthRate([set('2026-12-20', 102, 10)], [set('2026-12-15', 100, 10)])).toBeNull();
  });
  it('recovery takes 10 off when a bulk is behind its rate', () =>
    expect(recovery([84, 78, 82], false, false, true)).toMatchObject({ value: 71 }));
});

describe('weight steps without history to go on', () => {
  const at = (w: number, r: number, d: number): TopSet => ({ exercise: 'x', date: `2026-12-${String(d).padStart(2, '0')}`, weight: w, reps: r });
  const range = { min: 7, addAt: 11 };
  it('kg: +2.5 kg at the top of the range', () =>
    expect(nextTarget([at(100, 10, 1), at(100, 11, 3)], [100], range, 'green').weight).toBe(102.5));
  it('lbs: +5 lb, so Hevy shows a real plate weight', () => {
    const lb = 225 * 0.45359237;
    const t = nextTarget([at(lb, 10, 1), at(lb, 11, 3)], [lb], range, 'green', {}, LB_STEPS);
    expect(t.weight / 0.45359237).toBeCloseTo(230, 6);
  });
});
