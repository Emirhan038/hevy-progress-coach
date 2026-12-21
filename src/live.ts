// Loads the user's latest workout and history from Hevy through our /api/hevy proxy.
import { RawSet, Target, topSets } from './engine';
import type { Dataset, Session } from './model';
import { readCache, writeCache } from './cache';

type HevySet = { type: string; weight_kg: number | null; reps: number | null };
type HevyExercise = { exercise_template_id: string; title: string; notes: string | null; sets: HevySet[] };
export type Workout = { id: string; title: string; routine_id: string | null; start_time: string; exercises: HevyExercise[] };
type HistoryEntry = { workout_start_time: string; weight_kg: number | null; reps: number | null; set_type: string };

export class ApiError extends Error {
  constructor(public status: number, public path: string) {
    super(
      status === 401
        ? 'Your Hevy connection has ended. Connect again to continue.'
        : status === 429
          ? 'Hevy is busy right now (too many requests). Try again in a few minutes.'
          : status === 404
            ? 'Hevy couldn’t find that. It may have been deleted in the app.'
            : status === 403
              ? 'Hevy didn’t allow that. Disconnect and connect again to refresh the permissions.'
              : status >= 500
                ? 'Hevy didn’t answer properly. Try again in a minute.'
                : `Hevy returned an error (${status}).`,
    );
  }
}

async function api<T>(path: string, params: Record<string, string> = {}, init?: RequestInit): Promise<T> {
  const q = new URLSearchParams({ path, ...params });
  let res: Response;
  try {
    res = await fetch(`/api/hevy?${q}`, init);
  } catch {
    throw new Error("Couldn't reach the server. Check your connection and try again.");
  }
  if (!res.ok) throw new ApiError(res.status, path);
  return res.json();
}

export async function me(): Promise<{ connected: boolean; username?: string; expired?: boolean }> {
  try {
    const res = await fetch('/api/me', { cache: 'no-store' });
    if (!res.ok) return { connected: false };
    return await res.json();
  } catch {
    return { connected: false }; // static preview without the API
  }
}

/** Hevy mixes "+00:00" and "Z" offsets; compare instants, not strings. */
const iso = (d: string) => new Date(d).toISOString();

const toRaw = (exercise: string, date: string, s: { weight_kg: number | null; reps: number | null; type: string }): RawSet => ({
  exercise,
  date: iso(date),
  weight: s.weight_kg as number,
  reps: s.reps ?? 0,
  type: s.type,
});

// Hevy's own PR flag is not in the API. Its 1RM formula favours heavy, low-rep sets,
// so Epley stands in for it (rules 1.6).
const epley = (w: number, r: number) => w * (1 + r / 30);

async function weightUnit(): Promise<'kg' | 'lbs'> {
  try {
    const r = await api<{ data?: { weight_unit?: string }; weight_unit?: string }>('/v1/user/info');
    return (r.data?.weight_unit ?? r.weight_unit) === 'lbs' ? 'lbs' : 'kg';
  } catch {
    return 'kg';
  }
}

// Assisted machines log the assistance as the weight, so more weight means an easier set.
const ASSISTED = /assist/i;

/** Run fn over items, at most `limit` at a time (Hevy's limit is per IP; don't burst). */
async function pool<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export type Progress = (done: number, total: number) => void;

/**
 * The latest 10 workouts plus all-time history for every exercise in them.
 * With a fresh on-device copy (src/cache.ts), only exercises it doesn't know cost a request:
 * everything before the oldest of these 10 workouts comes from the copy, the rest from the workouts.
 */
