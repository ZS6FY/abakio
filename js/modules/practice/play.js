// Shared question screen and results screen for the table-based modules.
// `mod` is the module's config: it supplies makeQuestion() and the module id
// used for settings, records and badges.
//
// Three ways to play:
//   learn          – no timer; the tables in order (1 × 2, 2 × 2, 3 × 2 …);
//                    missed facts are practised again at the end of the round
//   game (10/20/30) – shuffled, stopwatch; a wrong answer adds 3 seconds; fastest time wins
//   game (∞)       – shuffled, keep going until the first wrong answer; longest streak wins

import { getProfile, recordAnswer, getBest, setBest, save } from '../../core/storage.js';
import { awardBadges, badgeName, badgeIcon } from './badges.js';
import { t } from '../../core/i18n.js';
import { go, onLeave } from '../../core/router.js';
import { mount, setPlaying, formatSeconds, esc } from '../../ui/dom.js';
import { renderLearnerMenu } from '../../ui/learner-menu.js';
import { renderSetup } from './setup.js';
import { showPauseBar, clearPauseBar } from '../../ui/pause-bar.js';
import { createKeypad } from '../../ui/keypad.js';
import {
  buildPool, buildRound, buildLearnRound, randomFact, withTurn, factKey
} from '../tables/questions.js';

export const PENALTY_MS = 3000;
// Speel (10/20/30): after a mistake the horlosie stops and the correct sum stays
// on screen this long, then the next question appears by itself.
export const MISTAKE_PAUSE_MS = 3000;
const MAX_REVIEWS = 2; // learn mode: missed facts come back at most twice

