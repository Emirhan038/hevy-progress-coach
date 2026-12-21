# Progress Coach for Hevy

A Hevy Labs 2026 entry. It rates every workout you log in Hevy and suggests what to do next session.

- **Goal:** pick Cutting, Maintaining or Bulking. On a cut or at maintenance, holding a lift is a win; on a bulk, holding scores lower and the app checks your strength is rising about 2% per 4 weeks.
- **Rating (no AI):** each lift is scored 1–10 from its estimated 1RM (Brzycki) against your all-time best, with a bonus for going up in weight. The session score is the average × 10. A recovery bar uses your last 3 scores.
- **Next session:** double-progression rules suggest a weight × reps target per exercise. Tap ✓ to write it into your Hevy routine; nothing changes in your account until you do.
- **No AI, no guessing:** the same workouts always give the same score and targets, and every target says which rule produced it. Your set notes are shown next to the advice but not read.

- **Phone-first:** light and dark mode, haptic taps (Android vibration, iOS switch haptic), a sticky save bar in thumb reach, Undo after saving, installable to the home screen, kg or lbs from your Hevy settings.
- **Private:** nothing is stored on a server; tokens live in an encrypted httpOnly cookie. See [privacy](public/privacy.html).

The full rules are in [docs/how-it-scores.md](docs/how-it-scores.md).

![Rating board](docs/rating-board-demo.png)

## Develop

```sh
npm install
npm run dev     # demo with a made-up lifter
npm test        # scoring and advice rules
```

## Deploy (Vercel)

1. Import this repo on Vercel. It detects Vite; the `api/` folder becomes serverless functions.
2. In Vercel → Settings → Environment Variables, add:
   - `HEVY_CLIENT_ID`: from the Hevy developer portal
   - `HEVY_CLIENT_SECRET`: from the Hevy developer portal (never commit it)
   - `SESSION_SECRET` (optional): encrypts the login cookie; defaults to a key derived from the client secret
3. In the Hevy developer portal, set the OAuth app's redirect URI to `https://<your-app>.vercel.app/api/callback`
   and pick the scopes `read-workout`, `modify-routine` (includes reading routines) and `read-profile`.

Without a login the app shows a made-up sample lifter. Hevy tokens stay on the server, inside an encrypted httpOnly cookie.
