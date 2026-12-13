// Trofeekamer: a learner's badges and records, one section per module.

import { getProfile, load } from '../core/storage.js';
import { t, currentLang } from '../core/i18n.js';
import { go } from '../core/router.js';
import { mount, esc, setPlaying, formatSeconds } from './dom.js';
import { renderLearnerMenu } from './learner-menu.js';
import { BADGES, TYPED_BADGES, MASTER_ICON, getEarned, badgeName, baseId } from '../modules/practice/badges.js';

const MODULES = [
  { id: 'make', title: 'make.title' },
  { id: 'tables', title: 'tables.title' },
  { id: 'missing', title: 'missing.title' },
  { id: 'make24', title: 'make24.title' }
];

function formatDate(iso) {
  const locale = currentLang() === 'af' ? 'af-ZA' : 'en-ZA';
  return new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

// A Tik self badge shows the name and how-text of its Kies badge; its group heading says "Tik self".
function badgeCard(b, earnedOn) {
  const id = baseId(b.id);
  const note = earnedOn ? t('trophy.earned', { d: formatDate(earnedOn) }) : t(`badges.${id}.how`);
  return `
    <div class="badge${earnedOn ? ' earned' : ''}">
      <span class="badge-icon">${b.icon}</span>
      <span class="badge-name">${esc(badgeName(id))}</span>
      <small>${esc(note)}</small>
    </div>`;
}

// "5,6,7,8,10" → "5–8, 10"
function compactRange(list) {
  const nums = list.split(',').map(Number);
  const out = [];
  let start = nums[0];
  for (let i = 1; i <= nums.length; i++) {
    if (nums[i] !== nums[i - 1] + 1) {
      out.push(start === nums[i - 1] ? `${start}` : `${start}–${nums[i - 1]}`);
      start = nums[i];
    }
  }
  return out.join(', ');
}

// Maak 'n getal records: "make|mode|op|count|step|targets"
function makeWhat([, , op, count, step, targets]) {
  const opLabel = { add: t('make.add'), sub: t('make.sub'), mix: t('tables.mix') };
  const stepLabel = step === 'sum' ? t(`make.stepSum.${op}`)
    : t({ bond: 'make.stepBond', pick2: 'make.stepPick2', pick3: 'make.stepPick3' }[step]);
  return [
    count === 'inf' ? t('rec.unlimited') : t('rec.questions', { n: count }),
    stepLabel, opLabel[op] ?? op, compactRange(targets)
  ].join(' · ');
}

// Maak 24 records (Uitdaging only): "make24|card|dots|small", "make24|round5|dots|big",
// "make24|streak|dots|small". Times are in ms, streaks are card counts.
const MAKE24_ORDER = { card: 0, round5: 1, round10: 2, streak: 3 };
const level = (dots) => (dots === 'random' ? 4 : Number(dots)); // Lukraak comes after 1, 2, 3

function make24Rows(profileId) {
  const best = load(`best.${profileId}`, {});
  return Object.entries(best)
    .map(([key, value]) => ({ parts: key.split('|'), value }))
    .filter(({ parts }) => parts[0] === 'make24' && parts.length === 4 && parts[1] in MAKE24_ORDER)
    .sort((x, y) => MAKE24_ORDER[x.parts[1]] - MAKE24_ORDER[y.parts[1]]
      || level(x.parts[2]) - level(y.parts[2]) || (x.parts[3] === 'big') - (y.parts[3] === 'big'))
    .map(({ parts: [, type, dots, size], value }) => {
      const kind = type === 'card' ? t('make24.recCard')
        : type === 'streak' ? t('rec.unlimited')
        : t('make24.recRound', { n: type.slice(5) });
      const what = [kind, dots === 'random' ? t('make24.random') : '●'.repeat(Number(dots)), t(size === 'big' ? 'make24.recBig' : 'make24.recSmall')].join(' · ');
      const score = type === 'streak' ? t('rec.inRow', { n: value }) : formatSeconds(value);
      return `<div class="record-row"><span>${esc(what)}</span><strong>${esc(score)}</strong></div>`;
    });
}

// Records are stored under keys like "tables|game|mul|20|fixed|2,3,4".
function recordRows(profileId, moduleId) {
  if (moduleId === 'make24') return make24Rows(profileId);
  const best = load(`best.${profileId}`, {});
  const opLabel = { mul: t('tables.mul'), div: t('tables.div'), mix: t('tables.mix') };

  return Object.entries(best)
    .map(([key, value]) => ({ parts: key.split('|'), value }))
    .filter(({ parts }) => parts[0] === moduleId && (parts.length === 6 || (parts.length === 7 && parts[6] === 'typed')))
    .sort((x, y) => x.parts.join('|').localeCompare(y.parts.join('|')))
    .map(({ parts, value }) => {
      const [, , op, count, turn, tables, answer] = parts;
      const isStreak = count === 'inf';
      const what = moduleId === 'make' ? makeWhat(parts) : [
        isStreak ? t('rec.unlimited') : t('rec.questions', { n: count }),
        opLabel[op] ?? op,
        tables.split(',').map((n) => `×${n}`).join(' '),
        turn === 'turn' ? t('tables.turn') : '',
        t(answer === 'typed' ? 'tables.answerTyped' : 'tables.answerChoose') // keys without it are Kies
      ].filter(Boolean).join(' · ');
      const score = isStreak ? t('rec.inRow', { n: value }) : formatSeconds(value);
      return `<div class="record-row"><span>${esc(what)}</span><strong>${esc(score)}</strong></div>`;
    });
}

// The 12 Tafelmeester badges; prefix '' for Kies, 'typed.' for Tik self.
function mastersHtml(earned, prefix) {
  return `<h4 data-i18n="trophy.masters"></h4>
    <small class="hint" data-i18n="trophy.mastersHow"></small>
    <div class="masters">${Array.from({ length: 12 }, (_, i) => i + 1).map((n) => `
      <div class="master${earned[`${prefix}master${n}`] ? ' earned' : ''}" title="${esc(badgeName(`master${n}`))}">
        <span>${MASTER_ICON}</span><small>×${n}</small>
      </div>`).join('')}</div>`;
}

function moduleSection(profileId, mod, earned) {
  const badges = BADGES[mod.id].map((b) => badgeCard(b, earned[b.id])).join('');
  const masters = mod.id === 'tables' ? mastersHtml(earned, '') : '';

  // Tik self: its own group, only for the modules with an answer setting.
  const typed = TYPED_BADGES[mod.id]
    ? `<h4 data-i18n="trophy.typedBadges"></h4>
       <div class="badges">${TYPED_BADGES[mod.id].map((b) => badgeCard(b, earned[b.id])).join('')}</div>
       ${mod.id === 'tables' ? mastersHtml(earned, 'typed.') : ''}`
    : '';

  const records = recordRows(profileId, mod.id);

  return `
    <section class="trophy-section">
      <h3 data-i18n="${mod.title}"></h3>
      <h4 data-i18n="trophy.badges"></h4>
      <div class="badges">${badges}</div>
      ${masters}
      ${typed}
      <h4 data-i18n="trophy.records"></h4>
      <div class="records">
        ${records.length ? records.join('') : `<p class="empty" data-i18n="trophy.${mod.id === 'make24' ? 'noRecordsChallenge' : 'noRecords'}"></p>`}
      </div>
    </section>`;
}

export function renderTrophyRoom(profileId) {
  setPlaying(false);
  const profile = getProfile(profileId);
  if (!profile) return;

  const earned = getEarned(profileId);

  const app = mount(`
    <section class="screen">
      <div class="topbar">
        <button type="button" class="btn-icon" id="back" aria-label="back">←</button>
        <h2 data-i18n="trophy.title"></h2>
        <span></span>
      </div>
      ${MODULES.map((m) => moduleSection(profileId, m, earned)).join('')}
    </section>`);

  app.querySelector('#back').addEventListener('click', () => go(renderLearnerMenu, profileId));
}