export function renderPlay(profileId, settings, mod) {
  const profile = getProfile(profileId);
  if (!profile) return;
  setPlaying(true);

  const isLearn = settings.mode === 'learn';
  const isStreak = settings.mode === 'game' && settings.count === 'inf';
  const isTimed = settings.mode === 'game' && !isStreak;

  const turn = settings.turnaround;
  // Antwoord: 'choose' – pick one of 4 options; 'typed' – type it on the keypad.
  const typed = settings.answer === 'typed';
  const pool = buildPool(settings.tables, settings.op);
  let round;
  if (isLearn) {
    round = buildLearnRound(settings.tables, settings.op, turn, settings.learnOrder === 'shuffle');
  }
  else if (isStreak) round = [];
  else round = buildRound(pool, settings.count).map((f) => withTurn(f, turn));

  let missed = [];
  let reviews = 0;
  let index = 0;
  let q = null;
  let lastFact = null;
  let locked = false;
  let correct = 0;
  let wrong = 0;
  let streak = 0;
  let penalty = 0;
  let qStart = 0;
  const startTime = performance.now();
  let pausedMs = 0;      // total time the horlosie stood still
  let pauseStart = null; // set while the horlosie is stopped
  let timerId = null;
  let pending = null;

  const app = mount(`
    <section class="screen play">
      <div class="play-top">
        <button type="button" class="btn-icon" id="quit" aria-label="quit">✕</button>
        <span id="progress"></span>
        <span id="timer"></span>
      </div>
      <div class="question" id="question"></div>
      <div class="feedback" id="feedback"></div>
      <div class="pause-slot" id="pause"></div>
      <div class="answers" id="answers"></div>
      <div class="keypad-slot" id="keypad"></div>
      <button type="button" class="btn btn-primary" id="next" hidden data-i18n="play.next"></button>
    </section>`);

  const el = (id) => app.querySelector(`#${id}`);

  const elapsed = () => (pauseStart ?? performance.now()) - startTime - pausedMs + penalty;
  const pauseClock = () => { pauseStart = performance.now(); };
  const resumeClock = () => {
    if (pauseStart !== null) pausedMs += performance.now() - pauseStart;
    pauseStart = null;
  };

  if (isTimed) {
    timerId = setInterval(() => { el('timer').textContent = formatSeconds(elapsed()); }, 100);
  }

  // Typed digits appear where the ? is (in Ontbrekende getalle it can be anywhere in the sum).
  const showTyped = (value) => { el('question').textContent = q.display.replace('?', value || '?'); };
  const keypad = typed
    ? createKeypad(el('keypad'), { maxDigits: 3, onChange: showTyped, onSubmit: (value) => answer(value, null) })
    : null;

  onLeave(() => {
    clearInterval(timerId);
    clearTimeout(pending);
    keypad?.dispose();
  });

  const later = (fn, ms) => { pending = setTimeout(fn, ms); };

  function showProgress() {
    el('progress').textContent = isStreak ? `🔥 ${streak}` : `${index + 1} / ${round.length}`;
  }

  function ask(note = '') {
    const fact = isStreak ? withTurn(randomFact(pool, lastFact), turn) : round[index];
    lastFact = fact;
    q = mod.makeQuestion(fact);
    locked = false;

    el('question').textContent = q.display;
    el('question').classList.remove('reveal');
    el('feedback').textContent = note;
    el('next').hidden = true;
    clearPauseBar(el('pause'));
    if (typed) {
      keypad.reset(); // also shows the sum with its ?
    } else {
      el('answers').innerHTML = q.options
        .map((n) => `<button type="button" class="ans" data-value="${n}">${n}</button>`)
        .join('');
      el('answers').querySelectorAll('.ans').forEach((btn) =>
        btn.addEventListener('click', () => answer(Number(btn.dataset.value), btn)));
    }

    showProgress();
    qStart = performance.now();
  }

  // btn is the tapped option, or null for a typed answer.
  function answer(value, btn) {
    if (locked) return;
    locked = true;
    keypad?.lock();

    const ok = value === q.answer;
    recordAnswer(profileId, q.key, ok, performance.now() - qStart, typed ? 'typed' : 'choose');

    if (btn) {
      btn.classList.add(ok ? 'ok' : 'bad');
      if (!ok) el('answers').querySelector(`[data-value="${q.answer}"]`).classList.add('ok');
    } else if (ok) {
      // Typed and right: the finished sum turns green, as the right option would.
      el('question').textContent = q.full;
      el('question').classList.add('reveal');
    }

    if (ok) {
      correct++;
      streak++;
      showProgress();
      later(next, isLearn ? 600 : 250);
      return;
    }

    wrong++;
    if (isLearn) {
      // Show the full sum big, keep it for the review at the end, wait for "Volgende".
      showCorrectSum(t('play.almost'));
      const same = (f) => factKey(f) === factKey(q.fact) && f.turn === q.fact.turn;
      if (!missed.some(same)) missed.push(q.fact);
      el('next').hidden = false;
    } else if (isTimed) {
      // Stop the horlosie, add the penalty, let the child see the right sum calmly.
      pauseClock();
      penalty += PENALTY_MS;
      el('timer').textContent = formatSeconds(elapsed());
      showCorrectSum(`${t('play.almost')}  ${t('play.penalty')}`);
      showPauseBar(el('pause'), MISTAKE_PAUSE_MS);
      later(() => { resumeClock(); next(); }, MISTAKE_PAUSE_MS);
    } else {
      // Unlimited round ends on the first mistake. Typed: there is no right option to light up,
      // so show the full sum instead.
      if (typed) showCorrectSum(t('results.oops', { a: q.answer }));
      else el('feedback').textContent = t('results.oops', { a: q.answer });
      later(finish, 1500);
    }
  }

  // Replace the question with the completed sum, e.g. "7 × 8 = 56".
  function showCorrectSum(message) {
    el('question').textContent = q.full;
    el('question').classList.add('reveal');
    el('feedback').textContent = message;
  }

  function next() {
    index++;
    if (isStreak || index < round.length) return ask();

    // Learn mode: practise the missed facts again before finishing.
    if (isLearn && missed.length && reviews < MAX_REVIEWS) {
      reviews++;
      round.push(...missed);
      missed = [];
      return ask(t('play.review'));
    }
    finish();
  }

  function finish() {
    clearInterval(timerId);
    keypad?.dispose(); // the results screen is drawn directly, so this screen's onLeave won't run
    renderResults(profileId, settings, mod, {
      correct, wrong, streak, total: elapsed(), isLearn, isTimed, isStreak
    });
  }

  el('next').addEventListener('click', next);
  el('quit').addEventListener('click', () => {
    if (confirm(t('play.quitConfirm'))) go(renderSetup, profileId, mod);
  });

  ask();
}

// Typed records get "|typed" on the end, so they stay apart from tapped ones; a key
// without it is a Kies record (all records from before the answer setting are).
function bestKey(s, mod) {
  if (mod.bestKey) return mod.bestKey(s);
  const base = `${mod.id}|${s.mode}|${s.op}|${s.count}|${s.turnaround ? 'turn' : 'fixed'}|${s.tables.join(',')}`;
  return s.answer === 'typed' ? `${base}|typed` : base;
}

