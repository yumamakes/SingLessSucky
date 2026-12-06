// Progress screen: average offset per note, and the diagnosis with drills.

import { diagnose } from './diagnosis.js';
import { buildDrill } from './drills.js';
import { sessionsFor } from './store.js';

const LAST_SESSIONS = 20;
const JUST_SHOWN = [4, 9, 11]; // mi, la, ti: where the just target differs most

const fmt = (c) => { const r = Math.round(c); return r === 0 ? '0¢' : (r > 0 ? '+' : '−') + Math.abs(r) + '¢'; };
const clamp = (c) => Math.max(-50, Math.min(50, c));

export function createProgress(api, onDrill) {
  const { state, $ } = api;
  let report = null;

  async function show() {
    let sessions = [];
    try {
      sessions = (await sessionsFor(state.singer.id))
        .filter((s) => s.mode === 'guided' || s.mode === 'melody')
        .slice(-LAST_SESSIONS);
    } catch {}
    report = diagnose(sessions, state.target);
    render();
  }

  function render() {
    const r = report;
    $('pSummary').textContent = r.attempts
      ? `From your last ${r.sessions} Guided and Melody sessions: ${r.attempts} notes in ${r.keys} key${r.keys === 1 ? '' : 's'}.`
      : 'No Guided or Melody sessions yet. Sing a Guided round to get started.';

    // Per-note chart: a bar from 0 to the average, ±50¢ across the track
    $('pDegrees').innerHTML = r.degrees.map((d) => {
      const c = clamp(d.mean);
      const left = c < 0 ? 50 + c : 50;
      const just = JUST_SHOWN.includes(d.rel)
        ? `<i class="just-mark" style="left:${50 + clamp(d.just)}%"></i>` : '';
      const warn = Math.abs(d.dev) > 10 && d.n >= 5;
      return `<div class="deg-row">
        <span class="deg-lbl">${d.label}</span>
        <span class="deg-track"><i class="deg-zero"></i><i class="deg-bar" style="left:${left}%;width:${Math.abs(c)}%"></i>${just}</span>
        <span class="deg-val${warn ? ' warn' : ''}">${fmt(d.mean)}</span>
      </div>`;
    }).join('') || '<p class="muted">Nothing yet.</p>';

    $('pKeys').innerHTML = r.keys >= 2
      ? `<div class="muted">Ear or voice?</div><p>You've sung in ${r.keys} keys, so problems are sorted by cause: one that follows the note in the scale is your <b>ear</b>, one that stays at the same pitch is your <b>voice</b>.</p>`
      : `<div class="muted">Ear or voice?</div><p>So far everything is in one key. Sing a round in a second key (change Key in Guided) to tell ear problems from voice problems.</p>`;

    if (!r.enough) {
      $('pProblems').innerHTML = '<div class="card"><p>Sing at least 8 notes in Guided or Melody for a diagnosis.</p></div>';
      $('pGood').textContent = '';
      return;
    }

    $('pProblems').innerHTML = r.problems.length
      ? r.problems.map((p, i) => {
        const drill = buildDrill(p.drill, state.tonic, state.range.comf);
        const holds = drill ? Math.round(drill.steps.reduce((a, s) => a + (s.holdSec ?? 2) + 1.6, 0) / 60) : 0;
        return `<div class="card problem">
          <div class="problem-head"><h2>${p.title}</h2><span class="tag tag-${p.tag.toLowerCase()}">${p.tag.toUpperCase()}</span></div>
          <p class="problem-detail">${p.detail}</p>
          ${drill ? `<div class="problem-drill"><div><div class="drill-name">${drill.name}</div><div class="muted">about ${Math.max(1, holds)} min</div></div>
          <button class="start-drill" data-i="${i}">Start</button></div>` : ''}
        </div>`;
      }).join('')
      : '<div class="card"><p>No problems found. Keep it up, or try a harder Melody setting.</p></div>';

    $('pGood').textContent = r.good.length ? 'Doing well: ' + r.good.join('; ') + '.' : '';

    document.querySelectorAll('.start-drill').forEach((b) => b.addEventListener('click', () => {
      const p = r.problems[Number(b.dataset.i)];
      onDrill(buildDrill(p.drill, state.tonic, state.range.comf));
    }));
  }

  return { show };
}