export async function loadDataset(user = '', onProgress: Progress = () => {}): Promise<Dataset> {
  const [{ workouts }, unit] = await Promise.all([
    api<{ workouts: Workout[] }>('/v1/workouts', { page: '1', pageSize: '10' }),
    weightUnit(),
  ]);
  if (!workouts.length) throw new EmptyAccount();
  workouts.sort((a, b) => iso(a.start_time).localeCompare(iso(b.start_time))); // oldest first
  const oldest = iso(workouts[0].start_time);

  const names: Record<string, string> = {};
  for (const w of workouts) for (const e of w.exercises) names[e.exercise_template_id] = e.title;
  const skip = new Set(Object.keys(names).filter(id => ASSISTED.test(names[id])));
  const recent = topSets(
    workouts.flatMap(w =>
      w.exercises.filter(e => !skip.has(e.exercise_template_id)).flatMap(e => e.sets.map(s => toRaw(e.exercise_template_id, w.start_time, s))),
    ),
  );

  const cache = user ? readCache(user) : null;
  const usable = cache && new Date(cache.savedAt).toISOString() >= oldest ? cache : null;
  // Only exercises with a weighted set in these workouts can be rated or get a target.
  const ids = [...new Set(recent.map(t => t.exercise))];
  const missing = ids.filter(id => !usable?.sets.has(id));
  let done = 0;
  onProgress(0, missing.length);
  const fetched = await pool(missing, 6, id =>
    api<{ exercise_history: HistoryEntry[] }>(`/v1/exercise_history/${id}`).then(r => {
      onProgress(++done, missing.length);
      return r.exercise_history.map(h => toRaw(id, h.workout_start_time, { ...h, type: h.set_type }));
    }),
  );
  const history = [
    ...topSets(fetched.flat()),
    ...ids.filter(id => !missing.includes(id)).flatMap(id => [
      ...usable!.sets.get(id)!.filter(t => t.date < oldest),
      ...recent.filter(t => t.exercise === id),
    ]),
  ];
  if (user) writeCache(user, history, ids);

  const sessions: Session[] = workouts.map(w => {
    const date = iso(w.start_time);
    const lifts = recent.filter(t => t.date === date);
    const before = history.filter(h => h.date < date);
    const notes: Record<string, string> = {};
    for (const e of w.exercises) if (e.notes?.trim()) notes[e.exercise_template_id] = e.notes.trim();
    const hevyRecords = new Set(
      lifts
        .filter(t => {
          const p = before.filter(h => h.exercise === t.exercise);
          return p.length && epley(t.weight, t.reps) > Math.max(...p.map(h => epley(h.weight, h.reps)));
        })
        .map(t => t.exercise),
    );
    return {
      id: w.id,
      title: w.title?.trim() || 'Workout',
      date,
      routineId: w.routine_id,
      lifts,
      order: [...new Set(w.exercises.map(e => e.exercise_template_id))],
      unrated: [...new Set(w.exercises.filter(e => !lifts.some(t => t.exercise === e.exercise_template_id)).map(e => e.title))],
      notes,
      hevyRecords,
    };
  });

  return { unit, names, sessions, history };
}

export class EmptyAccount extends Error {
  constructor() {
    super('No workouts in your Hevy account yet. Log one in Hevy, then come back for your first rating.');
  }
}

type RoutineBody = { title: string; notes: string | null; exercises: any[] };
const WORKING = new Set(['normal', 'failure']);

/** The PUT body Hevy accepts: only the writable fields of a routine. */
function toBody(routine: RoutineBody, targets: Map<string, Target> = new Map()) {
  return {
    routine: {
      title: routine.title,
      notes: routine.notes ?? null,
      exercises: routine.exercises.map(e => {
        const t = targets.get(e.exercise_template_id);
        return {
          exercise_template_id: e.exercise_template_id,
          superset_id: e.superset_id ?? null,
          rest_seconds: e.rest_seconds ?? null,
          notes: e.notes ?? null,
          sets: e.sets.map((s: any) => {
            const hit = t && WORKING.has(s.type); // warm-ups and drop sets stay as they are
            return {
              type: s.type,
              weight_kg: hit ? Math.round(t!.weight * 100) / 100 : (s.weight_kg ?? null),
              reps: hit ? t!.reps : (s.reps ?? null),
              distance_meters: s.distance_meters ?? null,
              duration_seconds: s.duration_seconds ?? null,
              custom_metric: s.custom_metric ?? null,
              ...(!hit && s.rep_range ? { rep_range: s.rep_range } : {}),
            };
          }),
        };
      }),
    },
  };
}

async function put(routineId: string, body: unknown) {
  await api(`/v1/routines/${routineId}`, {}, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/**
 * Write accepted targets into the routine in one PUT (Hevy allows 20 routine updates per 5 min).
 * Returns what changed, which exercises the routine doesn't have, and an undo function.
 */
export async function applyTargets(routineId: string, accepted: { id: string; target: Target }[]) {
  const res = await api<{ routine?: RoutineBody } & RoutineBody>(`/v1/routines/${routineId}`);
  const routine = (res.routine ?? res) as RoutineBody;
  const inRoutine = new Set(routine.exercises.map(e => e.exercise_template_id));
  const usable = accepted.filter(a => inRoutine.has(a.id));
  const missing = accepted.filter(a => !inRoutine.has(a.id)).map(a => a.id);
  if (usable.length) await put(routineId, toBody(routine, new Map(usable.map(a => [a.id, a.target]))));
  const before = toBody(routine);
  return { saved: usable.map(a => a.id), missing, undo: () => put(routineId, before) };
}
