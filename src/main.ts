import './style.css';
import { demoData } from './demo';
import { Goal, GOALS } from './engine';
import { dayLabel, esc, rateGoal, reason, relativeDay, short, signed, Unit, weight } from './format';
import { haptic } from './haptics';
import { clearCache } from './cache';
import { ApiError, applyTargets, EmptyAccount, loadDataset, me } from './live';
import { build, Dataset } from './model';

type Mode = { live: false } | { live: true; username?: string };
type Zone = 'green' | 'yellow' | 'red';

const app = document.querySelector<HTMLDivElement>('#app')!;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- copy ----------
const GOAL_LABEL: Record<Goal, string> = { cut: 'Cutting', maintain: 'Maintaining', bulk: 'Bulking' };
const GOAL_HINT: Record<Goal, string> = {
  cut: 'Holding your lifts is a win. Only real drops cost points.',
  maintain: 'Holding your lifts is the job. Only real drops cost points.',
  bulk: 'You should be getting stronger. Holding scores lower; PRs score high.',
};
const ZONE_TEXT: Record<Goal, Record<Zone, string>> = {
  cut: { green: 'Keep cutting', yellow: 'Something is slipping', red: 'Maintenance week due' },
  maintain: { green: 'Holding steady', yellow: 'Something is slipping', red: 'Take a deload week' },
  bulk: { green: 'Keep building', yellow: 'Progress is slowing', red: 'Deload week due' },
};

// ---------- small state kept on the device ----------
const memory = new Map<string, string>(); // fallback when storage is blocked
const getItem = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return memory.get(k) ?? null;
  }
};
const setItem = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    memory.set(k, v);
  }
};
const store = {
  get goal(): Goal {
    const g = getItem('hpc_goal') as Goal;
    return GOALS.includes(g) ? g : 'maintain';
  },
  set goal(g: Goal) {
    setItem('hpc_goal', g);
  },
  checkin(id: string): { sleep: boolean; off: boolean } {
    try {
      return { sleep: false, off: false, ...JSON.parse(getItem(`hpc_checkin_${id}`) ?? '{}') };
    } catch {
      return { sleep: false, off: false };
    }
  },
  setCheckin(id: string, v: { sleep: boolean; off: boolean }) {
    setItem(`hpc_checkin_${id}`, JSON.stringify(v));
  },
};

const picked = new Set<string>(); // exercise ids the user ticked, kept across re-renders
let lastScoreShown: number | null = null;

// ---------- toast ----------
const toastEl = document.createElement('div');
toastEl.className = 'toast';
toastEl.setAttribute('role', 'status');
toastEl.setAttribute('aria-live', 'polite');
document.body.appendChild(toastEl);
let toastTimer = 0;
function toast(text: string, action?: { label: string; run: () => void }) {
  clearTimeout(toastTimer);
  toastEl.innerHTML = `<span>${esc(text)}</span>${action ? `<button type="button">${esc(action.label)}</button>` : ''}`;
  toastEl.classList.add('show');
  if (action)
    toastEl.querySelector('button')!.addEventListener('click', () => {
      toastEl.classList.remove('show');
      action.run();
    }, { once: true });
  toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), action ? 8000 : 3200);
}

// ---------- connect sheet (Hevy terms 7: explain purpose, permissions and recipients first) ----------
function connectSheet() {
  haptic();
  const d = document.createElement('dialog');
  d.className = 'sheet';
  d.innerHTML = `
    <h2>Connect your Hevy account</h2>
    <p>Progress Coach rates each workout you log and suggests your next weights.</p>
    <ul class="perm">
      <li><b>Reads</b> your workouts, exercise history, routines and weight unit.</li>
      <li><b>Changes</b> a routine only when you press Save, and you can undo it.</li>
      <li><b>Stores nothing</b> on our servers. Your login and a copy of your lift history stay on this device.</li>
    </ul>
    <p class="fine">Disconnect any time here, or in Hevy under Settings → Apps and AI plugins. Not made or endorsed by Hevy.</p>
    <div class="row">
      <button type="button" class="ghost">Not now</button>
      <a class="primary" href="/api/login">Continue to Hevy</a>
    </div>`;
  document.body.appendChild(d);
  d.querySelector('.ghost')!.addEventListener('click', () => d.close());
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', e => {
    if (e.target === d) d.close(); // tap outside closes
  });
  d.showModal();
}

