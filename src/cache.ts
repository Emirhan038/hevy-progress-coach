// On-device copy of the lifter's history, so a returning visit costs 2 Hevy requests instead of one
// per exercise. Hevy's limit is per IP, and every user of the app shares the server's IP.
import type { TopSet } from './engine';

const KEY = 'hpc_history_v1';
export const MAX_AGE = 7 * 864e5; // after a week, reload everything (catches edits to old workouts)

type Stored = {
  user: string;
  savedAt: number;
  sets: Record<string, [date: string, weight: number, reps: number][]>;
};

export type HistoryCache = { savedAt: number; sets: Map<string, TopSet[]> };

export function readCache(user: string, now = Date.now()): HistoryCache | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as Stored;
    if (c.user !== user || !(now - c.savedAt < MAX_AGE) || now < c.savedAt) return null;
    const sets = new Map<string, TopSet[]>();
    for (const [exercise, rows] of Object.entries(c.sets))
      sets.set(exercise, rows.map(([date, weight, reps]) => ({ exercise, date, weight, reps })));
    return { savedAt: c.savedAt, sets };
  } catch {
    return null;
  }
}

export function writeCache(user: string, history: TopSet[], known: string[] = [], now = Date.now()) {
  const sets: Stored['sets'] = Object.fromEntries(known.map(id => [id, []]));
  for (const t of history) (sets[t.exercise] ??= []).push([t.date, t.weight, t.reps]);
  try {
    localStorage.setItem(KEY, JSON.stringify({ user, savedAt: now, sets } satisfies Stored));
  } catch {
    clearCache(); // storage full or blocked: just load from Hevy next time
  }
}

export function clearCache() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* storage blocked */
  }
}
