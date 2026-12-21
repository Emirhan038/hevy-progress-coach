// Deterministic workout rating + next-session advice.
// Implements "Workout Rating & AI Coach - Developer Spec" sections 1-3.

export type TopSet = {
  exercise: string; // Hevy exercise_template_id (identity: no name mapping, rules 2)
  date: string; // ISO start_time of the session
  weight: number; // kg
  reps: number;
};
export type RawSet = TopSet & { type: string };
export type Range = { min: number; addAt: number };
export type Zone = 'green' | 'yellow' | 'red';

const MAX_REPS = 30; // Brzycki breaks down near 37 reps 

export const e1rm = (w: number, r: number) => (w * 36) / (37 - Math.min(r, MAX_REPS));

/** Spec 1.1: best set per exercise per session; warm-ups and empty sets dropped. */
export function topSets(sets: RawSet[]): TopSet[] {
  const best = new Map<string, TopSet>();
  for (const s of sets) {
    // Bodyweight, cardio and timed sets (no weight) cannot have an e1RM: skip them.
    if (s.type === 'warmup' || !s.reps || s.reps <= 0 || s.weight == null || s.weight <= 0) continue;
    const k = s.exercise + '|' + s.date;
    const cur = best.get(k);
    if (!cur || e1rm(s.weight, s.reps) > e1rm(cur.weight, cur.reps)) {
      best.set(k, { exercise: s.exercise, date: s.date, weight: s.weight, reps: s.reps });
    }
  }
  return [...best.values()];
}

/**
 * What the lifter is doing. On a cut or at maintenance, holding a lift is the job (rules 1.9).
 * On a bulk, holding is not enough: only progress scores high.
 */
export type Goal = 'cut' | 'maintain' | 'bulk';
export const GOALS: Goal[] = ['cut', 'maintain', 'bulk'];

/** Expected change in strength (average e1RM vs the best from 4 weeks ago), in %. */
export const RATE_TARGET: Record<Goal, number> = { cut: -3, maintain: -1.5, bulk: 2 };

/** Rules 1.4: boundaries belong to the higher band. Bulk shifts every band down one step. */
export const band = (pct: number, goal: Goal = 'cut') => {
  const p = pct >= -1.5 ? 9 : pct >= -3 ? 7 : pct >= -5 ? 5 : pct >= -8 ? 3 : 1;
  return goal === 'bulk' ? Math.max(1, p - 2) : p;
};

/** Rules 1.4-1.6 on precomputed numbers. */
export function points(value: number, best: number, weight: number, prevWeight: number, hevyRecord = false, goal: Goal = 'cut') {
  const pct = (value / best - 1) * 100;
  if (value > best + 0.05 || (hevyRecord && pct > -0.1)) return { pct, points: 10, bonus: false, pr: true };
  let p = band(pct, goal);
  const bonus = weight > prevWeight;
  if (bonus) p = Math.min(9, p + 2);
  return { pct, points: p, bonus, pr: false };
}

export function scoreLift(today: TopSet, history: TopSet[], hevyRecord = false, goal: Goal = 'cut') {
  const prior = history
    .filter(h => h.exercise === today.exercise && h.date < today.date)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!prior.length) return null; // new exercise: not scored, becomes the baseline
  const best = Math.max(...prior.map(h => e1rm(h.weight, h.reps)));
  const last = prior[prior.length - 1];
  const value = e1rm(today.weight, today.reps);
  return { ...today, value, best, ...points(value, best, today.weight, last.weight, hevyRecord, goal) };
}

export type ScoredLift = NonNullable<ReturnType<typeof scoreLift>>;

export function summarize(scored: { points: number }[]) {
  if (!scored.length) return null; // only new exercises: no score this session
  const score = Math.round((scored.reduce((a, l) => a + l.points, 0) / scored.length) * 10);
  const label = score >= 75 ? 'Strong session' : score >= 60 ? 'Solid session' : 'Off day';
  const tiles = {
    pr: scored.filter(l => l.points === 10).length,
    nine: scored.filter(l => l.points === 9).length,
    smallDip: scored.filter(l => l.points === 7).length,
    biggerDip: scored.filter(l => l.points <= 5).length,
  };
  return { score, label, tiles };
}

export function scoreSession(lifts: TopSet[], history: TopSet[], hevyRecords: Set<string> = new Set(), goal: Goal = 'cut') {
  const scored = lifts
    .map(l => scoreLift(l, history, hevyRecords.has(l.exercise), goal))
    .filter((x): x is ScoredLift => x !== null);
  const newLifts = lifts.filter(l => !scored.some(s => s.exercise === l.exercise));
  return { ...summarize(scored), lifts: scored, newLifts };
}

/** Rules 1.8. scores: chronological session scores, today's last. */
export function recovery(scores: number[], badSleep = false, feltOff = false, behindRate = false) {
  const last3 = scores.slice(-3);
  let v = last3.reduce((a, b) => a + b, 0) / last3.length;
  let falls = 0;
  for (let i = scores.length - 1; i > 0 && scores[i] < scores[i - 1]; i--) falls++;
  if (falls >= 2) v -= 10;
  if (falls >= 3) v -= 10;
  if (badSleep) v -= 10;
  if (feltOff) v -= 10;
  if (behindRate) v -= 10; // strength not moving at the rate the goal expects
  const value = Math.max(0, Math.min(100, Math.round(v)));
  const zone: Zone = value >= 61 ? 'green' : value >= 31 ? 'yellow' : 'red';
  return { value, zone, falls };
}

