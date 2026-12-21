# Progress Coach for Hevy

A Hevy Labs 2026 entry. It rates every workout you log in Hevy and tells you what to lift next time. Tap the targets you want and they go straight into your Hevy routine.

**Try it:** [hevyprogresscoach.vercel.app](https://hevyprogresscoach.vercel.app). Without connecting, it shows a made-up sample lifter.

![Rating board](docs/rating-board-demo.png)

## What it does

- **Rates each session (0–100).** Every exercise's best set becomes an estimated 1-rep max (Brzycki) and is compared with your all-time best: a PR scores 10, holding within 1.5% scores 9, bigger drops score less, and going up in weight earns a bonus. The session score is the average × 10.
- **Fits your goal.** Pick Cutting, Maintaining or Bulking. On a cut or at maintenance, holding a lift is a win. On a bulk, holding scores lower and the app checks that your strength rises about 2% every 4 weeks.
- **Recovery bar.** Your last 3 scores, minus points for repeated drops and for "slept badly" or "felt off" check-ins.
- **Next-session targets.** Double-progression rules give a weight × reps target for each exercise in the routine you're likely to do next (it follows A/B or push/pull/legs rotations). Each target says which rule produced it.
- **One tap into Hevy.** Tick targets and press Save: the app updates that routine's working sets in one request. Undo puts it back. Workouts not started from a routine get a Copy button instead.
- **Insights.** PR chances in your next session, and lifts that have stalled or sat below their best for 3+ sessions.

No AI and no guessing: the same workouts always give the same results. Every rule is written out in [docs/how-it-scores.md](docs/how-it-scores.md) and covered by tests.

## Built for real accounts

- **Shared rate limit.** Hevy counts requests per server IP, so every user of the app shares one limit. The app keeps a copy of your lift history on your device: a returning visit costs 2 API calls. History requests run at most 6 at a time and skip exercises with no weight logged.
- **Messy data.** Warm-ups, drop sets, bodyweight and timed exercises, assisted machines (where more weight means easier), lbs users, deleted routines, empty accounts and mixed date formats are all handled and tested.
- **Phone first, desktop ready.** Light and dark mode, haptic feedback, a save bar in thumb reach, installable to the home screen, two columns on wide screens. Accessibility checked with axe (no violations) and Lighthouse (100 for performance, accessibility and best practices).
- **Private by design.** Nothing is stored on a server. Hevy tokens travel only inside an encrypted httpOnly cookie and never reach the page's JavaScript. The server proxy allows only the few Hevy endpoints the app needs, and routine changes only from the app's own page. See the [privacy notice](public/privacy.html).

## How it's built

| Part | Where |
| --- | --- |
| Scoring and advice rules (pure functions) | `src/engine.ts` |
| From workouts to what the screen shows | `src/model.ts` |
| Loading from Hevy, on-device copy, saving to routines | `src/live.ts`, `src/cache.ts` |
| Screen (vanilla TypeScript, no framework) | `src/main.ts`, `src/style.css` |
| Sample lifter (seeded, the same every time) | `src/demo.ts` |
| Hevy sign-in (OAuth) and API proxy (Vercel functions) | `api/` |

## Develop

```sh
npm install
npm run dev        # runs the sample lifter
npm test           # rules, loading, saving, sign-in
npm run typecheck
```

## Deploy (Vercel)

1. Import this repo on Vercel. It detects Vite; the `api/` folder becomes serverless functions.
2. In Vercel → Settings → Environment Variables, add:
   - `HEVY_CLIENT_ID`: from the Hevy developer portal
   - `HEVY_CLIENT_SECRET`: from the Hevy developer portal (never commit it)
   - `SESSION_SECRET` (optional): encrypts the login cookie; defaults to a key derived from the client secret
3. In the Hevy developer portal, set the OAuth app's redirect URI to `https://<your-app>.vercel.app/api/callback`
   and pick the scopes `read-workout`, `modify-routine` (includes reading routines) and `read-profile`.

Not made or endorsed by Hevy.
