# How Progress Coach scores a workout and picks the next target

Every number in the app comes from the fixed rules below. There is no AI and no hidden model: the same workouts always give the same score and the same targets. The code is in [`src/engine.ts`](../src/engine.ts) (rules) and [`src/model.ts`](../src/model.ts) (what the screen shows), and every rule has a test.

The rating looks at one thing per exercise: the best set of the day, turned into an estimated one-rep max. It does not use volume, tonnage, set count, RPE, rest times or duration.

## 1. Scoring

### 1.1 Input per exercise

- Take every working set (Hevy set type `normal`, `failure` or `dropset`). Warm-ups are skipped.
- Sets with 0 reps or no weight (bodyweight work) are skipped. Exercises with only such sets are listed as "Not rated".
- Per exercise, keep the one set with the highest estimated 1RM. One all-out set or five working sets both reduce to the best one.
- Identity is Hevy's exercise template id. A renamed or swapped machine counts as a new exercise.

### 1.2 Estimated 1RM (Brzycki)

e1RM = weight × 36 / (37 − reps)

Example: 100 kg × 8 = 100 × 36 / 29 = 124.1. Reps are capped at 30, because the formula breaks down near 37.

### 1.3 Compared with what

- **best**: the highest e1RM for that exercise in every session before this one.
- **previous weight**: the top-set weight from the most recent earlier session of that exercise.
- **change** = (today's e1RM / best − 1) × 100, in %.

### 1.4 Points per exercise

| Change vs best | Points | Tile |
| --- | --- | --- |
| Above the best by more than 0.05 kg | 10 | PR |
| −1.5% or better (a tie is 0.0%) | 9 | Held |
| −3.0% to −1.5% | 7 | Small dip |
| −5.0% to −3.0% | 5 | Bigger dip |
| −8.0% to −5.0% | 3 | Bigger dip |
| Worse than −8.0% | 1 | Bigger dip |

Boundaries belong to the higher band: exactly −1.5% scores 9. A tie is never a PR.

### 1.5 Weight-increase bonus

If the lift is not a PR and the weight is higher than last time, add 2 points, up to 9. A heavier set with a slightly lower e1RM is still progress, so it loses fewer points. Lowering the weight costs nothing; only the e1RM counts.

### 1.6 Hevy-record tie rule

Hevy's own 1RM formula rates heavy, low-rep sets a little higher than Brzycki. The API has no PR flag, so the app estimates Hevy's view with the Epley formula. If Epley says the set is a record and Brzycki puts it less than 0.1% under the best, it counts as a PR. This keeps the app from telling you "not a PR" on a set Hevy just congratulated you for.

### 1.7 Session score

score = round(average points of the rated exercises × 10), so 10 to 100.

Labels: 75+ "Strong session", 60–74 "Solid session", below 60 "Off day". New exercises have no history, so they are left out and become the baseline for next time.

### 1.8 Recovery bar

Start from the average of the last 3 session scores (this one included), then subtract:

| Condition | Points |
| --- | --- |
| Score fell 2 sessions in a row | −10 |
| Score fell 3 or more sessions in a row (on top of the above) | −10 more |
| You tick "Slept badly" for this session | −10 |
| You tick "Felt off" for this session | −10 |
| Bulking and strength is behind the target rate (1.9) | −10 |

Clamp to 0–100. Green is 61 and up, yellow 31–60, red 30 and below.

### 1.9 Goal: cutting, maintaining or bulking

You pick a goal in the app. It changes what "good" means:

| Goal | Points table | Strength-rate target |
| --- | --- | --- |
| Cutting | As in 1.4: holding a lift is a win | lose no more than 3% |
| Maintaining | As in 1.4 | hold within 1.5% (the same margin as a held lift) |
| Bulking | Every band one step lower (9 → 7, 7 → 5 …); PRs still 10 | +2% or more |

**Strength rate**: for each lift today, compare its e1RM with the best e1RM from at least 28 days earlier, then average. Lifts without 4 weeks of history are skipped. On a bulk, a rate below +2% costs 10 on the recovery bar.

## 2. Edge cases

| Situation | What happens |
| --- | --- |
| New exercise | Not scored; listed as "New" and used as the baseline |
| Skipped exercise | Not scored; the score is the average of what you did |
| Bodyweight exercise (no weight logged) | Listed as "Not rated" |
| Several working sets or a drop set | Only the set with the highest e1RM counts |
| Exact tie with the best | 9 points, not a PR |
| Extra rest days | No effect. The recovery bar counts sessions, not calendar days |
| Only new exercises in a session | No score for that session |
| Weight in lbs | Everything is computed in kg (as Hevy stores it) and shown in your Hevy unit |

## 3. Next-session targets

The coach uses double progression: keep the weight and add reps until the top of the rep range, then move to the next weight and build the reps again. Targets are for the routine you are most likely to do next, and use each exercise's full history across all your routines.

### 3.1 Rep ranges

| Group (matched on the exercise name) | Range | Add weight at |
| --- | --- | --- |
| Lateral raise, leg extension, leg curl, abduction, adduction, crunch, calf | 8–12 | 12 reps |
| Everything else (compounds, arms) | 7–11 | 11 reps |

### 3.2 Weight steps

The next weight is the next weight you have already used on that exercise (machines and dumbbells have fixed steps). Without a higher one in your history, the app adds 2.5 kg.

### 3.3 Reps for a PR

At weight w, the reps needed to beat the best: floor(37 − 36 × w / (best + 0.05)) + 1.

### 3.4 Rules, first match wins

1. **Recovery yellow:** hold the last weight × reps everywhere.
2. **Recovery red:** hold, and take a recovery week (a deload, or maintenance calories if cutting).
3. **One-off bad day with a known reason:** ignore it; same weight, last reps + 1.
4. **Too heavy after a jump** (6 reps or fewer and form broke): go back to the previous weight, previous reps + 1.
5. **Below the best for a while** (5% under for 2 sessions, or 3% under for 3): drop the weight 3–5% and rebuild, up to 2 more reps.
6. **Stalled** (same weight × reps 3 sessions running): go up one step. At 4 sessions: go back one step and aim for the top of the range minus 1.
7. **Top of the range reached:** next weight, 2 fewer reps.
8. **Just went up in weight:** stay and add a rep.
9. **A PR is one rep away:** that rep count at the same weight.
10. **Default:** same weight, one more rep.

Rules 3 and 4 need context the numbers can't give (why a session dipped, whether form broke). The app doesn't guess at them; see 3.6.

### 3.5 Insights

- **PR chances**: exercises in the next routine where the target beats your best.
- **Plateaus**: the same weight × reps for 3+ sessions, or 3%+ under the best for 3+ sessions.

### 3.6 What the rules can't know

Your set notes ("felt weak, long day yesterday") are shown next to the advice, but the app does not read them. A possible optional layer is to connect your own AI to turn those notes into inputs for rules 3 and 4, or into a short written reply. It would run on your own key, never change anything in Hevy without your tap, and stay off by default.

## 4. Writing targets to Hevy

When you tap Save, the app reads the routine, changes only the weight and reps of its working sets for the exercises you ticked, and writes it back in one request. Warm-up and drop sets stay as they were. Exercises that are not in the routine are reported, not added. Undo writes the original routine back.