// ---------- score animation ----------
function countUp(el: HTMLElement, to: number) {
  const from = lastScoreShown ?? 0;
  lastScoreShown = to;
  if (reducedMotion() || from === to) return void (el.textContent = String(to));
  const t0 = performance.now();
  const dur = 650;
  const step = (t: number) => {
    const k = Math.min(1, (t - t0) / dur);
    el.textContent = String(Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3))));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---------- main render ----------
let selectedId: string | undefined;
let routineKey: string | undefined;
const labelFor = (score: number) => (score >= 75 ? 'Strong session' : score >= 60 ? 'Solid session' : 'Off day');
const zoneOfScore = (score: number): Zone => (score >= 75 ? 'green' : score >= 60 ? 'yellow' : 'red');

function render(data: Dataset, mode: Mode) {
  const goal = store.goal;
  const m = build(data, { goal, checkin: id => store.checkin(id), selected: selectedId, routine: routineKey });
  if (!m.selected) return errorView(new Error('No workouts to show yet.'));
  const { session: s, result, score, rate, rec } = m.selected;
  const isLatest = s.id === m.latest.session.id;
  const check = store.checkin(s.id);
  const unit: Unit = data.unit;
  const w = (kg: number) => weight(kg, unit);
  const name = (exId: string) => short(data.names[exId] ?? exId);
  const lifts = result.lifts;
  const tiles = {
    pr: lifts.filter(l => l.pr).length,
    held: lifts.filter(l => !l.pr && l.pct >= -1.5).length,
    small: lifts.filter(l => !l.pr && l.pct < -1.5 && l.pct >= -3).length,
    bigger: lifts.filter(l => !l.pr && l.pct < -3).length,
  };
  const prs = lifts.filter(l => l.pr).sort((a, b) => b.pct - a.pct);
  const [best, ...otherPrs] = prs;
  const advice = m.advice;
  for (const x of [...picked]) if (!advice.some(a => a.id === x)) picked.delete(x);
  const prChances = advice.filter(a => a.pr).length;
  const routine = m.routine;
  // Point a plateau at the tab where its new target lives.
  const where = (exId: string) => {
    if (advice.some(a => a.id === exId)) return 'The target below changes it.';
    const other = m.routines.find(r => r.exercises.includes(exId));
    return other ? `Its target in ${esc(other.title)} changes it.` : 'Try a new target next time.';
  };
  const dateText = mode.live ? relativeDay(s.date) : dayLabel(s.date);
  const bars = m.series.slice(-10);

  app.innerHTML = `
    <header class="top">
      <h1 class="brand"><span class="logo" aria-hidden="true"></span>Progress Coach</h1>
      ${mode.live
        ? `<details class="menu"><summary aria-label="Account">${esc((mode.username ?? 'You').slice(0, 1).toUpperCase())}</summary>
             <div><p>Connected as <b>${esc(mode.username ?? 'you')}</b></p><button type="button" class="reload">Reload all history</button><a href="/api/logout">Disconnect</a></div></details>`
        : `<button type="button" class="connect">Connect Hevy</button>`}
    </header>

    ${mode.live ? '' : `<p class="banner"><b>Rates every Hevy workout and suggests your next weights.</b> This is sample data from a made-up lifter. Connect Hevy to see your own.</p>`}

    <div class="layout"><div class="col">
    <div class="goal" role="radiogroup" aria-label="Your goal">
      <span class="thumb" style="--i:${GOALS.indexOf(goal)}" aria-hidden="true"></span>
      ${GOALS.map(g => `<button type="button" role="radio" aria-checked="${g === goal}" data-goal="${g}">${GOAL_LABEL[g]}</button>`).join('')}
    </div>
    <p class="hint">${GOAL_HINT[goal]}</p>

    ${bars.length > 1 ? `
    <section class="card trend" aria-label="Recent sessions">
      <div class="trend-head"><h2>Recent sessions</h2><span class="muted">tap one to see it</span></div>
      <div class="bars">
        ${bars.map((b, i) => {
          const sc = b.score;
          const tappable = b.session.fixedScore == null;
          const on = b.session.id === s.id;
          const d = new Date(b.session.date);
          return `<button type="button" class="bar-col ${on ? 'on' : ''}" ${tappable ? `data-session="${esc(b.session.id)}"` : 'disabled'} aria-pressed="${on}">
            <span class="bar-val">${sc ?? '–'}</span><span class="sr">${sc == null ? ' (baseline)' : ' out of 100'}, ${esc(b.session.title)},</span>
            <span class="bar-stick z-bg-${sc == null ? 'none' : zoneOfScore(sc)}" style="--h:${sc == null ? 6 : Math.max(8, sc)}%"></span>
            <span class="bar-lbl">${d.getDate()}${i === 0 || new Date(bars[i - 1].session.date).getMonth() !== d.getMonth()
              ? `<small aria-hidden="true">${d.toLocaleDateString('en-GB', { month: 'short' })}</small>` : ''}</span><span class="sr"> ${d.toLocaleDateString('en-GB', { month: 'long' })}</span>
          </button>`;
        }).join('')}
      </div>
    </section>` : ''}

    <section class="card board">
      <div class="meta">
        <span>${esc(s.title)} · ${dateText} · ${s.order.length} exercises</span>
        ${score != null ? `<button type="button" class="icon share" aria-label="Share this rating">${shareIcon}</button>` : ''}
      </div>
      ${score == null
        ? `<p class="empty">Everything here is new, so this session is your baseline. Your next one gets a score.</p>`
        : `
      <div class="score">
        <span class="big" aria-label="Score ${score} out of 100">${lastScoreShown ?? 0}</span><span class="of">/100</span>
        <span class="chip chip-${zoneOfScore(score)}">${labelFor(score)}</span>
      </div>
      ${s.fixedScore == null ? `
      <div class="tiles">
        <div class="tile t-pr"><b>${tiles.pr}</b><span>PR</span></div>
        <div class="tile t-held"><b>${tiles.held}</b><span>Held</span></div>
        <div class="tile t-small"><b>${tiles.small}</b><span>Small dip</span></div>
        <div class="tile t-big"><b>${tiles.bigger}</b><span>Bigger dip</span></div>
      </div>
      ${best ? `<p class="line"><b>Best:</b> ${esc(name(best.exercise))} ${w(best.weight)}×${best.reps}, ${signed(best.pct)} over your record</p>` : ''}
      ${otherPrs.length ? `<p class="line muted"><b>Also PRs:</b> ${otherPrs.map(l => `${esc(name(l.exercise))} ${w(l.weight)}×${l.reps}`).join(' · ')}</p>` : ''}
      ${result.newLifts.length ? `<p class="line muted"><b>New:</b> ${result.newLifts.map(l => esc(name(l.exercise))).join(' · ')}, scored from next time</p>` : ''}
      ${s.unrated.length ? `<p class="line muted"><b>Not rated:</b> ${s.unrated.map(n => esc(short(n))).join(' · ')} (no weight logged)</p>` : ''}
      ${rate != null ? `<p class="line rate ${rate >= m.rateTarget ? 'ok' : 'behind'}"><b>Strength vs 4 weeks ago:</b> ${signed(rate)} <span class="muted">· ${rateGoal(goal)}</span></p>` : ''}
      <details class="breakdown">
        <summary>Lift by lift</summary>
        <table>
          <thead><tr><th>Exercise</th><th>Set</th><th>vs best</th><th>Pts</th></tr></thead>
          <tbody>${[...lifts].sort((a, b) => b.pct - a.pct).map(l => `
            <tr><td>${esc(name(l.exercise))}</td><td>${w(l.weight)}×${l.reps}</td>
            <td class="${l.pr ? 'z-green' : l.pct < -3 ? 'z-red' : l.pct < -1.5 ? 'z-yellow' : ''}">${signed(l.pct)}${l.bonus ? ' <abbr title="Weight went up: +2 points">↑</abbr>' : ''}</td>
            <td><b>${l.points}</b></td></tr>`).join('')}</tbody>
        </table>
        <p class="fine">Each lift’s best set becomes an estimated 1-rep max and is compared with your best ever before this session. A PR scores 10; ${goal === 'bulk' ? 'holding scores 7 on a bulk' : 'holding within 1.5% scores 9'}; bigger drops score less. Going up in weight adds 2 (max 9). Score = average × 10.</p>
      </details>` : `<p class="fine">Score from when this session was first rated.</p>`}

      ${rec ? `
      <div class="status">
        <div class="status-head"><span>Recovery${isLatest ? '' : ' at the time'}</span><b class="z-${rec.zone}">${rec.value} · ${ZONE_TEXT[goal][rec.zone]}</b></div>
        <div class="bar" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${rec.value}" aria-label="Recovery ${rec.value} of 100">
          <div class="fill z-bg-${rec.zone}" style="--w:${rec.value}%"></div>
        </div>
        <p class="fine">Average of your last 3 scores, minus 10 for 2 drops in a row (20 for 3+)${goal === 'bulk' ? ', for strength below +2% in 4 weeks' : ''} and for each check-in below.</p>
        <div class="checkin" role="group" aria-label="How did you feel?">
          <button type="button" class="pill" data-check="sleep" aria-pressed="${check.sleep}">😴 Slept under 7 h</button>
          <button type="button" class="pill" data-check="off" aria-pressed="${check.off}">🤒 Felt off</button>
        </div>
      </div>` : ''}`}
    </section>

    <details class="card how">
      <summary>How this works, and what it can’t know</summary>
      <p>Your score comes only from numbers in Hevy: the best set of each weighted exercise, turned into an estimated 1-rep max (Brzycki formula) and compared with your best ever. Targets follow double progression: add reps at the same weight until the top of your rep range, then move up one weight step from your own history.</p>
      <p>What it can’t see: form, how close to failure you went (RPE), rest times, sleep or food unless you tick them, or a machine swap logged under the same name. Estimates are least reliable above about 12 reps. It works best when your working sets go close to failure.</p>
      <p>Your set notes are shown next to the targets so you can judge for yourself, but the app doesn’t read them or guess why a set dipped. Every rule is written out, with tests, in <a href="https://github.com/Emirhan038/hevy-progress-coach/blob/main/docs/how-it-scores.md" rel="noopener">How it scores</a>.</p>
    </details>
    </div><div class="col">
    ${m.plateaus.length || prChances ? `
    <section class="card insights">
      <h2>Worth knowing</h2>
      <ul>
        ${prChances ? `<li><span class="dot z-bg-green"></span><span><b>${prChances} PR chance${prChances > 1 ? 's' : ''}</b> in your next ${esc(routine?.title ?? 'session')} if you hit the targets below.</span></li>` : ''}
        ${m.plateaus.slice(0, 4).map(p => `<li><span class="dot z-bg-yellow"></span><span><b>${esc(short(p.name))}</b> ${p.kind === 'stuck'
          ? `has been the same weight × reps for ${p.sessions} sessions. ${where(p.id)}`
          : `has been 3%+ under your best for ${p.sessions} sessions. Dropping a little and rebuilding usually breaks this.`}</span></li>`).join('')}
      </ul>
    </section>` : ''}

    <section class="card next">
      <div class="next-head">
        <h2>Next session</h2>
        ${advice.length ? `<button type="button" class="link all">${picked.size === advice.length ? 'Clear all' : 'Select all'}</button>` : ''}
      </div>
      ${m.routines.length > 1 ? `
      <div class="routines" role="tablist" aria-label="Routine">
        ${m.routines.slice(0, 4).map((r, i) => `<button type="button" role="tab" aria-selected="${r.key === routine?.key}" data-routine="${esc(r.key)}">${esc(r.title)}${i === 0 ? '<small>next</small>' : ''}</button>`).join('')}
      </div>` : ''}
      <p class="hint">${mode.live && routine && !routine.routineId
        ? `${esc(routine.title)} wasn’t started from a routine, so there’s nothing to update in Hevy. Tick targets to copy them instead.`
        : `Targets for ${esc(routine?.title ?? 'your next session')}, from each lift’s latest set. Tap the ones you want, then save. Nothing changes in Hevy until you do.`}</p>
      <ul class="targets">
        ${advice.map(a => `
          <li>
            <button type="button" class="target" role="checkbox" aria-checked="${picked.has(a.id)}" data-id="${esc(a.id)}">
              <span class="tx">
                <span class="name">${esc(short(a.name))}${a.pr ? '<span class="badge">PR</span>' : ''}</span>
                ${a.note ? `<span class="note">“${esc(a.note)}”</span>` : ''}
                <span class="nums"><span class="from">${w(a.last.weight)}×${a.last.reps}</span><span class="arrow" aria-hidden="true">→</span><b>${w(a.target.weight)} ${unit} × ${a.target.reps}</b></span>
                <span class="why">${reason(a.target.rule, goal)}</span>
              </span>
              <span class="tick" aria-hidden="true">${tickIcon}</span>
            </button>
          </li>`).join('')}
      </ul>
      ${advice.length ? '' : '<p class="empty">No weighted lifts in this routine yet.</p>'}
    </section>


    <div class="savebar ${picked.size ? 'up' : ''}">
      <button type="button" class="save">${saveLabel(mode, routine)}</button>
    </div>
    </div></div>

    <footer class="foot">
      Independent companion app, not made or endorsed by Hevy.<br />
      <a href="/privacy.html">Privacy</a> · <a href="https://github.com/Emirhan038/hevy-progress-coach" rel="noopener">Source</a>
    </footer>
`;

  // animate in
  const big = app.querySelector<HTMLElement>('.big');
  if (big && score != null) countUp(big, score);
  requestAnimationFrame(() => requestAnimationFrame(() => app.querySelectorAll<HTMLElement>('.fill, .bars').forEach(e => e.classList.add('grow'))));

  const rerender = () => render(data, mode);

  app.querySelectorAll<HTMLButtonElement>('[data-goal]').forEach(b =>
    b.addEventListener('click', () => {
      if (b.dataset.goal === goal) return;
      haptic();
      store.goal = b.dataset.goal as Goal;
      rerender();
    }),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-session]').forEach(b =>
    b.addEventListener('click', () => {
      if (b.dataset.session === s.id) return;
      haptic();
      selectedId = b.dataset.session;
      rerender();
    }),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-routine]').forEach(b =>
    b.addEventListener('click', () => {
      if (b.dataset.routine === routine?.key) return;
      haptic();
      routineKey = b.dataset.routine;
      picked.clear();
      rerender();
    }),
  );
  app.querySelectorAll<HTMLButtonElement>('[data-check]').forEach(b =>
    b.addEventListener('click', () => {
      haptic();
      const k = b.dataset.check as 'sleep' | 'off';
      store.setCheckin(s.id, { ...check, [k]: !check[k] });
      rerender();
    }),
  );

  // targets
  const savebar = app.querySelector<HTMLDivElement>('.savebar')!;
  const save = app.querySelector<HTMLButtonElement>('.save')!;
  const all = app.querySelector<HTMLButtonElement>('.all');
  const sync = () => {
    savebar.classList.toggle('up', picked.size > 0);
    save.textContent = saveLabel(mode, routine);
    if (all) all.textContent = picked.size === advice.length ? 'Clear all' : 'Select all';
    app.querySelectorAll<HTMLButtonElement>('.target').forEach(t => t.setAttribute('aria-checked', String(picked.has(t.dataset.id!))));
  };
  app.querySelectorAll<HTMLButtonElement>('.target').forEach(t =>
    t.addEventListener('click', () => {
      const k = t.dataset.id!;
      if (picked.has(k)) picked.delete(k);
      else picked.add(k);
      haptic();
      sync();
    }),
  );
  all?.addEventListener('click', () => {
    if (picked.size === advice.length) picked.clear();
    else advice.forEach(a => picked.add(a.id));
    haptic();
    sync();
  });

  app.querySelector('.connect')?.addEventListener('click', connectSheet);
  app.querySelector('.share')?.addEventListener('click', () => share(s.title, score!, tiles.pr));

  save.addEventListener('click', async () => {
    if (!picked.size || save.disabled) return;
    if (!mode.live) return connectSheet();
    if (!routine?.routineId) {
      const lines = advice.filter(a => picked.has(a.id)).map(a => `${short(a.name)}: ${w(a.target.weight)} ${unit} × ${a.target.reps}`);
      try {
        await navigator.clipboard.writeText(lines.join('\n'));
        haptic('success');
        toast(`Copied ${lines.length} target${lines.length > 1 ? 's' : ''}. Paste them into a note in Hevy.`);
      } catch {
        haptic('warning');
        toast('Couldn’t copy. Your browser blocked the clipboard.');
      }
      return;
    }
    const title = routine.title;
    const chosen = advice.filter(a => picked.has(a.id));
    save.disabled = true;
    save.classList.add('busy');
    save.textContent = 'Saving…';
    try {
      const { saved, missing, undo } = await applyTargets(routine.routineId, chosen);
      haptic(saved.length ? 'success' : 'warning');
      picked.clear();
      const miss = missing.length ? ` ${missing.map(name).join(', ')} isn’t in that routine, so it was skipped.` : '';
      if (!saved.length) toast(`Nothing saved.${miss}`);
      else
        toast(`Saved ${saved.length} target${saved.length > 1 ? 's' : ''} to ${title}.${miss}`, {
          label: 'Undo',
          run: async () => {
            try {
              await undo();
              haptic();
              toast(`${title} is back as it was.`);
            } catch (e) {
              haptic('warning');
              toast((e as Error).message);
            }
          },
        });
    } catch (e) {
      haptic('warning');
      const expired = e instanceof ApiError && e.status === 401;
      toast(expired ? (e as Error).message : `Couldn’t save. ${(e as Error).message}`);
      if (expired) setTimeout(() => location.reload(), 1500);
    } finally {
      save.disabled = false;
      save.classList.remove('busy');
      sync();
    }
  });
}