/** Rules 3.3: reps needed at weight w to strictly beat best. */
export const prReps = (w: number, best: number) => Math.floor(37 - (36 * w) / (best + 0.05)) + 1;

export type Flags = {
  oneOffReason?: boolean;
  formBreak?: boolean;
  plan?: { weight: number; reps: number };
};

export type Target = { weight: number; reps: number; rule: string };

/** Rules 3.4. hist: this exercise only, chronological. ladder: the lifter's logged weights, any order. */
/** Weight steps when the lifter's own history has no rung to use: kg 2.5 up / 0.5 rounding; lbs 5 / 2.5 (in kg). */
export type Steps = { up: number; round: number };
export const KG_STEPS: Steps = { up: 2.5, round: 0.5 };
export const LB_STEPS: Steps = { up: 5 * 0.45359237, round: 2.5 * 0.45359237 };

export function nextTarget(hist: TopSet[], ladder: number[], range: Range, zone: Zone, flags: Flags = {}, steps: Steps = KG_STEPS): Target {
  const last = hist[hist.length - 1];
  const prev = hist[hist.length - 2];
  const rungs = [...new Set(ladder)].sort((a, b) => a - b);
  const snap = (w: number) => Math.round(w / steps.round) * steps.round;
  const up = (w: number) => rungs.find(x => x > w) ?? w + steps.up;
  const down = (w: number) => [...rungs].reverse().find(x => x < w) ?? snap(w * 0.96);
  // Rule 5 wants a 3-5% drop, not just the next rung down (which can be <1%).
  const drop = (w: number) => [...rungs].reverse().find(x => x <= w * 0.97) ?? snap(w * 0.96);
  const bestOf = (i: number) => Math.max(...hist.slice(0, i).map(h => e1rm(h.weight, h.reps)));
  const pctAt = (i: number) => (i > 0 ? (e1rm(hist[i].weight, hist[i].reps) / bestOf(i) - 1) * 100 : 0);
  const same = (a: TopSet, b: TopSet) => a.weight === b.weight && a.reps === b.reps;
  let stall = 1;
  for (let i = hist.length - 2; i >= 0 && same(hist[i], last); i--) stall++;
  const n = hist.length;
  const below = (th: number, k: number) => n > k && [...Array(k)].every((_, j) => pctAt(n - 1 - j) <= th);
  const justWentUp = !!prev && last.weight > prev.weight;

  // 1-2: recovery holds win over everything, including a stated plan.
  if (zone === 'red') return { weight: last.weight, reps: last.reps, rule: '2 red: hold + recovery week' };
  if (zone === 'yellow') return { weight: last.weight, reps: last.reps, rule: '1 yellow: hold' };
  // 3.6: a plan read from notes overrides the rule-based target.
  if (flags.plan) return { ...flags.plan, rule: '3.6 stated plan' };
  if (flags.oneOffReason) return { weight: last.weight, reps: last.reps + 1, rule: '3 one-off dip' };
  if (justWentUp && last.reps <= 6 && flags.formBreak)
    return { weight: prev.weight, reps: prev.reps + 1, rule: '4 too heavy: back a rung + pause/tempo' };
  if (below(-5, 2) || below(-3, 3))
    return { weight: drop(last.weight), reps: Math.min(range.addAt, last.reps + 2), rule: '5 below best: drop 3-5%, rebuild' };
  if (stall >= 4) return { weight: down(last.weight), reps: range.addAt - 1, rule: '6 stall x4: back a rung, top of range' };
  if (stall === 3) return { weight: up(last.weight), reps: Math.max(range.min, last.reps - 2), rule: '6 stall x3: go up' };
  if (last.reps >= range.addAt)
    return { weight: up(last.weight), reps: Math.max(range.min, last.reps - 2), rule: '7 top of range' };
  if (justWentUp && last.reps < prev.reps) return { weight: last.weight, reps: last.reps + 1, rule: '8 just went up: add reps' };
  const r = prReps(last.weight, bestOf(n));
  if (r <= last.reps + 1) return { weight: last.weight, reps: Math.max(r, last.reps + 1), rule: '9 PR within one rep' };
  return { weight: last.weight, reps: last.reps + 1, rule: '10 default +1 rep' };
}

/**
 * Strength rate: average over today's lifts of (today's e1RM / best e1RM up to 4 weeks ago - 1) x 100.
 * Lifts without history that old are skipped. Returns null when no lift qualifies.
 */
export function strengthRate(today: TopSet[], history: TopSet[], days = 28): number | null {
  const changes: number[] = [];
  for (const t of today) {
    const cutoff = new Date(new Date(t.date).getTime() - days * 864e5).toISOString();
    const old = history.filter(h => h.exercise === t.exercise && h.date <= cutoff);
    if (!old.length) continue;
    const best = Math.max(...old.map(h => e1rm(h.weight, h.reps)));
    changes.push((e1rm(t.weight, t.reps) / best - 1) * 100);
  }
  return changes.length ? changes.reduce((a, b) => a + b, 0) / changes.length : null;
}
