// Demo data: a made-up lifter on an Upper / Lower split, generated with a fixed seed so it looks
// the same for everyone. Double progression with some misses, one stalled lift and one bad day,
// so every part of the app has something to show. Dates are relative to today.
import { TopSet } from './engine';
import { rangeFor, type Dataset, type Session } from './model';

type Ex = { id: string; name: string; w: number; r: number; step: number; bodyweight?: boolean };

const UPPER: Ex[] = [
  { id: 'bench', name: 'Bench Press (Barbell)', w: 70, r: 8, step: 2.5 },
  { id: 'pulldown', name: 'Lat Pulldown (Cable)', w: 55, r: 9, step: 5 },
  { id: 'ohp', name: 'Overhead Press (Barbell)', w: 40, r: 7, step: 2.5 },
  { id: 'row', name: 'Seated Cable Row', w: 60, r: 9, step: 5 },
  { id: 'lateral', name: 'Lateral Raise (Dumbbell)', w: 10, r: 10, step: 2 },
  { id: 'pushdown', name: 'Triceps Pushdown (Cable)', w: 25, r: 9, step: 2.5 },
  { id: 'curl', name: 'Bicep Curl (Dumbbell)', w: 12, r: 8, step: 2 },
];
const LOWER: Ex[] = [
  { id: 'squat', name: 'Squat (Barbell)', w: 90, r: 7, step: 2.5 },
  { id: 'rdl', name: 'Romanian Deadlift (Barbell)', w: 80, r: 7, step: 5 },
  { id: 'legpress', name: 'Leg Press (Machine)', w: 160, r: 9, step: 10 },
  { id: 'legcurl', name: 'Lying Leg Curl (Machine)', w: 40, r: 9, step: 5 },
  { id: 'calf', name: 'Standing Calf Raise (Machine)', w: 60, r: 10, step: 5 },
  { id: 'hlr', name: 'Hanging Leg Raise', w: 0, r: 12, step: 0, bodyweight: true },
];

// Small deterministic PRNG (mulberry32) so the demo is identical on every load.
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generate(now = Date.now()): Dataset {
  const rand = rng(20260116);
  const SESSIONS = 16;
  const gaps = [2, 2, 3]; // three sessions a week
  // Build dates backwards so the latest session was yesterday evening.
  const dates: string[] = [];
  let t = new Date(now);
  t.setDate(t.getDate() - 1);
  t.setHours(18, 15, 0, 0);
  for (let i = 0; i < SESSIONS; i++) {
    dates.unshift(t.toISOString());
    t = new Date(t.getTime() - gaps[i % 3] * 864e5);
  }

  const state = new Map([...UPPER, ...LOWER].map(e => [e.id, { w: e.w, r: e.r }]));
  const count = new Map<string, number>();
  const history: TopSet[] = [];
  const sessions: Session[] = [];
  const names = Object.fromEntries([...UPPER, ...LOWER].map(e => [e.id, e.name]));

  dates.forEach((date, i) => {
    const upper = i % 2 === (SESSIONS - 1) % 2; // the latest session is Upper
    const list = upper ? UPPER : LOWER;
    const lifts: TopSet[] = [];
    const lastOfKind = i >= SESSIONS - 2;
    for (const e of list) {
      if (e.bodyweight) continue;
      const { min, addAt } = rangeFor(e.name);
      const st = state.get(e.id)!;
      const n = (count.get(e.id) ?? 0) + 1;
      count.set(e.id, n);
      let { w, r } = st;
      // Scripted moments for the demo's last sessions.
      if (e.id === 'row' && i >= SESSIONS - 6) r = 10; // stalled at the same weight x reps
      if (e.id === 'legpress' && lastOfKind) r = Math.max(min, r - 3); // a bad day
      lifts.push({ exercise: e.id, date, weight: w, reps: r });
      // Plan the next session: double progression with realistic misses.
      if (r >= addAt) {
        w += e.step;
        r = Math.max(min, r - 2);
      } else {
        const x = rand();
        r += x < 0.45 ? 1 : x < 0.78 ? 0 : -1;
        r = Math.max(min - 1, r);
      }
      state.set(e.id, { w, r });
    }
    history.push(...lifts);
    sessions.push({
      id: `demo-${i}`,
      title: upper ? 'Upper' : 'Lower',
      date,
      routineId: upper ? 'demo-upper' : 'demo-lower',
      lifts,
      order: list.map(e => e.id),
      unrated: list.filter(e => e.bodyweight).map(e => e.name),
      notes: i === SESSIONS - 1 ? { ohp: 'Last rep was a grind' } : {},
    });
  });

  // Weight steps the lifter's gym offers (plates, stack pins), so "go up" picks a real weight.
  const ladders = Object.fromEntries([...UPPER, ...LOWER].map(e => [e.id, Array.from({ length: 12 }, (_, k) => e.w + k * e.step)]));
  return { unit: 'kg', names, sessions, history, ladders };
}

export const demoData: Dataset = generate();
export { generate as generateDemo };
