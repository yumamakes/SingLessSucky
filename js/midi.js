// Standard MIDI File reader (format 0 and 1), plus melody-track picking and
// auto transpose. Pure functions, no DOM.
//
// A song: { title, duration, parts: [{ name, notes: [{ midi, time, duration, vel }] }] }
// Times are in seconds. Drums (channel 10) are left out.

const DRUM_CH = 9;

export function parseMidi(buffer, title = 'Song') {
  const d = new DataView(buffer);
  let p = 0;

  const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p + i)); p += n; return s; };
  const u32 = () => { const v = d.getUint32(p); p += 4; return v; };
  const u16 = () => { const v = d.getUint16(p); p += 2; return v; };
  const varlen = () => { let v = 0, b; do { b = d.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };

  if (buffer.byteLength < 14 || str(4) !== 'MThd') throw new Error('This is not a MIDI file.');
  const hlen = u32();
  u16(); // format
  const ntrk = u16();
  const division = u16();
  p = 8 + hlen;
  if (division & 0x8000) throw new Error('This MIDI file uses SMPTE timing, which is not supported.');
  const tpq = division;

  const tempos = [];
  const tracks = [];
  for (let t = 0; t < ntrk && p + 8 <= d.byteLength; t++) {
    const id = str(4);
    const len = u32();
    const end = Math.min(p + len, d.byteLength);
    if (id !== 'MTrk') { p = end; continue; }

    let tick = 0;
    let status = 0;
    let name = null;
    const evs = [];
    try {
      while (p < end) {
        tick += varlen();
        let s = d.getUint8(p);
        if (s & 0x80) { p++; if (s < 0xf0) status = s; } else { s = status; } // running status
        if (s === 0xff) {
          const type = d.getUint8(p++);
          const l = varlen();
          if (type === 0x51 && l === 3) {
            tempos.push({ tick, uspq: (d.getUint8(p) << 16) | (d.getUint8(p + 1) << 8) | d.getUint8(p + 2) });
          } else if (type === 0x03 && name === null && l > 0) {
            name = '';
            for (let i = 0; i < l; i++) name += String.fromCharCode(d.getUint8(p + i));
            name = name.replace(/[^\x20-\x7e]/g, '').trim() || null;
          }
          p += l;
          continue;
        }
        if (s === 0xf0 || s === 0xf7) { p += varlen(); continue; }
        const hi = s & 0xf0;
        const ch = s & 0x0f;
        const a = d.getUint8(p++);
        if (hi === 0xc0 || hi === 0xd0) continue;
        const b = d.getUint8(p++);
        if (hi === 0x90 && b > 0) evs.push({ tick, on: true, ch, note: a, vel: b });
        else if (hi === 0x80 || (hi === 0x90 && b === 0)) evs.push({ tick, on: false, ch, note: a });
      }
    } catch {
      // A truncated track: keep what was read
    }
    p = end;
    tracks.push({ name, evs, endTick: tick });
  }

  // Tempo map: ticks -> seconds
  tempos.sort((x, y) => x.tick - y.tick);
  const segs = [{ tick: 0, sec: 0, uspq: 500000 }];
  for (const tm of tempos) {
    const last = segs[segs.length - 1];
    const sec = last.sec + ((tm.tick - last.tick) * last.uspq) / tpq / 1e6;
    if (tm.tick === last.tick) last.uspq = tm.uspq;
    else segs.push({ tick: tm.tick, sec, uspq: tm.uspq });
  }
  const toSec = (tick) => {
    let s = segs[0];
    for (const x of segs) { if (x.tick <= tick) s = x; else break; }
    return s.sec + ((tick - s.tick) * s.uspq) / tpq / 1e6;
  };

  // Pair note-on/off into notes, one part per track + channel
  const parts = [];
  tracks.forEach((tr, ti) => {
    const byCh = new Map();
    const open = new Map(); // ch:note -> [onEvents]
    for (const e of tr.evs) {
      if (e.ch === DRUM_CH) continue;
      const k = e.ch + ':' + e.note;
      if (e.on) {
        if (!open.has(k)) open.set(k, []);
        open.get(k).push(e);
      } else {
        const stack = open.get(k);
        const on = stack && stack.shift();
        if (on) addNote(byCh, on, e.tick);
      }
    }
    for (const stack of open.values()) for (const on of stack) addNote(byCh, on, tr.endTick);

    const chans = [...byCh.keys()].sort((a, b) => a - b);
    for (const ch of chans) {
      const notes = byCh.get(ch)
        .map((n) => {
          const time = toSec(n.start);
          return { midi: n.note, time, duration: Math.max(0.05, toSec(n.end) - time), vel: n.vel };
        })
        .sort((a, b) => a.time - b.time || a.midi - b.midi);
      const base = tr.name || `Track ${ti + 1}`;
      parts.push({ name: chans.length > 1 ? `${base} (ch ${ch + 1})` : base, notes });
    }
  });

  if (!parts.length) throw new Error('No playable notes in this file.');
  const duration = Math.max(...parts.map((pt) => Math.max(...pt.notes.map((n) => n.time + n.duration))));
  return { title, duration, parts };
}

function addNote(byCh, on, endTick) {
  if (!byCh.has(on.ch)) byCh.set(on.ch, []);
  byCh.get(on.ch).push({ note: on.note, start: on.tick, end: Math.max(endTick, on.tick + 1), vel: on.vel });
}

// ---------- picking the melody ----------

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

// Share of notes that start while no other note is still sounding
export function monophony(notes) {
  if (!notes.length) return 0;
  let clean = 0;
  let busyUntil = -Infinity;
  for (const n of notes) {
    if (n.time >= busyUntil - 0.05) clean++;
    busyUntil = Math.max(busyUntil, n.time + n.duration);
  }
  return clean / notes.length;
}

// The highest mostly-one-note-at-a-time part in singing range (G3–C6)
export function pickMelody(parts) {
  let best = -1;
  let bestPitch = -Infinity;
  parts.forEach((pt, i) => {
    if (pt.notes.length < 8) return;
    const med = median(pt.notes.map((n) => n.midi));
    if (monophony(pt.notes) >= 0.8 && med >= 55 && med <= 84 && med > bestPitch) {
      best = i;
      bestPitch = med;
    }
  });
  if (best >= 0) return best;
  // Fallback: the most melody-like part with enough notes
  let score = -1;
  parts.forEach((pt, i) => {
    const s = monophony(pt.notes) * Math.min(1, pt.notes.length / 20);
    if (s > score) { score = s; best = i; }
  });
  return Math.max(0, best);
}

// ---------- auto transpose ----------

// Shift = 12k + d with |d| <= 5, chosen so the melody sits inside [lo, hi].
// Cost = total semitones outside the range; ties prefer small d, then small k.
export function autoTranspose(notes, [lo, hi]) {
  if (!notes.length) return 0;
  let best = null; // [cost, |d|, |k|, shift]
  for (let k = -3; k <= 3; k++) {
    for (let dd = -5; dd <= 5; dd++) {
      const shift = 12 * k + dd;
      let cost = 0;
      for (const n of notes) {
        const m = n.midi + shift;
        cost += m < lo ? lo - m : m > hi ? m - hi : 0;
      }
      const cand = [cost, Math.abs(dd), Math.abs(k), shift];
      if (!best || cand[0] < best[0] || (cand[0] === best[0] && (cand[1] < best[1] || (cand[1] === best[1] && cand[2] < best[2])))) {
        best = cand;
      }
    }
  }
  return best[3];
}
