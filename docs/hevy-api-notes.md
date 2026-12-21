# Hevy API notes (from developers.hevy.com, read 2026-12-21)

## OAuth
1. Send the user to `https://hevy.com/oauth/authorize?client_id=…&redirect_uri=…&state=RANDOM`. `redirect_uri` must be registered on the app.
2. Hevy redirects back with `?code=…&state=…` (or `error=access_denied`). Codes are single-use and expire after 10 minutes.
3. Exchange **on the server** (the client secret must never reach the browser):
   `POST https://hevy.com/api/token` with `grant_type=authorization_code, code, client_id, client_secret`.
   Response: `access_token` (1 h), `refresh_token`, `user_id`, `username`, `profile_pic`.
4. Call `https://api.hevyapp.com/v1/...` with `Authorization: Bearer ACCESS_TOKEN`.
5. Refresh with `grant_type=refresh_token`. Each refresh token works once; save the new one before using the new access token.

Scopes this app asks for: `read-workout`, `modify-routine` (which includes reading routines) and `read-profile` (weight unit).

## Webhooks
When a connected user saves a workout, Hevy POSTs `{type: "workout.created", workoutId, userId}` to the app's webhook URL.
- Verify `Hevy-Signature: sha256=<hex HMAC-SHA256(rawBody, client_secret)>` before parsing.
- Respond 200 within 5 s; retried 3× (1, 5, 15 min), so handle duplicates. After the last failure the URL is removed.
- Must be a public URL; no redirects.

## Data we use
- `Set`: `index, type ('normal'|'warmup'|'dropset'|'failure'), weight_kg, reps, distance_meters, duration_seconds, rpe, custom_metric`. **No PR/record flag**, so rule 1.6 in how-it-scores.md estimates it.
- `GET /v1/exercise_history/{exerciseTemplateId}`: every set for one exercise, with `workout_start_time` and `set_type`. Good for all-time bests.
- `GET /v1/workouts/events?since=…`: updates and deletes, to keep a cache in sync.
- `PUT /v1/routines/{routineId}` body `{routine: {title, notes, exercises: [{exercise_template_id, superset_id, rest_seconds, notes, sets: [{type, weight_kg, reps, rep_range: {start, end}, …}]}]}}`. It replaces the whole exercise list, so read the routine first and change only the target sets.

## Rate limits
- 1,000 requests / 5 min per IP (shared by all users of our server).
- `PUT /v1/routines/{id}`: 20 / 5 min per account. Batch all accepted targets into one PUT.
- 429 has no Retry-After; wait for the fixed window.