// Shared results screen. Modules with their own play/setup screens pass them
// in their config as mod.play and mod.setup.
export function renderResults(profileId, settings, mod, r) {
  const playFn = mod.play ?? renderPlay;
  const setupFn = mod.setup ?? renderSetup;
  setPlaying(false);
  const lines = [];
  let stars = '';
  let record = false;

  if (r.isLearn) {
    stars = r.wrong === 0 ? '⭐⭐⭐' : r.wrong <= 2 ? '⭐⭐' : '⭐';
    lines.push(t('results.correct', { n: r.correct }));
    lines.push(t('results.wrong', { n: r.wrong }));
  } else if (r.isTimed) {
    const key = bestKey(settings, mod);
    const best = getBest(profileId, key);
    record = best === null || r.total < best;
    if (record) setBest(profileId, key, Math.round(r.total));
    stars = r.wrong === 0 ? '⭐⭐⭐' : r.wrong <= 2 ? '⭐⭐' : '⭐';
    lines.push(t('results.time', { t: formatSeconds(r.total) }));
    if (r.wrong !== undefined) lines.push(t('results.wrong', { n: r.wrong }));
    if (!record) lines.push(t('results.best', { t: formatSeconds(best) }));
  } else {
    const key = bestKey(settings, mod);
    const best = getBest(profileId, key);
    record = r.streak > 0 && (best === null || r.streak > best);
    if (record) setBest(profileId, key, r.streak);
    stars = r.streak >= 30 ? '⭐⭐⭐' : r.streak >= 15 ? '⭐⭐' : '⭐';
    lines.push(t('results.streak', { n: r.streak }));
    if (!record && best !== null) lines.push(t('results.bestStreak', { n: best }));
  }
  // A module may set its own stars and add lines (Maak 24: skips, one-card record).
  if (r.stars) stars = r.stars;
  if (r.extraLines) lines.push(...r.extraLines);

  // Badges a module already gave during play (Maak 24 gives them card by card).
  const newBadges = [...(r.freshBadges ?? []), ...awardBadges(profileId, mod.id, settings, r)];
  const badgeHtml = newBadges.length
    ? `<div class="new-badges">
         <p class="record" data-i18n="results.newBadge"></p>
         ${newBadges.map((id) => `
           <div class="badge earned"><span class="badge-icon">${badgeIcon(id)}</span>
           <span class="badge-name">${esc(badgeName(id))}</span></div>`).join('')}
       </div>`
    : '';

  // A perfect round in order: suggest the shuffled version next (a nudge, not a gate).
  const nudge = r.isLearn && r.wrong === 0 && 'learnOrder' in settings && settings.learnOrder !== 'shuffle';

  const app = mount(`
    <section class="screen results">
      <img class="mascot small" src="assets/icons/icon-512.png" alt="" width="120" height="120">
      <h2 data-i18n="results.wellDone"></h2>
      <div class="stars">${stars}</div>
      ${record ? '<p class="record" data-i18n="results.newRecord"></p>' : ''}
      <div class="result-lines">${lines.map((l) => `<p>${esc(l)}</p>`).join('')}</div>
      ${badgeHtml}
      ${nudge ? `
        <p class="nudge" data-i18n="results.tryShuffled"></p>
        <button type="button" class="btn btn-primary" id="shuffled" data-i18n="results.tryShuffledBtn"></button>` : ''}
      <button type="button" class="btn${nudge ? '' : ' btn-primary'}" id="again" data-i18n="results.again"></button>
      <button type="button" class="btn" id="settings" data-i18n="results.settings"></button>
      <button type="button" class="btn" id="menu" data-i18n="results.menu"></button>
    </section>`);

  if (nudge) {
    app.querySelector('#shuffled').addEventListener('click', () => {
      const next = { ...settings, learnOrder: 'shuffle' };
      save(`${mod.id}.settings.${profileId}`, next);
      go(playFn, profileId, next, mod);
    });
  }
  app.querySelector('#again').addEventListener('click', () => go(playFn, profileId, settings, mod));
  app.querySelector('#settings').addEventListener('click', () => go(setupFn, profileId, mod));
  app.querySelector('#menu').addEventListener('click', () => go(renderLearnerMenu, profileId));
}
