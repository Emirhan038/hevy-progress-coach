import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTargets, loadDataset } from './live';
import { build } from './model';

type S = { type: string; weight_kg: number | null; reps: number | null };
const ex = (tid: string, title: string, sets: S[]) => ({ exercise_template_id: tid, title, notes: null, sets });
const work = (w: number, r: number): S[] => [
  { type: 'warmup', weight_kg: w / 2, reps: 10 },
  { type: 'normal', weight_kg: w, reps: r },
];
const workout = (id: string, start: string, exercises: ReturnType<typeof ex>[]) => ({ id, title: 'Workout B', routine_id: 'r1', start_time: start, exercises });

// Workouts use "+00:00", exercise history uses "Z": the adapter must treat them as the same instant.
const w3 = workout('w3', '2026-12-20T17:00:00+00:00', [
  ex('PRESS', 'Leg Press (Machine)', work(175, 7)),
  ex('NEW', 'Brand new', work(20, 10)),
  ex('PULL', 'Pull Up', [{ type: 'normal', weight_kg: null, reps: 10 }]),
]);
const w2 = workout('w2', '2026-12-18T17:00:00+00:00', [ex('PRESS', 'Leg Press (Machine)', work(170, 8))]);
const w1 = workout('w1', '2026-12-14T17:00:00+00:00', [ex('PRESS', 'Leg Press (Machine)', work(170, 7))]);
const hist = (wk: ReturnType<typeof workout>, tid: string) =>
  wk.exercises
    .filter(e => e.exercise_template_id === tid)
    .flatMap(e =>
      e.sets.map(s => ({
        workout_start_time: new Date(wk.start_time).toISOString(),
        weight_kg: s.weight_kg,
        reps: s.reps,
        set_type: s.type,
      })),
    );

function mockFetch(routes: Record<string, unknown>, calls: { url: string; init?: RequestInit }[] = []) {
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const path = new URL(url, 'http://x').searchParams.get('path')!;
    if (init?.method === 'PUT') return new Response('{}', { status: 200 });
    if (!(path in routes)) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(routes[path]), { status: 200 });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('loading from Hevy', () => {
  it('scores the latest workout against history, with mixed date formats', async () => {
    mockFetch({
      '/v1/workouts': { workouts: [w1, w3, w2] }, // unsorted on purpose
      '/v1/user/info': { data: { weight_unit: 'lbs' } },
      '/v1/exercise_history/PRESS': { exercise_history: [...hist(w1, 'PRESS'), ...hist(w2, 'PRESS'), ...hist(w3, 'PRESS')] },
      '/v1/exercise_history/NEW': { exercise_history: hist(w3, 'NEW') },
      '/v1/exercise_history/PULL': { exercise_history: hist(w3, 'PULL') },
    });
    const data = await loadDataset();
    expect(data.sessions.map(s => s.id)).toEqual(['w1', 'w2', 'w3']);
    expect(data.unit).toBe('lbs');
    const m = build(data, { goal: 'cut', checkin: () => ({ sleep: false, off: false }) });
    const { result } = m.latest;
    // 175x7 = 210.0 vs best 170x8 = 211.03 (-0.49%) -> 9 (bonus capped). Today is not its own history.
    expect(result.lifts).toHaveLength(1);
    expect(result.lifts[0].points).toBe(9);
    expect(result.newLifts.map(l => l.exercise)).toEqual(['NEW']);
    expect(m.latest.session.unrated).toEqual(['Pull Up']);
    expect(m.advice.find(a => a.id === 'PRESS')).toMatchObject({ target: { weight: 175, reps: 8 }, pr: true });
    expect(m.series.map(x => x.score)).toEqual([null, 100, 90]);
  });

  it('falls back to kg when the profile cannot be read', async () => {
    mockFetch({ '/v1/workouts': { workouts: [w2] }, '/v1/exercise_history/PRESS': { exercise_history: hist(w2, 'PRESS') } });
    expect((await loadDataset()).unit).toBe('kg');
  });
});

describe('saving targets', () => {
  const routine = {
    routine: {
      id: 'r1',
      title: 'Workout B',
      notes: null,
      exercises: [
        {
          exercise_template_id: 'PRESS', superset_id: null, rest_seconds: 120, notes: 'tempo',
          sets: [
            { type: 'warmup', weight_kg: 80, reps: 10 },
            { type: 'normal', weight_kg: 170, reps: 8, rep_range: { start: 7, end: 11 } },
            { type: 'dropset', weight_kg: 120, reps: 10 },
          ],
        },
        { exercise_template_id: 'OTHER', superset_id: null, rest_seconds: 90, notes: null, sets: [{ type: 'normal', weight_kg: 50, reps: 10 }] },
      ],
    },
  };
  const target = (id: string) => ({ id, target: { weight: 175, reps: 8, rule: '8' } });

  it('writes targets in one PUT, keeps warm-ups and drop sets, reports missing exercises', async () => {
    const calls = mockFetch({ '/v1/routines/r1': routine });
    const result = await applyTargets('r1', [target('PRESS'), target('GONE')]);
    const puts = calls.filter(c => c.init?.method === 'PUT');
    expect(puts).toHaveLength(1);
    const [press, other] = JSON.parse(puts[0].init!.body as string).routine.exercises;
    expect(press.sets[0]).toMatchObject({ type: 'warmup', weight_kg: 80, reps: 10 });
    expect(press.sets[1]).toMatchObject({ type: 'normal', weight_kg: 175, reps: 8 });
    expect(press.sets[1].rep_range).toBeUndefined();
    expect(press.sets[2]).toMatchObject({ type: 'dropset', weight_kg: 120, reps: 10 });
    expect(press).toMatchObject({ rest_seconds: 120, notes: 'tempo' });
    expect(other.sets[0]).toMatchObject({ weight_kg: 50, reps: 10 });
    expect(result).toMatchObject({ saved: ['PRESS'], missing: ['GONE'] });
  });

  it('undo puts the routine back exactly as it was', async () => {
    const calls = mockFetch({ '/v1/routines/r1': routine });
    const { undo } = await applyTargets('r1', [target('PRESS')]);
    await undo();
    const last = JSON.parse(calls.filter(c => c.init?.method === 'PUT').at(-1)!.init!.body as string);
    expect(last.routine.exercises[0].sets[1]).toMatchObject({ weight_kg: 170, reps: 8, rep_range: { start: 7, end: 11 } });
  });

  it('does not call PUT when none of the targets are in the routine', async () => {
    const calls = mockFetch({ '/v1/routines/r1': routine });
    expect(await applyTargets('r1', [target('GONE')])).toMatchObject({ saved: [], missing: ['GONE'] });
    expect(calls.some(c => c.init?.method === 'PUT')).toBe(false);
  });
});
