import { describe, expect, it } from 'vitest';
import { generateDemo } from './demo';
import { build, Dataset, routineChoices, Session } from './model';

const sess = (id: string, title: string, day: number, lifts: [string, number, number][] = []): Session => {
  const date = new Date(Date.UTC(2026, 11, day, 18)).toISOString();
  return {
    id,
    title,
    date,
    routineId: `r-${title}`,
    lifts: lifts.map(([exercise, weight, reps]) => ({ exercise, date, weight, reps })),
    order: lifts.map(l => l[0]),
    unrated: [],
    notes: {},
  };
};
const none = () => ({ sleep: false, off: false });

describe('which routine comes next', () => {
  it('A/B rotation: after B comes A', () => {
    const r = routineChoices([sess('1', 'A', 1), sess('2', 'B', 3), sess('3', 'A', 5), sess('4', 'B', 7)]);
    expect(r.map(x => x.title)).toEqual(['A', 'B']);
  });
  it('push/pull/legs: after legs comes push', () => {
    const r = routineChoices(['Push', 'Pull', 'Legs', 'Push', 'Pull', 'Legs'].map((t, i) => sess(String(i), t, i + 1)));
    expect(r[0].title).toBe('Push');
  });
  it('an old one-off routine does not hijack the rotation', () => {
    const r = routineChoices([sess('0', 'Old', 1), sess('1', 'A', 5), sess('2', 'B', 7), sess('3', 'A', 9), sess('4', 'B', 11)]);
    expect(r[0].title).toBe('A');
  });
  it('a single routine is its own next', () => {
    expect(routineChoices([sess('1', 'Full', 1), sess('2', 'Full', 3)]).map(x => x.title)).toEqual(['Full']);
  });
});

describe('build', () => {
  // Bench is trained on both days: A's targets must use the latest bench set, logged on B.
  const data: Dataset = {
    unit: 'kg',
    names: { bench: 'Bench Press (Barbell)', squat: 'Squat (Barbell)' },
    sessions: [
      sess('1', 'A', 1, [['bench', 80, 8], ['squat', 100, 8]]),
      sess('2', 'B', 3, [['bench', 80, 9]]),
    ],
    history: [],
  };
  data.history = data.sessions.flatMap(s => s.lifts);

  it('targets the next routine from each lift’s latest set, whichever day it was', () => {
    const m = build(data, { goal: 'maintain', checkin: none });
    expect(m.routine?.title).toBe('A');
    expect(m.advice.find(a => a.id === 'bench')).toMatchObject({ last: { reps: 9 }, target: { weight: 80, reps: 10 } });
  });

  it('can show any earlier session', () => {
    const m = build(data, { goal: 'maintain', checkin: none, selected: '1' });
    expect(m.selected.session.id).toBe('1');
    expect(m.selected.score).toBeNull(); // nothing before it: a baseline
  });

  it('check-ins only change the session they belong to', () => {
    const a = build(data, { goal: 'maintain', checkin: id => ({ sleep: id === '2', off: false }) });
    expect(a.latest.rec!.value).toBe(b().latest.rec!.value - 10);
    function b() {
      return build(data, { goal: 'maintain', checkin: none });
    }
  });

  it('finds plateaus', () => {
    const flat: Dataset = {
      unit: 'kg',
      names: { row: 'Seated Cable Row' },
      sessions: [sess('1', 'A', 1, [['row', 60, 10]]), sess('2', 'A', 3, [['row', 60, 10]]), sess('3', 'A', 5, [['row', 60, 10]])],
      history: [],
    };
    flat.history = flat.sessions.flatMap(s => s.lifts);
    expect(build(flat, { goal: 'maintain', checkin: none }).plateaus).toEqual([{ id: 'row', name: 'Seated Cable Row', sessions: 3, kind: 'stuck' }]);
  });
});

describe('demo', () => {
  it('is the same on every load and shows every feature', () => {
    const now = Date.UTC(2026, 11, 21, 10);
    const a = generateDemo(now);
    expect(generateDemo(now)).toEqual(a);
    const m = build(a, { goal: 'maintain', checkin: none });
    expect(m.series).toHaveLength(16);
    expect(m.latest.score).toBeGreaterThan(60);
    expect(m.routine?.title).toBe('Lower');
    expect(m.advice.some(x => x.pr)).toBe(true);
    expect(m.plateaus.length).toBeGreaterThan(0);
    expect(m.latest.result.lifts.some(l => l.pct < -3)).toBe(true); // a dip to show
    expect(a.sessions.some(s => s.unrated.length)).toBe(true); // a bodyweight lift
    expect(JSON.stringify(a)).not.toMatch(/FB [AB]/); // a made-up lifter, not real sessions
  });
});

describe('notes next to a target', () => {
  it('only the note from the session the latest set came from', () => {
    const a = sess('1', 'A', 1, [['bench', 80, 8]]);
    a.notes = { bench: 'old note' };
    const b = sess('2', 'A', 3, [['bench', 80, 9]]);
    const data: Dataset = { unit: 'kg', names: { bench: 'Bench Press' }, sessions: [a, b], history: [...a.lifts, ...b.lifts] };
    expect(build(data, { goal: 'maintain', checkin: none }).advice[0].note).toBeUndefined();
    b.notes = { bench: 'felt strong' };
    expect(build(data, { goal: 'maintain', checkin: none }).advice[0].note).toBe('felt strong');
  });
});
