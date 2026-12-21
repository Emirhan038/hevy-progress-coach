// Turns a user's recent workouts into everything the screen shows:
// a score for each session, the recovery bar, insights, and next-session targets per routine.
import {
  e1rm,
  Flags,
  Goal,
  KG_STEPS,
  LB_STEPS,
  nextTarget,
  Range,
  RATE_TARGET,
  recovery,
  scoreSession,
  strengthRate,
  Target,
  TopSet,
  Zone,
} from './engine';

// Rules 3.1 rep ranges by exercise group, matched on the exercise name.
export function rangeFor(name: string): Range {
  const n = name.toLowerCase();
  if (/lateral raise/.test(n)) return { min: 8, addAt: 12 };
  if (/leg extension|leg curl|abduction|adduction|crunch|calf/.test(n)) return { min: 8, addAt: 12 };
  return { min: 7, addAt: 11 }; // heavy compounds and arms
}

export type Session = {
  id: string;
  title: string;
  date: string; // ISO instant
  routineId: string | null;
  lifts: TopSet[]; // best set per weighted exercise
  order: string[]; // every exercise id in the order logged (weighted or not)
  unrated: string[]; // exercise names with no weight (bodyweight, cardio, timed)
  notes: Record<string, string>;
  hevyRecords?: Set<string>;
  fixedScore?: number; // demo only: a session shown with a known score
};

export type Dataset = {
  unit: 'kg' | 'lbs';
  names: Record<string, string>; // exercise id -> name
  sessions: Session[]; // chronological, oldest first
  history: TopSet[]; // every top set we know, all exercises, all time
  ladders?: Record<string, number[]>; // known weight steps (demo); default: weights logged in history
  flags?: Record<string, Flags>; // per exercise (demo stands in for what the AI reads from notes)
};

export type Checkin = { sleep: boolean; off: boolean };
export type Options = { goal: Goal; checkin: (sessionId: string) => Checkin; selected?: string; routine?: string };

export type Advice = { id: string; name: string; last: TopSet; target: Target; pr: boolean; best: number; note?: string };
export type RoutineChoice = { key: string; routineId: string | null; title: string; lastDate: string; exercises: string[] };
export type Plateau = { id: string; name: string; sessions: number; kind: 'stuck' | 'below' };

const prior = (all: TopSet[], date: string) => all.filter(t => t.date < date);
const historyOf = (all: TopSet[], id: string) => all.filter(h => h.exercise === id).sort((a, b) => a.date.localeCompare(b.date));

export function build(data: Dataset, opt: Options) {
  const { goal } = opt;
  const rateTarget = RATE_TARGET[goal];

  // 1. Score every session against what came before it, oldest first, so the recovery bar
  //    for session i only sees scores up to i.
  const scores: number[] = [];
  const series = data.sessions.map(s => {
    const before = prior(data.history, s.date);
    const result = scoreSession(s.lifts, before, s.hevyRecords, goal);
    const score = s.fixedScore ?? result.score ?? null;
    if (score != null) scores.push(score);
    const rate = strengthRate(s.lifts, before);
    const behindRate = goal === 'bulk' && rate != null && rate < rateTarget;
    const c = opt.checkin(s.id);
    const rec = scores.length ? recovery([...scores], c.sleep, c.off, behindRate) : null;
    return { session: s, result, score, rate, rec };
  });

  const latest = series[series.length - 1];
  const selected = series.find(x => x.session.id === opt.selected) ?? latest;
  const zone: Zone = latest?.rec?.zone ?? 'green';

  // 2. Routines the user trains; the first is the one coming up next.
  const routines = routineChoices(data.sessions);
  const routine = routines.find(r => r.key === opt.routine) ?? routines[0];

  // 3. Targets for every exercise of that routine, from each exercise's whole history
  //    (routines share lifts, so the latest performance counts whichever day it was).
  // Only the note from the session the latest set came from: an old note would mislead.
  const noteFrom = (id: string, date: string) => data.sessions.find(s => s.date === date)?.notes[id];
  const steps = data.unit === 'lbs' ? LB_STEPS : KG_STEPS;
  const advice: Advice[] = (routine?.exercises ?? []).flatMap(id => {
    const hist = historyOf(data.history, id);
    if (!hist.length) return [];
    const name = data.names[id] ?? id;
    const ladder = data.ladders?.[id] ?? hist.map(h => h.weight);
    const target = nextTarget(hist, ladder, rangeFor(name), zone, data.flags?.[id], steps);
    const best = Math.max(...hist.map(h => e1rm(h.weight, h.reps)));
    return [{ id, name, last: hist[hist.length - 1], target, best, note: noteFrom(id, hist[hist.length - 1].date), pr: e1rm(target.weight, target.reps) > best + 0.05 }];
  });

  // 4. Plateaus: same weight x reps 3+ sessions running, or 3%+ under the best for 3+ sessions.
  const plateaus: Plateau[] = [];
  for (const id of new Set(data.history.map(h => h.exercise))) {
    const hist = historyOf(data.history, id);
    if (hist.length < 3) continue;
    const last = hist[hist.length - 1];
    let stuck = 1;
    for (let i = hist.length - 2; i >= 0 && hist[i].weight === last.weight && hist[i].reps === last.reps; i--) stuck++;
    let below = 0;
    for (let i = hist.length - 1; i > 0; i--) {
      const best = Math.max(...hist.slice(0, i).map(h => e1rm(h.weight, h.reps)));
      if (e1rm(hist[i].weight, hist[i].reps) / best - 1 <= -0.03) below++;
      else break;
    }
    const name = data.names[id] ?? id;
    if (stuck >= 3) plateaus.push({ id, name, sessions: stuck, kind: 'stuck' });
    else if (below >= 3) plateaus.push({ id, name, sessions: below, kind: 'below' });
  }

  return { goal, rateTarget, series, selected, latest, zone, routines, routine, advice, plateaus };
}

export type Model = ReturnType<typeof build>;

export function routineChoices(sessions: Session[]): RoutineChoice[] {
  const keyOf = (s: Session) => s.routineId ?? `title:${s.title}`;
  const byKey = new Map<string, RoutineChoice>();
  for (const s of [...sessions].reverse()) {
    const key = keyOf(s);
    if (!byKey.has(key)) byKey.set(key, { key, routineId: s.routineId, title: s.title, lastDate: s.date, exercises: s.order });
  }
  const list = [...byKey.values()]; // most recent first
  if (list.length < 2) return list;
  // Guess what comes next: whatever followed the latest routine the last time it was done
  // (A/B or push/pull/legs rotations). Without that, the second most recent routine.
  const seq = sessions.map(keyOf);
  const latest = seq[seq.length - 1];
  let nextKey = list[1].key;
  for (let i = seq.length - 2; i >= 0; i--) {
    if (seq[i] === latest && seq[i + 1] !== latest) {
      nextKey = seq[i + 1];
      break;
    }
  }
  const next = byKey.get(nextKey)!;
  return [next, ...list.filter(r => r !== next)];
}