function saveLabel(mode: Mode, routine?: { title: string; routineId: string | null }) {
  const n = picked.size;
  const targets = `${n} target${n > 1 ? 's' : ''}`;
  if (!n) return 'Select targets to save';
  if (!mode.live) return `Connect Hevy to save ${targets}`;
  if (!routine?.routineId) return `Copy ${targets}`;
  return `Save ${targets} to ${routine.title}`;
}

async function share(title: string, score: number, prs: number) {
  haptic();
  const text = `${title}: ${score}/100${prs ? `, ${prs} PR${prs > 1 ? 's' : ''}` : ''}. Rated by Progress Coach for Hevy.`;
  const url = location.origin;
  try {
    if (navigator.share) await navigator.share({ title: 'My workout rating', text, url });
    else {
      await navigator.clipboard.writeText(`${text} ${url}`);
      toast('Copied to clipboard.');
    }
  } catch {
    /* the share sheet was closed */
  }
}

// ---------- loading and errors ----------
const brand = `<header class="top"><h1 class="brand"><span class="logo" aria-hidden="true"></span>Progress Coach</h1></header>`;

function skeleton() {
  app.innerHTML = `${brand}
    <p class="loading" role="status">Reading your latest workouts…</p>
    <section class="card sk" aria-hidden="true">
      <div class="sk-line w40"></div><div class="sk-block"></div><div class="sk-line"></div><div class="sk-line w70"></div>
    </section>
    <section class="card sk" aria-hidden="true"><div class="sk-line w40"></div><div class="sk-line"></div><div class="sk-line"></div><div class="sk-line"></div></section>`;
}

