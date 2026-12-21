import { Goal } from './engine';

export type Unit = 'kg' | 'lbs';
const LB = 2.20462;

/** Weights are stored in kg; show them in the user's unit, without trailing zeros. */
export const weight = (kg: number, unit: Unit = 'kg') => {
  // kg keeps 2 decimals (machine stacks like 14.75); lbs rounds to 0.1.
  return unit === 'lbs' ? String(Math.round(kg * LB * 10) / 10) : String(Math.round(kg * 100) / 100);
};

export const short = (name: string) => name.replace(/\s*\(.*\)/, '');

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const signed = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}%`;

/** Plain-language reason for each advice rule (rules 3.4), shown under the target. */
export function reason(rule: string, goal: Goal): string {
  if (rule.startsWith('2 ')) return goal === 'cut' ? 'Recovery is in the red. Hold this weight and take a maintenance week.' : 'Recovery is in the red. Hold this weight and take a deload week.';
  if (rule.startsWith('1 ')) return 'Recovery is slipping, so hold this weight until it bounces back.';
  if (rule.startsWith('3.6')) return 'Following the plan from your note.';
  if (rule.startsWith('3 ')) return 'Today’s dip had a reason, so ignore it and go for one more rep.';
  if (rule.startsWith('4 ')) return 'That jump was too heavy for clean reps. Go back a step and pause 1 s at the top.';
  if (rule.startsWith('5 ')) return 'You’ve been under your best for a while. Drop 3–5% and build back up.';
  if (rule.includes('x4')) return 'Stuck here for 4 sessions. Go back a step and aim high on reps.';
  if (rule.includes('x3')) return 'Same weight and reps 3 times in a row. Time to go up.';
  if (rule.startsWith('7 ')) return 'You hit the top of your rep range. Go up; expect 2–3 fewer reps.';
  if (rule.startsWith('8 ')) return 'You just went up in weight. Build the reps back before the next jump.';
  if (rule.startsWith('9 ')) return 'One more rep at this weight beats your best.';
  return 'Same weight, one more rep.';
}

export const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

export const relativeDay = (iso: string) => {
  const d = new Date(iso);
  const days = Math.round((Date.now() - d.getTime()) / 864e5);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return dayLabel(iso);
};

/** The strength-rate goal, in words. */
export const rateGoal = (goal: Goal) =>
  goal === 'bulk' ? 'goal: +2% or more' : goal === 'maintain' ? 'goal: hold within 1.5%' : 'goal: lose no more than 3%';
