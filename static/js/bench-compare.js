(function () {
  'use strict';
  const SB = window.SB;
  const ROOT = document.getElementById('bench-compare');
  if (!ROOT || !SB || !window.BENCH_EXAMPLES) return;

  // color: boxes, lanes, swatches, accents (box tags pick dark / white text via SB.textOn); text: the model's name / text on white
  const MODELS = [{ key: 'sb', name: 'SoundingBoxes', color: '#0072B2', text: '#0072B2' },
    { key: 'gem', name: 'Gemini 3.1 Pro', color: '#E69F00', text: '#946300' }];
  const LEVELS = ['when', 'what', 'where'];
  const REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (v) => (Math.max(0, Math.min(1, v)) * 100).toFixed(3) + '%';
  const allRight = (v) => LEVELS.every((k) => v[k] === true);
  const SHOW_REASONS = false;

  const mergeW = (ws) => {
    const out = [];
    ws.slice().sort((a, b) => a[0] - b[0]).forEach(([s, e]) => {
      if (out.length && s <= out[out.length - 1][1] + 0.05) out[out.length - 1][1] = Math.max(out[out.length - 1][1], e);
      else out.push([s, e]);
    });
    return out;
  };
  const activeBar = (bars, t) => bars.find((b) => t >= b.s && t < b.e);
  // Boxes of an item (ground-truth sound or predicted unit) at time t. One keyframe track per item over the whole clip
  // (on-screen = boxes, off-screen = []), drawn while the item is sounding: linear between keyframes, held before the first
  // and after the last, switching at the midpoint between an on- and an off-screen keyframe (SB.interp). A window without
  // an annotated frame of its own therefore takes the nearest known state of the same item.
  const boxesAt = (item, t) => (activeBar(item.bars, t) && item.track && item.track.length ? SB.interp(item.track, t) : []);
  // the per-frame Where mark of a sound for one model at time t: the nearest annotated frame's ('ok' | 'bad' | 'miss' | 'off'),
  // ties to the later frame (as SB.interp); boxed = only frames where the model gave a box ('ok' | 'bad'); null = none
  const markAt = (frames, t, boxed) => {
    let best = null;
    (frames || []).forEach((f) => {
      if (boxed && f.m !== 'ok' && f.m !== 'bad') return;
      if (!best || Math.abs(f.t - t) <= Math.abs(best.t - t)) best = f;
    });
    return best ? best.m : null;
  };

  const ICON = {
    ok: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.2 6.4l2.4 2.4 5.2-5.6"/></svg>',
    bad: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6"/></svg>',
    play: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6l7.6-4.8z" class="fill"/></svg>',
    pause: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3.2h2.4v9.6H4.5zM9.1 3.2h2.4v9.6H9.1z" class="fill"/></svg>',
    restart: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.6 8a4.4 4.4 0 1 0 1.3-3.1"/><path d="M4.6 2.4v2.8h2.8"/></svg>',
    soundOff: SB.speakerIcon(false),
    soundOn: SB.speakerIcon(true),
  };
  // Both videos play one in-memory copy of the clip (fetched once): seeking works on any static server and the two never
  // buffer separately. H.264 mp4 where supported, else VP9 webm.
  const blobs = {};
  function clipUrl(ex) {
    const mp4 = document.createElement('video').canPlayType('video/mp4; codecs="avc1.42E01E"');
    const url = mp4 ? ex.video.mp4 : ex.video.webm;
    if (!blobs[url]) {
      blobs[url] = (window.fetch && window.URL && URL.createObjectURL)
        ? fetch(url, { cache: 'no-cache' }).then((r) => (r.ok ? r.blob() : Promise.reject(r.status))).then((b) => URL.createObjectURL(b)).catch(() => url)
        : Promise.resolve(url);
    }
    return blobs[url];
  }

  class SyncPair {
    constructor(master, follower, onFrame) {
      this.a = master; this.b = follower; this.onFrame = onFrame;
      this.want = false; this.holding = false; this.correcting = false; this.raf = 0;
      this.b.muted = true;
      this.tick = this.tick.bind(this);
      [this.a, this.b].forEach((v) => ['seeked', 'loadeddata', 'waiting', 'playing', 'pause'].forEach((e) => v.addEventListener(e, () => this.kick())));
      this.a.addEventListener('ended', () => { if (this.want) { this.seek(0); this.play(); } });
    }
    get t() { return this.a.currentTime || 0; }
    safePlay(v) { const p = v.play(); if (p && p.catch) p.catch(() => {}); }
    play() { this.want = true; this.holding = true; if (this.a.ended) this.seek(0); this.kick(); }
    pause() {
      this.want = false; this.a.pause(); this.b.pause(); this.b.playbackRate = 1;
      if (Math.abs(this.b.currentTime - this.a.currentTime) > 0.02) this.b.currentTime = this.a.currentTime;
      this.kick();
    }
    seek(t) { this.a.currentTime = t; this.b.currentTime = t; this.onFrame(t); }
    kick() { if (!this.raf) this.raf = requestAnimationFrame(this.tick); }
    tick() {
      this.raf = 0;
      const a = this.a, b = this.b;
      if (this.want && a.duration && a.currentTime >= a.duration - 0.04 && !a.seeking) this.seek(0);  // loop both together
      if (this.want) {
        if (this.correcting && !b.seeking) this.correcting = false;
        const stalled = a.readyState < 3 || a.seeking || (!this.correcting && (b.readyState < 3 || b.seeking));
        if (!this.holding && stalled) {
          this.holding = true;
          a.pause(); b.pause(); b.playbackRate = 1;
        } else if (this.holding || a.paused || b.paused) {
          if (!stalled) {
            if (Math.abs(b.currentTime - a.currentTime) > 0.01) b.currentTime = a.currentTime;
            else { this.holding = false; this.safePlay(a); this.safePlay(b); }
          }
        } else if (!b.seeking) {
          const d = b.currentTime - a.currentTime;
          if (Math.abs(d) > 0.12) { this.correcting = true; b.currentTime = a.currentTime + 0.04; }
          else if (Math.abs(d) > 0.006) b.playbackRate = Math.max(0.75, Math.min(1.25, 1 - d * 6));
          else if (b.playbackRate !== 1) b.playbackRate = 1;
        }
      }
      this.onFrame(a.currentTime || 0);
      if (this.want) this.kick();
    }
  }

  function lane(cls, label, windows, color, dur, attrs) {
    const ok = / data-ok="1"/.test(attrs || ''), mark = / data-m=/.test(attrs || '');
    return `<div class="bc-lane is-${cls}" style="--c:${color}"><span class="bc-lane-label">${esc(label)}</span><div class="bc-bars">` +
      windows.map(([s, e]) => `<i style="left:${pct(s / dur)};width:${pct(Math.max(0.006, (e - s) / dur))}"></i>`).join('') +
      `</div><span class="bc-lane-v${mark ? (ok ? ' is-ok' : ' is-bad') : ''}"${attrs || ''}>${mark ? ICON[ok ? 'ok' : 'bad'] : ''}</span></div>`;
  }

  function cardHtml(ex) {
    const dur = ex.duration;
    let h = '<div class="bc-grid2 bc-videos">';
    MODELS.forEach((M) => {
      h += `<div class="bc-vcol is-${M.key}" data-m="${M.key}" style="--m:${M.color};--mt:${M.text}"><span class="bc-vname"><i></i>${M.name}</span>` +
        `<div class="bc-stage"><video muted playsinline preload="none" aria-label="${esc(ex.title)}, ${M.name}"></video>` +
        '<div class="bc-gtov" aria-hidden="true"></div><div class="bc-ov" aria-hidden="true"></div></div></div>';
    });
    h += '</div>' + capRowsHtml(ex) + '<div class="bc-controls">' +
      `<button class="bc-btn bc-play" type="button" aria-label="Play">${ICON.play}</button>` +
      `<button class="bc-btn bc-restart" type="button" aria-label="Restart">${ICON.restart}</button>` +
      `<span class="bc-time">0.0 / ${dur.toFixed(1)} s</span>` +
      `<button class="bc-btn bc-sound" type="button" aria-label="Sound" aria-pressed="false" title="Both videos show the same clip; one plays the sound">${ICON.soundOff}<span>Sound off</span></button></div>`;
    h += `<div class="bc-ruler" role="slider" tabindex="0" aria-label="Seek both videos" aria-valuemin="0" aria-valuemax="${dur}" aria-valuenow="0">`;
    ex.sources.forEach((src) => {
      h += `<div class="bc-group" data-src="${src.id}"><div class="bc-gname">${esc(src.name)}` +
        MODELS.map((M) => (SHOW_REASONS && src.note[M.key] && !allRight(src.verdict[M.key])
          ? `<span class="bc-gnote" style="--m:${M.color};--mt:${M.text}"><b>${M.name}:</b> ${esc(src.note[M.key])}</span>` : '')).join('') +
        '</div>' + lane('gt', 'Ground truth', src.windows, '#333333', dur, '');
      MODELS.forEach((M) => {
        // the model's lane for this sound: its matched prediction, else the one overlapping it most (u.lanes, from the build)
        const ws = mergeW(ex.models[M.key].filter((u) => (u.lanes || [u.source]).includes(src.id)).flatMap((u) => u.bars.map((b) => [b.s, b.e])));
        // WHEN mark: matched in the official When-level matching (independent of What / Where), always shown
        const ok = src.verdict[M.key].when === true;
        h += lane(M.key, M.name, ws, M.color, dur, ` data-m="${M.key}" data-ok="${ok ? 1 : 0}" title="When: ${ok ? 'right' : 'wrong'}"`);
      });
      h += '</div>';
    });
    h += '<div class="bc-lane bc-ticks"><span class="bc-lane-label"></span><div class="bc-bars">';
    for (let s = 0; s <= Math.floor(dur); s += 2) h += `<span style="left:${pct(s / dur)}">${s}${s === 0 ? ' s' : ''}</span>`;
    h += '</div><span class="bc-lane-v"></span></div><div class="bc-phwrap" aria-hidden="true"><b class="bc-playhead"></b></div></div>';
    return h;
  }

  // WHAT: the key phrase of a caption in a sound's row, light green when the judge says this prediction names that sound,
  // light red when it does not (u.what[sound]; unknown = unmarked); the row label names the ground-truth sound. The phrase:
  // the row's key for this model, or, in a row repeating a caption from another row, the caption's own (u.keyFor[sound]);
  // a row with several captions of one model may list several keys: the first one found in a caption is marked
  function markKey(html, key, what) {
    if (!key || what === null || what === undefined) return html;
    const re = [].concat(key).map((k) => new RegExp(esc(k).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')).find((r) => r.test(html));
    return re ? html.replace(re, (k) => `<span class="bc-key ${what ? 'is-ok' : 'is-bad'}">${k}</span>`) : html;
  }

  // the box tag of an item: the ground-truth sound it is scored against (its primary sound's short name, right or wrong),
  // so a box points to its caption row; an extra tied to no sound keeps the model's own tag (u.tag, from the build)
  const tagOf = (ex, m, u) => {
    const src = u.primary ? ex.sources.find((x) => x.id === u.primary) : null;
    return src ? src.short : (u.tag || '');
  };

  // ---- captions: always on, one row per ground-truth sound (each model's caption for it side by side), extras last ----
  function capText(ex, m, u, b, sid) {
    let txt;
    if (u.kind === 'speech') {
      const who = u.name ? esc(u.name.replace(/,? wearing [^,;]*/, '')) : '<span class="bc-unnamed">Speech, speaker not named</span>';
      txt = who + (b && b.text ? `: <q>${esc(b.text)}</q>` : '');
    } else txt = esc(u.name || '');
    const row = sid || u.primary;
    const src = ex.sources.find((x) => x.id === row);
    const key = (row !== u.primary && u.keyFor && u.keyFor[row]) || (src && src.key && src.key[m]);
    txt = markKey(txt, key, u.what ? u.what[row] : null);
    return txt;
  }
  function capRows(ex) {
    const rows = ex.sources.map((src) => ({ name: src.name, units: MODELS.map((M) => ex.models[M.key].map((u, ui) => [u, ui])
      .filter(([u]) => (u.lanes || [u.source]).includes(src.id))) }));
    const extra = MODELS.map((M) => ex.models[M.key].map((u, ui) => [u, ui]).filter(([u]) => !(u.lanes || [u.source]).filter(Boolean).length));
    if (extra.some((x) => x.length)) rows.push({ name: 'Other sounds', units: extra });
    return rows;
  }
  // row / line counts of a clip (for a stable caption-block height across clips)
  function capSize(ex) {
    const rows = capRows(ex);
    return { rows: rows.length, d: rows.reduce((n, r) => n + Math.max(1, ...r.units.map((x) => x.length)), 0),
      m: rows.reduce((n, r) => n + r.units.reduce((k, x) => k + Math.max(1, x.length), 0), 0) };
  }
  function capRowsHtml(ex) {
    const size = window.BENCH_EXAMPLES.map(capSize).reduce((a, b) => ({ rows: Math.max(a.rows, b.rows), d: Math.max(a.d, b.d), m: Math.max(a.m, b.m) }));
    let h = `<div class="bc-caprows" style="--rows:${size.rows};--dlines:${size.d};--mlines:${size.m}">`;
    const rows = capRows(ex);
    const rowOf = (u) => Math.max(0, ex.sources.findIndex((x) => x.id === u.primary));
    rows.forEach((r, ri) => {
      h += `<div class="bc-caprow"><span class="bc-rowname">${esc(r.name)}</span><div class="bc-grid2 bc-rowcells">`;
      MODELS.forEach((M, mi) => {
        // the row's ground-truth sound above each model's caption (desktop; on a phone the shared row name heads the pair)
        h += `<div class="bc-cell" data-m="${M.key}" style="--m:${M.color};--mt:${M.text}"><span class="bc-cmodel">${M.name}</span><span class="bc-crow">${esc(r.name)}</span>`;
        if (!r.units[mi].length) h += `<p class="bc-cline is-none" data-m="${M.key}">No caption for this sound</p>`;
        r.units[mi].forEach(([u, ui]) => {
          // a prediction covering several sounds: its caption in each of their rows, the key phrase judged for THAT row's
          // sound (u.what[sound]); rows other than its own (u.primary) add a small note pointing to it
          const home = u.primary ? rowOf(u) : ri, same = home !== ri;
          const sid = ex.sources[ri] ? ex.sources[ri].id : null;
          h += `<p class="bc-cline${same ? ' is-same' : ''}" data-m="${M.key}" data-u="${ui}"${sid ? ` data-src="${sid}"` : ''}><i></i><span class="bc-ctext">` +
            capText(ex, M.key, u, u.bars[0], sid) + '</span>' +
            (same ? `<span class="bc-samenote">(same prediction as ${home < ri ? 'above' : 'below'})</span>` : '') + '</p>';
        });
        h += '</div>';
      });
      h += '</div></div>';
    });
    return h + '</div>';
  }

  // a small ✓ / ✗ badge at the top-right corner of a box (Where verdict); null removes it
  function setBadge(box, where) {
    let b = box.querySelector(':scope > .bc-wb');
    if (where !== true && where !== false) { if (b) b.remove(); return; }
    if (!b) { b = SB.el('span', 'bc-wb'); b.setAttribute('aria-hidden', 'true'); box.appendChild(b); }
    const st = where ? 'ok' : 'bad';
    if (b.dataset.st !== st) { b.dataset.st = st; b.className = `bc-wb is-${st}`; b.innerHTML = ICON[st]; }
    // on a box narrower than its tag the badge moves right, past the tag's end (never over the tag); width measured once per tag
    const lab = box.querySelector(':scope > .sb-box-label'), lt = lab ? lab.textContent : '';
    if (lab && (b.dataset.lt !== lt || !+b.dataset.lw)) {
      const lw = lab.offsetWidth;
      b.dataset.lt = lt; b.dataset.lw = lw; b.style.setProperty('--lw', `${lw}px`);
    }
  }

  function mount(el) {
    const exs = window.BENCH_EXAMPLES;
    el.classList.add('bc');
    el.innerHTML = '<div class="bc-card"></div>' +
      '<div class="sb-strip bc-strip" role="group" aria-label="Example clips">' + exs.map((e, i) =>
        `<button class="sb-thumb" type="button" data-i="${i}" title="${esc(e.title)}" aria-label="Example ${i + 1}: ${esc(e.title)} (${esc(e.scenario.toLowerCase())})" aria-pressed="false">` +
        `<img src="${esc(e.video.poster)}" alt="" loading="lazy"></button>`).join('') + '</div>';
    const card = el.querySelector('.bc-card');
    SB.stripNav(el.querySelector('.bc-strip'), 'examples');
    let ex = null, pair = null, idx = -1, near = false, inView = false, userPaused = false, soundOn = false;
    const q = (s) => card.querySelector(s);

    // everything that follows the clock: playhead, time, lane verdicts (lit once the sound has started), boxes, captions
    function frame(t, force) {
      const dur = ex.duration;
      q('.bc-playhead').style.left = pct(t / dur);
      q('.bc-time').textContent = `${t.toFixed(1)} / ${dur.toFixed(1)} s`;
      q('.bc-ruler').setAttribute('aria-valuenow', t.toFixed(1));
      card.querySelectorAll('.bc-group').forEach((g) => {
        const src = ex.sources.find((x) => x.id === g.dataset.src);
        g.classList.toggle('is-sounding', !!activeBar(src.bars, t));
      });
      MODELS.forEach((M) => {
        const col = q(`.bc-vcol[data-m="${M.key}"]`);
        // WHERE per frame: a model box (the first of an item) carries the mark of the nearest annotated frame of its sound
        // (u.primary) where the model gave a box: ✓ ok / ✗ bad; none when unknown or for a display-only caption (u.scored false)
        const items = [], boxedFor = new Set();
        ex.models[M.key].forEach((u) => {
          const src = u.primary && u.scored !== false ? ex.sources.find((x) => x.id === u.primary) : null;
          const m = src ? markAt(src.whereFrames && src.whereFrames[M.key], t, true) : null;
          const w = m === 'ok' ? true : (m === 'bad' ? false : null);
          boxesAt(u, t).forEach((box, k) => {
            items.push({ box, color: M.color, label: k ? '' : tagOf(ex, M.key, u), where: k ? null : w });
            if (src) boxedFor.add(src.id);
          });
        });
        const ov = col.querySelector('.bc-ov');
        SB.renderBoxes(ov, items);
        items.forEach((it, i) => setBadge(ov.children[i], it.where));
        // the ground-truth box gets the ✗ while the model draws no box for this sound and the nearest annotated frame of the
        // sound is on screen without a box from the model
        const gt = [];
        ex.sources.forEach((src) => boxesAt(src, t).forEach((box, k) => gt.push({ box,
          where: !k && !boxedFor.has(src.id) && markAt(src.whereFrames && src.whereFrames[M.key], t) === 'miss' ? false : null })));
        const gov = col.querySelector('.bc-gtov');
        while (gov.children.length < gt.length) gov.appendChild(SB.el('div', 'bc-gtbox'));
        while (gov.children.length > gt.length) gov.removeChild(gov.lastChild);
        gt.forEach((g, i) => {
          const b = g.box;
          gov.children[i].style.cssText = `left:${b[0] / 10}%;top:${b[1] / 10}%;width:${(b[2] - b[0]) / 10}%;height:${(b[3] - b[1]) / 10}%`;
          gov.children[i].classList.toggle('label-inside', b[1] < 60);
          setBadge(gov.children[i], g.where);
        });
      });
      // captions: all always shown; the ones sounding now are highlighted; a speech line shows its current (else last) phrase
      card.querySelectorAll('.bc-cline[data-u]').forEach((p) => {
        const u = ex.models[p.dataset.m][+p.dataset.u];
        const b = activeBar(u.bars, t);
        p.classList.toggle('is-on', !!b);
        if (u.kind !== 'speech') return;
        const bi = b ? u.bars.indexOf(b) : Math.max(0, u.bars.filter((x) => x.s <= t).length - 1);
        if (force || p.dataset.b !== String(bi)) { p.dataset.b = String(bi); p.querySelector('.bc-ctext').innerHTML = capText(ex, p.dataset.m, u, u.bars[bi], p.dataset.src); }
      });
    }

    function setPlayIcon() {
      const b = q('.bc-play');
      const playing = !!(pair && pair.want);
      b.innerHTML = playing ? ICON.pause : ICON.play;
      b.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    }

    function loadMedia() {
      if (!near || !pair || pair.loaded) return;
      pair.loaded = true;
      const [va, vb] = [pair.a, pair.b];
      va.poster = vb.poster = ex.video.poster;
      va.preload = vb.preload = 'auto';
      const shown = ex;
      clipUrl(ex).then((u) => { if (ex !== shown) return; va.src = u; vb.src = u; });
    }

    function show(i, autoplay) {
      if (i === idx) return;
      if (pair) pair.pause();
      idx = i; ex = exs[i];
      card.innerHTML = cardHtml(ex);
      el.querySelectorAll('.bc-strip .sb-thumb').forEach((b) => {
        const on = +b.dataset.i === i;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      });
      const [va, vb] = card.querySelectorAll('video');
      va.muted = !soundOn;
      pair = new SyncPair(va, vb, (t) => frame(t));
      el.bcPair = pair;  // for tests
      va.addEventListener('play', setPlayIcon);
      va.addEventListener('pause', setPlayIcon);
      loadMedia();
      q('.bc-play').addEventListener('click', () => {
        if (pair.want) { userPaused = true; pair.pause(); } else { userPaused = false; pair.play(); }
        setPlayIcon();
      });
      q('.bc-restart').addEventListener('click', () => { userPaused = false; pair.seek(0); pair.play(); setPlayIcon(); });
      const snd = q('.bc-sound');
      const paintSound = () => {
        snd.innerHTML = (soundOn ? ICON.soundOn : ICON.soundOff) + `<span>${soundOn ? 'Sound on' : 'Sound off'}</span>`;
        snd.setAttribute('aria-pressed', String(soundOn));
      };
      paintSound();
      snd.addEventListener('click', () => { soundOn = !soundOn; va.muted = !soundOn; paintSound(); });
      const ruler = q('.bc-ruler'), wrap = q('.bc-phwrap');
      let dragging = false, resume = false;
      const tAt = (x) => { const r = wrap.getBoundingClientRect(); return r.width ? Math.max(0, Math.min(ex.duration - 0.05, (x - r.left) / r.width * ex.duration)) : 0; };
      ruler.addEventListener('pointerdown', (e) => {
        dragging = true; resume = pair.want; if (resume) pair.pause();
        if (ruler.setPointerCapture && e.pointerId != null) { try { ruler.setPointerCapture(e.pointerId); } catch (_) { /* synthetic event */ } }
        pair.seek(tAt(e.clientX));
      });
      ruler.addEventListener('pointermove', (e) => { if (dragging) pair.seek(tAt(e.clientX)); });
      const end = () => { if (!dragging) return; dragging = false; if (resume) pair.play(); setPlayIcon(); };
      ruler.addEventListener('pointerup', end);
      ruler.addEventListener('pointercancel', end);
      ruler.addEventListener('keydown', (e) => {
        const d = e.key === 'ArrowRight' ? 0.5 : e.key === 'ArrowLeft' ? -0.5 : 0;
        if (!d) return;
        e.preventDefault();
        pair.seek(Math.max(0, Math.min(ex.duration - 0.05, pair.t + d)));
      });
      frame(0, true);
      if (autoplay) pair.play();
      setPlayIcon();
    }

    el.querySelectorAll('.bc-strip .sb-thumb').forEach((b) => b.addEventListener('click', () => {
      show(+b.dataset.i, inView && !userPaused && !REDUCED);
    }));
    show(0, false);
    el.bench = { show, get pair() { return pair; }, get example() { return ex; } };

    if (!('IntersectionObserver' in window)) { near = true; loadMedia(); return; }
    // fetch media only when the section is close; play (muted) while in view, pause when scrolled away
    new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { near = true; loadMedia(); }
    }, { rootMargin: '600px 0px' }).observe(el);
    new IntersectionObserver((entries) => {
      inView = entries.some((e) => e.isIntersecting);
      if (inView && !userPaused && !REDUCED) { pair.play(); setPlayIcon(); }
      if (!inView && pair.want) { pair.pause(); setPlayIcon(); }
    }, { threshold: 0.35 }).observe(el);
  }

  mount(ROOT);
})();
