// Hero: SoundingBoxes' predictions on a clip in three labeled modules, played back in sync: Where (the video with each
// source boxed), What (the live output feed) and When (a full-width timeline, one lane per source), with a numbered
// clip strip below. Hovering a source in any module highlights it in all three. Needs sb-core.js and window.SB_CLIPS;
// the clips shown are listed in data-clips on #sb-hero.
(function () {
  'use strict';
  const SB = window.SB;
  const el = SB.el;
  const END_SLACK = 0.15;  // seconds before the clip end at which still-sounding rows count as finished
  const MODULES = {
    where: { name: 'Where', desc: 'Bounding boxes for each sound source' },
    what: { name: 'What', desc: 'Captions, speaker descriptions, and transcriptions' },
    when: { name: 'When', desc: 'Fine-grained timestamps for every sound event' },
  };

  function buildRows(clip) {
    const rows = [];
    clip.events.forEach(function (ev) {
      const bars = ev.bars.slice().sort(function (x, y) { return x.s - y.s; });
      let cur = null, lastText = '';
      bars.forEach(function (bar) {
        if (cur && Math.abs(bar.s - cur.rawE) < 0.05 && !bar.tx) {
          cur.pieces.push(bar);
          cur.rawE = Math.max(cur.rawE, bar.e);
          return;
        }
        const cont = ev.type === 'speech' && !bar.tx;
        if (bar.tx) lastText = bar.tx;
        cur = { ev: ev, pieces: [bar], s: bar.s, rawE: bar.e, text: ev.type === 'speech' ? (bar.tx || lastText) : ev.caption,
                cont: cont && !!lastText };
        rows.push(cur);
      });
    });
    rows.forEach(function (r) {
      // a looping video never reaches its duration, so a window lasting to the very end finishes just before it
      r.e = Math.min(r.rawE, clip.duration - END_SLACK);
    });
    rows.sort(function (a, b) { return a.s - b.s || a.ev.index - b.ev.index; });
    const merged = [];
    rows.forEach(function (r) {
      const prev = merged[merged.length - 1];
      if (prev && prev.ev === r.ev && prev.text === r.text) {
        prev.pieces = prev.pieces.concat(r.pieces);
        prev.rawE = Math.max(prev.rawE, r.rawE);
        prev.e = Math.max(prev.e, r.e);
        return;
      }
      merged.push(r);
    });
    return merged;
  }

  const fullLabel = SB.fullLabel;

  // Label popup (shared with the Explore player): SB.labelPop in sb-core.js.
  const addPop = function (owner, textEl, d) { SB.labelPop.add(owner, textEl, d); };
  const hidePop = function () { SB.labelPop.hide(); };
  const syncPops = function () { SB.labelPop.sync(); };

  // upcoming (not started) | active (inside the window) | finished (window ended).
  function rowState(row, t) {
    if (t >= row.e) return 'finished';
    return t >= row.s ? 'active' : 'upcoming';
  }

  // Rows shown at time t: active windows on top by start time, then upcoming ones (finished windows are gone).
  function visibleRows(rows, t) {
    const top = [], next = [];
    rows.forEach(function (r) {
      const st = rowState(r, t);
      if (st === 'active') top.push(r);
      else if (st === 'upcoming') next.push(r);
    });
    return top.concat(next);
  }

  function Hero(root, clips) {
    this.root = root;
    this.clips = clips.map(SB.prepareClip);
    this.clip = null;
    this.withSound = false;
    this.raf = 0;
    this.build();
    this.select(0);
  }

  Hero.prototype.build = function () {
    const self = this;
    const root = this.root;
    root.innerHTML = '';
    root.classList.add('sb-hero');

    this.stage = el('div', 'sb-stage sb-hero-stage');
    const v = this.video = el('video');
    v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true;
    v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('autoplay', ''); v.setAttribute('loop', '');
    v.preload = 'auto';
    this.overlay = el('div', 'sb-overlay');
    this.unmute = el('button', 'sb-unmute');
    this.unmute.type = 'button';
    this.unmute.innerHTML = SB.speakerIcon(false) + '<span>Play with sound</span>';  // muted now; a click turns sound on
    this.unmute.setAttribute('aria-label', 'Play with sound');
    this.unmute.addEventListener('click', function () { self.startWithSound(); });
    this.stage.appendChild(v);
    this.stage.appendChild(this.overlay);
    this.stage.appendChild(this.unmute);

    const out = el('div', 'sb-hero-out');
    this.scroller = el('div', 'sb-hero-scroll');
    this.speakersEl = el('div', 'sb-hero-speakers');
    this.listEl = el('ol', 'sb-hero-list');
    this.scroller.appendChild(this.speakersEl);
    this.scroller.appendChild(this.listEl);
    out.appendChild(this.scroller);

    this.timelineEl = el('div', 'sb-hero-timeline');
    SB.barTooltip(this.timelineEl);

    const grid = this.grid = el('div', 'sb-hero-grid');
    grid.appendChild(this.module('where', this.stage));
    grid.appendChild(this.module('what', out));
    const when = this.module('when', this.timelineEl);
    // the Explore player's timeline legend (SB.timelineLegend), right-aligned in the When header right above the chart
    this.legendEl = SB.timelineLegend(false);
    when.querySelector('.sb-hmod-head').appendChild(this.legendEl);
    grid.appendChild(when);
    root.appendChild(grid);

    this.strip = el('div', 'sb-hero-strip');
    this.clips.forEach(function (c, i) {
      const b = el('button', 'sb-hthumb');
      b.type = 'button';
      b.title = c.title;
      b.setAttribute('aria-label', c.title);
      const frame = el('span', 'sb-hthumb-frame');
      const tv = el('video');
      tv.muted = true; tv.loop = true; tv.playsInline = true; tv.preload = 'none';
      tv.setAttribute('muted', ''); tv.setAttribute('playsinline', '');
      tv.poster = SB.stripImage(c);
      frame.appendChild(tv);
      b.appendChild(frame);
      b.addEventListener('mouseenter', function () {
        if (!tv.getAttribute('src')) tv.src = c.thumb || c.video;
        tv.play().catch(function () {});
      });
      b.addEventListener('mouseleave', function () {  // back to the still's moment
        tv.pause();
        try { tv.currentTime = c.thumbPosterT || 0; } catch (_) { /* no-op */ }
      });
      b.addEventListener('click', function () { self.select(i); });
      self.strip.appendChild(b);
    });
    root.appendChild(this.strip);
    SB.stripNav(this.strip, 'clips');

    const tick = function () { self.update(); if (!v.paused && !v.ended) self.raf = requestAnimationFrame(tick); };
    SB.watchPoster(this.stage, v);
    v.addEventListener('play', function () {
      if (!self.win) self.selectedBar = null;  // playing on normally: no event is picked any more
      cancelAnimationFrame(self.raf); self.raf = requestAnimationFrame(tick);
    });
    v.addEventListener('pause', function () { if (!self.stopping) self.cancelWindow(); });
    this.stage.addEventListener('click', function (e) {
      if (v.controls || !v.paused || e.target.closest('.sb-unmute')) return;
      v.play().catch(function () {});
    });
    ['pause', 'seeked', 'timeupdate', 'loadedmetadata'].forEach(function (e) {
      v.addEventListener(e, function () { self.update(); });
    });
    v.addEventListener('seeking', function () { self.instant = true; });

    this.bindScrub();
  };

  // One labeled module: header (italic name + descriptor) and its body.
  Hero.prototype.module = function (key, body) {
    const m = MODULES[key];
    const box = el('section', 'sb-hmod sb-hmod-' + key);
    box.dataset.module = key;
    box.setAttribute('aria-label', m.name + ': ' + m.desc);
    const head = el('header', 'sb-hmod-head');
    head.appendChild(el('em', 'sb-hmod-name', m.name));
    head.appendChild(el('span', 'sb-hmod-desc', m.desc));
    box.appendChild(head);
    const wrap = el('div', 'sb-hmod-body');
    wrap.appendChild(body);
    box.appendChild(wrap);
    return box;
  };

  Hero.prototype.startWithSound = function () {
    this.withSound = true;
    const v = this.video;
    v.muted = false;
    v.controls = true;
    try { v.currentTime = 0; } catch (_) { /* not ready */ }
    v.play().catch(function () {});
    this.unmute.classList.add('is-hidden');
  };

  Hero.prototype.select = function (i) {
    const self = this;
    const c = this.clips[i];
    if (!c || c === this.clip) return;
    this.clip = c;
    this.switching = true;
    Array.prototype.forEach.call(this.strip.children, function (b, j) { b.classList.toggle('is-active', j === i); });
    const v = this.video;
    v.pause();
    v.poster = c.poster;
    this.stage.classList.add('is-poster');
    this.stage.style.aspectRatio = c.width + ' / ' + c.height;
    const start = function (url) {
      if (self.clip !== c) return;
      v.src = url;
      v.muted = !self.withSound;
      v.load();
      v.play().catch(function () {});
    };
    const pending = SB.seekableUrl(c.video);
    if (pending.sync) start(pending.sync);
    else { v.removeAttribute('src'); v.load(); pending.then(start); }
    this.renderOutput();
    this.cancelWindow();
    this.selectedBar = null;
    this.progress = timeline(this.timelineEl, c, function (bar) { self.playWindow(bar); });
    hidePop();
    syncPops();
    this.switching = false;
    this.update(0);
  };

  Hero.prototype.renderOutput = function () {
    const self = this;
    const c = this.clip;
    this.rows = buildRows(c);
    this.speakersEl.innerHTML = '';
    this.speakerCards = {};
    c.events.forEach(function (ev) {
      if (ev.type !== 'speech' || !ev.speaker || self.speakerCards[ev.speaker]) return;
      const card = el('div', 'sb-hspeaker');
      card.style.setProperty('--c', ev.color);
      card.appendChild(el('b', null, ev.speaker));
      const text = el('span', 'sb-hspeaker-text', fullLabel(ev));  // the full label, wrapping (at most three lines)
      card.appendChild(text);
      addPop(card, text, { text: fullLabel(ev), who: ev.speaker, color: ev.color });
      card.dataset.src = ev.index;
      self.speakersEl.appendChild(card);
      self.speakerCards[ev.speaker] = { el: card, ev: ev };
    });
    this.speakersEl.style.display = Object.keys(this.speakerCards).length ? '' : 'none';
    this.listEl.innerHTML = '';
    this.rows.forEach(function (r) {
      const li = el('li', 'sb-hrow' + (r.ev.type === 'speech' ? ' is-speech' : ' is-sound'));
      li.style.setProperty('--c', r.ev.color);
      const head = el('div', 'sb-hrow-head');
      head.appendChild(el('b', null, r.ev.type === 'speech' && r.ev.speaker ? r.ev.speaker : (SB.TYPE_NAMES[r.ev.type] || r.ev.type)));
      r.timeEl = el('span', 'sb-hrow-time');
      r.visEl = el('span', 'sb-hrow-vis');
      head.appendChild(r.timeEl);
      head.appendChild(r.visEl);
      li.appendChild(head);
      r.textEl = el('div', 'sb-hrow-text' + (r.ev.type === 'speech' ? ' is-speech' : ''));
      li.appendChild(r.textEl);
      li.addEventListener('click', function () { self.seek(r.s); });
      li.dataset.src = r.ev.index;
      r.li = li; r.state = null; r.textKey = null; r.headKey = null;
    });
    this.lastT = null;
    this.instant = true;
  };

  Hero.prototype.seek = function (t) {
    const v = this.video;
    this.cancelWindow();
    this.selectedBar = null;
    this.instant = true;
    try { v.currentTime = t; } catch (_) { /* not seekable yet */ }
    if (v.paused) v.play().catch(function () {});
    this.update(t);
  };

  Hero.prototype.update = function (tOverride) {
    const c = this.clip;
    if (!c || this.switching) return;  // media events fired while select() swaps clips
    const t = tOverride != null ? tOverride : (this.video.currentTime || 0);
    // an event window plays to its end and stops exactly there (also when the looping video wrapped past the clip end)
    if (this.win && !this.video.paused && tOverride == null && (t >= this.win.e - 0.004 || t < this.win.s - 0.1)) {
      this.stopWindow();
      return;
    }
    SB.drawBoxes(this.overlay, c, t);
    this.tagBoxes(t);
    this.progress.update(t, this.selectedBar);
    const speaking = {};
    const rows = this.rows;
    rows.forEach(function (r) {
      const st = rowState(r, t);
      if (st === 'finished') return;
      if (st !== r.state) {
        r.li.classList.remove('upcoming', 'active');
        r.li.classList.add(st);
        r.state = st;
      }
      if (st === 'active' && r.ev.speaker) speaking[r.ev.speaker] = true;
      let piece = r.pieces[0];
      r.pieces.forEach(function (x) { if (x.s <= t) piece = x; });
      let text;
      if (r.ev.type === 'speech') {
        text = '\u201c' + (r.cont ? '\u2026' : '') + r.text + '\u201d';
      } else {
        text = r.text;
      }
      const headKey = r.s.toFixed(1) + '\u2013' + r.rawE.toFixed(1) + ' s|' + (piece.on ? 'on' : 'off');
      if (text !== r.textKey) { r.textEl.textContent = text; r.textKey = text; }
      if (headKey !== r.headKey) {
        const parts = headKey.split('|');
        r.timeEl.textContent = parts[0];
        r.visEl.className = 'sb-hrow-vis ' + parts[1];
        r.visEl.textContent = parts[1] === 'on' ? 'on screen' : 'off screen';
        r.headKey = headKey;
      }
    });
    Object.keys(this.speakerCards).forEach(function (k) {
      this.speakerCards[k].el.classList.toggle('is-speaking', !!speaking[k]);
    }, this);
    // playback steps are small; a seek, loop restart or clip switch jumps -> rebuild without animation
    const jump = this.instant || this.lastT === null || t < this.lastT - 0.05 || t > this.lastT + 0.75;
    this.instant = false;
    this.lastT = t;
    this.place(visibleRows(rows, t), !jump);
  };

  // Tag each drawn box with its source (same order as SB.drawBoxes).
  Hero.prototype.tagBoxes = function (t) {
    const boxes = this.overlay.children;
    let k = 0;
    this.clip.events.forEach(function (ev) {
      ev.bars.forEach(function (bar) {
        SB.boxesAt(bar, t).forEach(function () {
          const d = boxes[k++];
          if (d) d.dataset.src = ev.index;
        });
      });
    });
  };

  // Scrubbing on the When timeline (SB.bindScrub, shared with the results player): drag the playhead, or press / drag
  // anywhere on the tracks (a press on a span that does not move keeps its click = jump to the span start); the video
  // follows live and is paused while dragging, then resumes if it was playing. Keyboard: the playhead is a slider
  // (Left / Right = -/+ 0.5 s, Home / End).
  Hero.prototype.bindScrub = function () {
    const self = this;
    this.scrub = SB.bindScrub({
      el: this.timelineEl, root: this.root, video: this.video,
      duration: function () { return self.clip ? self.clip.duration : 0; },
      scrubTo: function (t) { self.scrubTo(t); },
      // no compatibility click after a touch press (the rows above move under the finger when the time jumps)
      noTouchClick: true,
      onStart: function () { self.cancelWindow(); self.selectedBar = null; },
      // a press released on a bar without moving (mouse click or tap) plays just that event; the pointer capture of
      // the scrub retargets the click itself to the timeline, so the bar never gets a click event
      onTap: function (barEl) { if (barEl.sbBar) self.playWindow(barEl.sbBar); },
    });
  };

  // Play just one event window, as in the Explore player (SBPlayer.playWindow): seek to its start, play, pause exactly
  // at its end (Hero.update); a scrub, another bar, a row click, a clip switch or a pause cancels it.
  Hero.prototype.playWindow = function (bar) {
    const v = this.video;
    this.win = { s: bar.s, e: Math.min(bar.e, this.clip.duration - 0.05) };
    this.selectedBar = bar;
    this.instant = true;
    try { v.currentTime = bar.s; } catch (_) { /* not seekable yet */ }
    if (v.paused) v.play().catch(function () {});
    this.update(bar.s);
  };

  Hero.prototype.cancelWindow = function () { this.win = null; };

  Hero.prototype.stopWindow = function () {
    const e = this.win.e;
    this.win = null;
    this.stopping = true;
    this.video.pause();
    this.stopping = false;
    try { this.video.currentTime = e; } catch (_) { /* not seekable */ }
    this.update(e);
  };

  // Seek without changing the play state (scrubbing, keyboard).
  Hero.prototype.scrubTo = function (t) {
    this.instant = true;
    try { this.video.currentTime = t; } catch (_) { /* not seekable yet */ }
    this.update(t);
  };

  // Put the visible rows in order. Animated: finished rows slide up and fade out, moved rows glide (FLIP).
  Hero.prototype.place = function (want, animate) {
    const list = this.listEl;
    const wantLis = want.map(function (r) { return r.li; });
    const current = Array.prototype.filter.call(list.children, function (li) { return !li.classList.contains('leaving'); });
    const same = current.length === wantLis.length && current.every(function (li, i) { return li === wantLis[i]; });
    if (same) return;
    if (!animate) {
      list.innerHTML = '';
      wantLis.forEach(function (li) {
        li.classList.remove('leaving', 'go');
        li.style.transform = ''; li.style.transition = ''; li.style.top = '';
        list.appendChild(li);
      });
      this.clipCheck();
      return;
    }
    const keep = new Set(wantLis);
    const first = new Map();
    current.forEach(function (li) { first.set(li, li.getBoundingClientRect().top); });
    current.forEach(function (li) {
      if (keep.has(li)) return;
      li.style.top = li.offsetTop + 'px';  // .leaving is absolutely positioned, so it leaves the flow in place
      li.classList.add('leaving');
      void li.offsetHeight;
      li.classList.add('go');
      setTimeout(function () { if (li.classList.contains('leaving') && li.parentNode === list) list.removeChild(li); }, 400);
    });
    wantLis.forEach(function (li) { list.appendChild(li); });
    wantLis.forEach(function (li) {
      if (!first.has(li)) return;
      const dy = first.get(li) - li.getBoundingClientRect().top;
      if (Math.abs(dy) < 0.5) return;
      li.style.transition = 'none';
      li.style.transform = 'translateY(' + dy + 'px)';
    });
    void list.offsetHeight;
    wantLis.forEach(function (li) {
      if (!li.style.transform) return;
      li.style.transition = 'transform 350ms ease, opacity 0.2s';
      li.style.transform = '';
    });
    this.clipCheck();
  };

  // Fade the bottom edge when upcoming rows are cut off (the panel never scrolls).
  Hero.prototype.clipCheck = function () {
    const sc = this.scroller;
    sc.classList.toggle('is-clipped', sc.scrollHeight > sc.clientHeight + 2);
  };

  // Full-width printed-chart timeline: hairline axis with ticks, one lane per source labeled like its box tag
  // (S1 / sfx / music ...) plus a short descriptor, solid (on screen) / hatched (off screen) spans (raised, with a
  // pointer tooltip, like the player's; no cursor icon at the lane end), dotted scene cuts, playhead; click a span or
  // the track to seek, drag to scrub (Hero.bindScrub). Returns {update(t)}.
  function timeline(container, clip, onPlay) {
    container.innerHTML = '';
    const pct = function (t) { return Math.max(0, Math.min(100, t / clip.duration * 100)) + '%'; };
    const axis = el('div', 'sb-axis');
    axis.appendChild(el('div', 'sb-lane-label'));
    const axisTrack = el('div', 'sb-track');
    const step = clip.duration > 20 ? 5 : (clip.duration > 8 ? 2 : 1);
    for (let t = 0; t <= clip.duration + 1e-6; t += step / 2) {
      const major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
      const tk = el('span', 'sb-tick' + (major ? ' major' : ''));
      tk.style.left = pct(t);
      if (major) tk.appendChild(el('span', null, Math.round(t) + ' s'));
      axisTrack.appendChild(tk);
    }
    axis.appendChild(axisTrack);
    container.appendChild(axis);
    const bars = [];
    clip.events.slice().sort(function (a, b) {
      const f = function (ev) { return ev.bars.reduce(function (m, x) { return Math.min(m, x.s); }, Infinity); };
      return f(a) - f(b) || a.index - b.index;
    }).forEach(function (ev) {
      const lane = el('div', 'sb-lane');
      lane.dataset.src = ev.index;
      lane.style.setProperty('--c', ev.color);
      const label = el('div', 'sb-lane-label');
      label.appendChild(el('b', 'sb-lane-who', SB.boxLabel(clip, ev)));
      const desc = el('span', 'sb-lane-desc', fullLabel(ev));  // uncut text; CSS ellipsis only where the column is short
      label.appendChild(desc);
      addPop(label, desc, { text: fullLabel(ev), who: SB.boxLabel(clip, ev), color: ev.color });
      lane.appendChild(label);
      const track = el('div', 'sb-track');  // a press here seeks / scrubs (Hero.bindScrub)
      ev.bars.forEach(function (bar) {
        const b = el('div', 'sb-bar' + (bar.on ? '' : ' off'));
        b.style.left = pct(bar.s);
        b.style.width = ((bar.e - bar.s) / clip.duration * 100) + '%';
        // as in the Explore player (SBPlayer.bindBar): a click / tap (Hero.bindScrub onTap) or Enter / Space plays just
        // this event; the bar is a focusable button
        b.dataset.tip = SB.boxLabel(clip, ev) + ' \u00B7 ' + bar.s.toFixed(1) + '\u2013' + bar.e.toFixed(1) + ' s \u00B7 click to play this event';
        b.tabIndex = 0;
        b.setAttribute('role', 'button');
        b.setAttribute('aria-label', ev.lane + ', ' + SB.fmt(bar.s) + ' to ' + SB.fmt(bar.e) + ': play this event');
        b.sbBar = bar;
        b.addEventListener('keydown', function (e) {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          onPlay(bar);
        });
        bars.push({ el: b, bar: bar });
        track.appendChild(b);
      });
      lane.appendChild(track);
      container.appendChild(lane);
    });
    const marks = el('div', 'sb-marks');
    (clip.cuts || []).forEach(function (t) {
      const m = el('div', 'sb-cut'); m.style.left = pct(t); m.title = 'scene cut at ' + SB.fmt(t); marks.appendChild(m);
    });
    // the playhead is a draggable, focusable slider (SB.playhead, scrubbed by SB.bindScrub)
    const head = SB.playhead(clip.duration);
    marks.appendChild(head);
    container.appendChild(marks);
    return {
      update: function (t, selected) {
        head.setTime(t);
        bars.forEach(function (b) {
          b.el.classList.toggle('is-active', SB.isActive(b.bar, t));
          b.el.classList.toggle('is-selected', b.bar === selected);
        });
      },
    };
  }

  function init() {
    const root = document.getElementById('sb-hero');
    if (!root || !window.SB_CLIPS) return;
    const want = (root.dataset.clips || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    const byId = {};
    window.SB_CLIPS.forEach(function (c) { byId[c.id] = c; });
    const clips = want.length ? want.map(function (id) { return byId[id]; }).filter(Boolean) : window.SB_CLIPS.slice(0, 3);
    if (clips.length) window.sbHero = new Hero(root, clips);
  }
  SB.Hero = Hero;
  SB.heroRows = buildRows;
  SB.heroRowState = rowState;
  SB.heroVisibleRows = visibleRows;
  SB.heroLabelPop = SB.labelPop;  // (name kept for the hero tests)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