function progress(done: number, total: number) {
  const el = app.querySelector('.loading');
  if (el && total) el.textContent = `Reading your lift history: ${done} of ${total} exercises…`;
}

function emptyView() {
  app.innerHTML = `${brand}
    <section class="card">
      <h2>No workouts yet</h2>
      <p>Log a workout in Hevy and come back: you’ll get a score from your second session, once there’s something to compare with.</p>
      <div class="row"><a class="ghost" href="/api/logout">Disconnect</a><button type="button" class="primary sample">See the sample</button></div>
    </section>`;
  app.querySelector('.sample')!.addEventListener('click', () => render(demoData, { live: false }));
}

function errorView(e: unknown) {
  const expired = e instanceof ApiError && e.status === 401;
  app.innerHTML = `${brand}
    <section class="card">
      <h2>${expired ? 'Connect again' : 'Something went wrong'}</h2>
      <p>${esc((e as Error).message)}</p>
      <div class="row">${expired
        ? '<a class="primary" href="/api/login">Connect Hevy</a>'
        : '<a class="ghost" href="/api/logout">Disconnect</a><button type="button" class="primary retry">Try again</button>'}</div>
    </section>`;
  app.querySelector('.retry')?.addEventListener('click', start);
}

async function start() {
  const connect = new URLSearchParams(location.search).get('connect');
  if (connect) history.replaceState(null, '', '/');

  const who = await me();
  if (!who.connected) {
    clearCache(); // a copy of someone's history shouldn't outlive their login
    render(demoData, { live: false });
    if (connect === 'declined') toast('No problem. You can connect any time.');
    if (connect === 'failed' || who.expired) toast('Couldn’t connect to Hevy. Please try again.');
    return;
  }
  skeleton();
  try {
    const data = await loadDataset(who.username, progress);
    if (connect === 'ok') haptic('success');
    render(data, { live: true, username: who.username });
  } catch (e) {
    if (e instanceof EmptyAccount) emptyView();
    else errorView(e);
  }
}

const tickIcon = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;
const shareIcon = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 8l5-5 5 5M5 13v6a2 2 0 002 2h10a2 2 0 002-2v-6"/></svg>`;

// Disconnecting also forgets the on-device copy of the history.
document.addEventListener('click', e => {
  const a = (e.target as Element).closest?.('a[href="/api/logout"]');
  if (a) clearCache();
  if ((e.target as Element).closest?.('.reload')) {
    clearCache();
    haptic();
    start();
  }
});

start();
