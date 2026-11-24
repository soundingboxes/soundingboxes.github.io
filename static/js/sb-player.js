(function () {
  'use strict';
  const SB = window.SB;
  const el = SB.el;
  const fmt = SB.fmt;
  const LABELS = { open: 'Describe everything', time: 'Box any moment', query: 'Search for a sound' };
  const MODES = ['open', 'time', 'query'];
  const KIND_LABEL = { speaker: 'speaker', quote: 'quote', sound: 'sound', absent: 'absent' };
  const FALLBACK_COLOR = '#6b7280';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function media(q) { return !!(window.matchMedia && window.matchMedia(q).matches); }
  function isTouch() { return media('(hover: none)') || media('(pointer: coarse)'); }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function heardAt(bar, t) { return bar.s - 1e-6 <= t && t <= bar.e + 1e-6; }
  function firstStart(ev) { return ev.bars.reduce(function (m, b) { return Math.min(m, b.s); }, Infinity); }
  function who(ev) { return ev.type === 'speech' && ev.speaker ? ev.speaker : (SB.TYPE_NAMES[ev.type] || ev.type); }

  function ranges(ev) {
    const out = [];
    ev.bars.slice().sort(function (a, b) { return a.s - b.s; }).forEach(function (b) {
      const last = out[out.length - 1];
      if (last && Math.abs(b.s - last.e) < 0.05 && !b.tx) { last.e = b.e; last.on = last.on || b.on; return; }
      out.push({ s: b.s, e: b.e, on: b.on, tx: b.tx });
    });
    return out;
  }

  function magnifier() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('class', 'sb-field-icon');
    svg.setAttribute('aria-hidden', 'true');
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('cx', '6.5'); c.setAttribute('cy', '6.5'); c.setAttribute('r', '4.5');
    const l = document.createElementNS(SVG_NS, 'line');
    l.setAttribute('x1', '10'); l.setAttribute('y1', '10'); l.setAttribute('x2', '14.5'); l.setAttribute('y2', '14.5');
    svg.appendChild(c); svg.appendChild(l);
    return svg;
  }

  function SBPlayer(root, clips) {
    this.root = root;
    this.clips = clips.map(SB.prepareClip);
    this.clip = null;
    this.mode = 'open';
    this.touch = isTouch();
    this.items = [];
    this.hover = null;
    this.selected = null;
    this.armed = null;  // touch: the bar tapped once (a second tap jumps to it)
    this.shown = undefined;
    this.queryIdx = 0;
    this.pinT = null;
    this.raf = 0;
    this.build();
    this.select(0);
  }

  SBPlayer.prototype.build = function () {
    const self = this;
    const root = this.root;
    root.innerHTML = '';
    this.strip = el('div', 'sb-strip');
    this.clips.forEach(function (c, i) {
      const b = el('button', 'sb-thumb');
      b.type = 'button';
      b.title = c.title;
      b.setAttribute('aria-label', c.title);
      const img = el('img');
      img.src = SB.stripImage(c); img.alt = ''; img.loading = 'lazy';
      b.appendChild(img);
      b.addEventListener('click', function () { self.select(i); });
      self.strip.appendChild(b);
    });

    this.modeBar = el('div', 'sb-modes');
    this.modeBar.setAttribute('role', 'tablist');
    this.modeBtns = {};
    MODES.forEach(function (m) {
      const b = el('button', 'sb-mode', LABELS[m]);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.dataset.mode = m;
      b.addEventListener('click', function () { self.setMode(m); });
      self.modeBar.appendChild(b);
      self.modeBtns[m] = b;
    });
    root.appendChild(this.modeBar);

    const main = el('div', 'sb-main');
    const left = el('div', 'sb-left');
    this.stage = el('div', 'sb-stage');
    this.video = el('video');
    this.video.controls = true;
    this.video.playsInline = true;
    this.video.setAttribute('playsinline', '');
    this.video.preload = 'metadata';
    this.overlay = el('div', 'sb-overlay');
    this.badge = el('div', 'sb-mode-badge');  // wraps to two lines; still cut -> the label popup (setBadge)
    SB.labelPop.add(this.badge, this.badge, { text: '' });
    this.stage.appendChild(this.video);
    this.stage.appendChild(this.overlay);
    this.stage.appendChild(this.badge);
    left.appendChild(this.stage);
    this.chips = el('div', 'sb-chips');  // the input (query chips)
    left.appendChild(this.chips);
    main.appendChild(left);
    // the Output: always visible (same height as the video on wide screens; under it on narrow ones)
    this.details = el('aside', 'sb-details');
    const panel = el('div', 'sb-panel');
    this.detailsInner = el('div', 'sb-details-scroll');
    panel.appendChild(this.detailsInner);
    this.details.appendChild(panel);
    main.appendChild(this.details);
    root.appendChild(main);

    const legend = this.legendEl = SB.timelineLegend(true);  // shared with the hero's When module
    this.momentLegend = legend.querySelector('.sb-legend-moment');
    // the row right above the timeline: the hint (left) and the legend (right); stacked on phones
    const hint = el('p', 'sb-tl-hint');
    hint.appendChild(SB.pointerIcon('sb-tl-hint-icon'));
    this.hintText = document.createTextNode('');
    hint.appendChild(this.hintText);
    const row = this.tlBar = el('div', 'sb-tl-bar');
    row.appendChild(hint);
    row.appendChild(legend);
    root.appendChild(row);

    this.timeline = el('div', 'sb-timeline');
    root.appendChild(this.timeline);
    SB.barTooltip(this.timeline);
    this.bindScrub();
    root.appendChild(this.strip);  // clip strip under the player, like the hero's
    SB.stripNav(this.strip, 'clips');

    const v = this.video;
    const tick = function () { self.update(); if (!v.paused && !v.ended) self.raf = requestAnimationFrame(tick); };
    SB.watchPoster(this.stage, v);
    v.addEventListener('play', function () { cancelAnimationFrame(self.raf); self.raf = requestAnimationFrame(tick); });
    // a pause that is not the event window's own stop (the video's controls, scrubbing) ends the window
    v.addEventListener('pause', function () { if (!self.stopping) self.cancelWindow(); });
    ['pause', 'seeked', 'timeupdate', 'loadedmetadata', 'ended'].forEach(function (e) {
      v.addEventListener(e, function () { self.update(); });
    });
  };

  SBPlayer.prototype.select = function (i) {
    const self = this;
    const c = this.clips[i];
    if (!c || c === this.clip) return;
    SB.prepareClip(c);
    this.clip = c;
    this.queryIdx = 0;
    this.pinT = null;
    Array.prototype.forEach.call(this.strip.children, function (b, j) { b.classList.toggle('is-active', j === i); });
    const v = this.video;
    this.cancelWindow();
    v.pause();
    v.poster = c.poster;
    this.stage.classList.add('is-poster');
    // the video plays from an in-memory copy (SB.seekableUrl, as in the hero): seeking / scrubbing then works even when
    // the server ignores Range requests (python http.server)
    const pending = SB.seekableUrl(c.video);
    const start = function (url) {
      if (self.clip !== c) return;
      v.src = url;
      v.load();
    };
    if (pending.sync) start(pending.sync);
    else { v.removeAttribute('src'); v.load(); pending.then(start); }
    this.stage.style.aspectRatio = c.width + ' / ' + c.height;
    // a picture narrower than 16:9 (Violin and donkey: 4:3 with its side bars cropped) keeps the 16:9 stage height,
    // narrower and centred, so the timeline below does not jump when switching clips
    const ar = c.width / c.height;
    this.stage.style.width = ar < 16 / 9 - 0.01 ? (ar / (16 / 9) * 100).toFixed(3) + '%' : '';
    const has = !!c.modes;
    this.modeBtns.time.disabled = !has || !c.modes.dense;
    this.modeBtns.query.disabled = !has || !c.modes.queries.length;
    this.setMode(this.modeBtns[this.mode].disabled ? 'open' : this.mode);
  };

  // Open the player on a mode / clip / requested time or query (the "Three ways" columns).
  SBPlayer.prototype.show = function (mode, clipId, pick) {
    // a clip id no longer in the player (removed / replaced by its trimmed variant): window.SB_CLIP_ALIASES
    const alias = (window.SB_CLIP_ALIASES || {})[clipId];
    if (alias && !this.clips.some(function (c) { return c.id === clipId; })) {
      clipId = alias.to || this.clips[0].id;
      if (pick != null && mode !== 'query') pick = alias.to ? Math.max(0, pick + (alias.shift || 0)) : null;
      if (mode === 'query' && !alias.to) pick = null;
    }
    const i = this.clips.findIndex(function (c) { return c.id === clipId; });
    if (i >= 0) this.select(i);
    if (!this.modeBtns[mode].disabled) this.setMode(mode);
    if (mode === 'time' && pick != null) this.setPin(pick);
    if (mode === 'open' && pick != null) { this.video.pause(); this.seek(pick, false); }  // Describe at a given time
    if (mode === 'query' && pick != null) this.selectQuery(pick);
  };

  // Answer / time-query colors follow the open-mode source they belong to (same color for the same source).
  SBPlayer.prototype.srcColor = function (src) {
    const ev = src != null && src >= 0 ? this.clip.events[src] : null;
    return ev ? ev.color : FALLBACK_COLOR;
  };

  SBPlayer.prototype.setMode = function (mode) {
    const self = this;
    this.mode = mode;
    this.cancelWindow();
    this.hover = null;
    this.selected = null;
    this.armed = null;
    this.activeItem = null;
    this.shown = undefined;
    MODES.forEach(function (m) {
      const b = self.modeBtns[m];
      b.classList.toggle('is-active', m === mode);
      b.setAttribute('aria-selected', m === mode ? 'true' : 'false');
    });
    this.root.classList.remove('sb-mode-open', 'sb-mode-time', 'sb-mode-query');
    this.root.classList.add('sb-mode-' + mode);
    this.hintText.textContent = mode === 'time'
      ? (this.touch ? 'Tap or drag on the timeline to place a time; tap a bar twice to play just that event'
        : 'Click or drag on the timeline to place a time; click a bar to play just that event')
      : (this.touch ? 'Tap a bar for its full model output; tap it again to play just that event'
        : 'Hover over a bar for its full model output; click it to play just that event');
    this.buildView();
    this.renderChips();
    this.renderTimeline();
    if (mode === 'time') this.setPin(this.pinT != null ? this.pinT : this.clip.modes.dense.default);
    else if (mode === 'query') this.selectQuery(this.queryIdx);
    else { this.setBadge(''); this.update(); }
  };

  // What the timeline and the overlay show in the current mode.
  SBPlayer.prototype.buildView = function () {
    const self = this;
    const c = this.clip;
    const view = { lanes: [], boxClip: null };
    if (this.mode === 'open') {
      view.lanes = c.events;
    } else if (this.mode === 'time') {
      view.lanes = c.modes.dense.events.slice().sort(function (a, b) { return firstStart(a) - firstStart(b); });
      view.lanes.forEach(function (ev, i) { ev.index = i; ev.color = self.srcColor(ev.src); });
    } else {
      const q = c.modes.queries[this.queryIdx];
      q.events.forEach(function (ev) { ev.color = self.srcColor(ev.src); });
      view.lanes = q.events;  // only the events returned for the query (no other sources, not even greyed)
    }
    view.boxClip = { events: this.mode === 'time' ? [] : view.lanes, duration: c.duration, cuts: c.cuts };
    this.view = view;
  };

  // Input under the video: a search field holding the query chips (Search for a sound); nothing in the other modes.
  SBPlayer.prototype.renderChips = function () {
    const self = this;
    const box = this.chips;
    box.innerHTML = '';
    const c = this.clip;
    if (this.mode !== 'query') return;  // Box any moment: the timeline itself is the input
    // each query is a small search pill (magnifier + query), like the "Search for a sound" figure's search bar
    const field = el('div', 'sb-field sb-field-search');
    field.setAttribute('role', 'group');
    field.setAttribute('aria-label', LABELS.query);
    const chips = el('div', 'sb-field-chips');
    c.modes.queries.forEach(function (q, i) {
      const b = el('button', 'sb-chip sb-chip-' + q.kind);
      b.type = 'button';
      const icon = magnifier();
      icon.setAttribute('class', 'sb-chip-icon');
      b.appendChild(icon);
      b.appendChild(el('span', 'sb-chip-text', SB.chipLabel(q.label)));
      b.appendChild(el('span', 'sb-chip-kind', KIND_LABEL[q.kind] || q.kind));
      b.addEventListener('click', function () { self.selectQuery(i); });
      chips.appendChild(b);
    });
    field.appendChild(chips);
    box.appendChild(field);
  };

  SBPlayer.prototype.markChip = function (i) {
    Array.prototype.forEach.call(this.chips.querySelectorAll('.sb-chip'), function (b, j) {
      b.classList.toggle('is-active', j === i);
      b.setAttribute('aria-pressed', j === i ? 'true' : 'false');
    });
  };

  // Box any moment: the nearest tick of the queried grid to t.
  SBPlayer.prototype.snap = function (t) {
    const ticks = this.clip.modes.dense.ticks;
    let best = ticks[0];
    ticks.forEach(function (x) { if (Math.abs(x - t) < Math.abs(best - t) - 1e-9) best = x; });
    return best;
  };

  // Box any moment, keyboard: the next / previous kept tick from the current one.
  SBPlayer.prototype.stepTick = function (t, dir) {
    const ticks = this.clip.modes.dense.ticks, cur = this.snap(t);
    const i = ticks.indexOf(cur);
    return ticks[clamp(i + dir, 0, ticks.length - 1)];
  };

  // Place the time (figures, links): the video paused at the nearest tick; the pin and its boxes follow (drawPinned).
  SBPlayer.prototype.setPin = function (t) {
    this.cancelWindow();
    this.hover = null;
    this.selected = null;
    this.video.pause();
    this.scrubTo(t);
  };

  // Seek without changing the play state (scrubbing, keyboard, a placed time); Box any moment snaps to the nearest tick.
  SBPlayer.prototype.scrubTo = function (t) {
    if (this.mode === 'time') t = this.snap(t);
    this.seek(t, false);
  };

  SBPlayer.prototype.pct = function (t) { return clamp(t / this.clip.duration * 100, 0, 100) + '%'; };

  // time under a pointer x on the timeline (the lanes' track geometry)
  SBPlayer.prototype.timeAtX = function (x) {
    const track = this.timeline.querySelector('.sb-lane .sb-track') || this.timeline.querySelector('.sb-track');
    const r = track.getBoundingClientRect();
    return r.width > 0 ? clamp((x - r.left) / r.width, 0, 1) * this.clip.duration : 0;
  };

  // Scrubbing in every mode (SB.bindScrub, shared with the hero): drag the playhead, or press / drag anywhere on the
  // tracks (Box any moment: the time snaps to the queried grid); a press released on a bar without moving plays it
  // (touch: a first tap shows its output, a second plays it). Box any moment also previews the tick under the mouse.
  SBPlayer.prototype.bindScrub = function () {
    const self = this, tl = this.timeline;
    this.scrub = SB.bindScrub({
      el: tl, root: this.root, video: this.video, noTouchClick: true,
      duration: function () { return self.clip && self.view ? self.clip.duration : 0; },
      scrubTo: function (t) { self.preview(null); self.scrubTo(t); },
      keyStep: function () { return 0.5; },
      keyTo: function (t, dir) { return self.mode === 'time' ? self.stepTick(t, dir) : clamp(t + dir * 0.5, 0, self.clip.duration - 0.05); },
      onStart: function () { self.cancelWindow(); },
      onTap: function (barEl, e) {
        const item = self.items.find(function (it) { return it.el === barEl; });
        if (!item) return;
        if (e.pointerType === 'touch' && self.armed !== item) {  // first tap = hover
          self.armed = item;
          self.selected = item;
          self.refresh();
          return;
        }
        self.playWindow(item);
      },
    });
    tl.addEventListener('pointermove', function (e) {
      if (self.mode !== 'time' || e.pointerType !== 'mouse' || self.scrub.dragging()) return;
      self.preview(e.target.closest && e.target.closest('.sb-bar') ? null : self.snap(self.timeAtX(e.clientX)));
    });
    tl.addEventListener('pointerleave', function () { self.preview(null); });
  };

  SBPlayer.prototype.playWindow = function (item) {
    this.armed = null;
    this.selected = item;
    this.win = { s: item.bar.s, e: item.bar.e };
    this.seek(item.bar.s, true);
    this.refresh();
  };

  SBPlayer.prototype.cancelWindow = function () { this.win = null; };

  SBPlayer.prototype.stopWindow = function () {
    const e = this.win.e;
    this.win = null;
    this.stopping = true;
    this.video.pause();
    this.stopping = false;
    try { this.video.currentTime = e; } catch (_) { /* not seekable */ }
    this.update(e);
  };

  SBPlayer.prototype.preview = function (t) {
    if (!this.previewEl) return;
    if (t == null || t === this.pinT) { this.previewEl.style.display = 'none'; return; }
    this.previewEl.style.display = '';
    this.previewEl.style.left = this.pct(t);
    this.previewEl.firstChild.textContent = fmt(t);
  };

  SBPlayer.prototype.selectQuery = function (i) {
    if (!this.clip.modes.queries[i]) return;
    const changed = i !== this.queryIdx;
    this.queryIdx = i;
    if (changed) {
      this.hover = null; this.selected = null; this.armed = null; this.activeItem = null;
      this.buildView();
      this.renderTimeline();
    }
    this.markChip(i);
    this.shown = undefined;
    this.setBadge(LABELS.query + ': ' + SB.chipLabel(this.clip.modes.queries[i].label));
    this.update();
  };

  // The mode's label on the video; its popup text follows (shown only when the two lines do not hold it).
  SBPlayer.prototype.setBadge = function (text) {
    if (this.badge.textContent === text) return;
    this.badge.textContent = text;
    this.badge.sbPop.text = text;
    if (SB.labelPop.owner() === this.badge) SB.labelPop.hide();
    SB.labelPop.sync();
  };

  // Desktop: the label column widens (per clip / mode / query, fixed while playing) to hold the longest full label, up to
  // 38 % of the timeline; a label still longer is cut with an ellipsis and gets the label popup. Narrow screens (labels
  // above the spans, --sb-label-w 0) are left alone.
  SBPlayer.prototype.fitLabels = function () {
    const tl = this.timeline;
    tl.style.removeProperty('--sb-label-w');
    const base = parseFloat(getComputedStyle(tl).getPropertyValue('--sb-label-w')) || 0;
    if (!base || !tl.clientWidth) return;
    let need = 0;
    tl.querySelectorAll('.sb-lane .sb-lane-label').forEach(function (l) {
      const d = l.querySelector('.sb-lane-desc');
      if (!d) return;
      const who = l.querySelector('.sb-lane-who'), cs = getComputedStyle(l);
      need = Math.max(need, (who ? who.getBoundingClientRect().width : 0) + (parseFloat(cs.columnGap) || 0) + d.scrollWidth +
        (parseFloat(cs.paddingRight) || 0) + 2);
    });
    const w = Math.max(base, Math.min(Math.round(tl.clientWidth * 0.38), Math.ceil(need)));
    if (w > base) tl.style.setProperty('--sb-label-w', w + 'px');
  };

  SBPlayer.prototype.renderTimeline = function () {
    const self = this;
    const c = this.clip;
    const view = this.view;
    const tl = this.timeline;
    tl.innerHTML = '';
    this.items = [];
    const pct = function (t) { return Math.max(0, Math.min(100, t / c.duration * 100)) + '%'; };

    const axis = el('div', 'sb-axis');
    axis.appendChild(el('div', 'sb-lane-label'));
    const axisTrack = el('div', 'sb-track');
    const step = c.duration > 20 ? 5 : (c.duration > 8 ? 2 : 1);
    for (let t = 0; t <= c.duration + 1e-6; t += step / 2) {  // printed-chart axis: labeled major ticks, minor ticks
      const major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
      const tk = el('span', 'sb-tick' + (major ? ' major' : ''));
      tk.style.left = pct(t);
      if (major) tk.appendChild(el('span', null, Math.round(t) + ' s'));
      axisTrack.appendChild(tk);
    }
    axis.appendChild(axisTrack);
    tl.appendChild(axis);

    const addLane = function (ev, live) {
      const lane = el('div', 'sb-lane' + (live ? '' : ' is-ghost'));
      lane.style.setProperty('--c', live ? ev.color : '#bdbdbd');
      const label = el('div', 'sb-lane-label');
      // the uncut label (laneFull), cut by CSS only where the label column is short; then the label popup
      label.appendChild(el('b', 'sb-lane-who', who(ev)));
      const desc = el('span', 'sb-lane-desc', SB.fullLabel(ev));
      label.appendChild(desc);
      if (live) SB.labelPop.add(label, desc, { text: SB.fullLabel(ev), who: who(ev), color: ev.color });
      lane.appendChild(label);
      const track = el('div', 'sb-track');  // a press here seeks / scrubs (SB.bindScrub)
      ev.bars.forEach(function (bar) {
        const b = el('div', 'sb-bar' + (bar.on ? '' : ' off'));
        b.style.left = pct(bar.s);
        b.style.width = ((bar.e - bar.s) / c.duration * 100) + '%';
        if (live) self.bindBar(b, { ev: ev, bar: bar, el: b });
        track.appendChild(b);
      });
      lane.appendChild(track);
      tl.appendChild(lane);
    };
    view.lanes.forEach(function (ev) { addLane(ev, true); });
    SB.labelPop.hide();
    if (this.mode === 'query' && !view.lanes.length) {
      const none = el('div', 'sb-lane sb-lane-empty');
      none.appendChild(el('div', 'sb-lane-label'));
      none.appendChild(el('div', 'sb-track sb-track-empty', 'No matching sound found in this clip'));
      tl.appendChild(none);
    }

    const marks = el('div', 'sb-marks');
    (c.cuts || []).forEach(function (t) {
      const m = el('div', 'sb-cut'); m.style.left = pct(t); m.title = 'scene cut at ' + fmt(t); marks.appendChild(m);
    });
    this.playhead = SB.playhead(c.duration);  // draggable, focusable slider (SBPlayer.bindScrub)
    marks.appendChild(this.playhead);
    this.pinEl = this.previewEl = null;
    if (this.mode === 'time') {
      this.pinEl = el('div', 'sb-pin');
      this.pinEl.appendChild(el('span', 'sb-pin-label'));
      this.pinEl.style.display = 'none';
      this.previewEl = el('div', 'sb-pin is-preview');
      this.previewEl.appendChild(el('span', 'sb-pin-label'));
      this.previewEl.style.display = 'none';
      marks.appendChild(this.previewEl);
      marks.appendChild(this.pinEl);
    }
    tl.classList.toggle('is-pinnable', this.mode === 'time');
    this.fitLabels();
    SB.labelPop.sync();  // cut labels: focusable, popup
    tl.appendChild(marks);
  };

  // Bars: hover (mouse) or tap (touch) shows a sound in the Output panel; click, or a second tap, plays just that
  // window (SBPlayer.bindScrub onTap / Enter).
  SBPlayer.prototype.bindBar = function (b, item) {
    const self = this;
    const ev = item.ev, bar = item.bar;
    b.tabIndex = 0;
    b.setAttribute('role', 'button');
    b.setAttribute('aria-label', ev.lane + ', ' + fmt(bar.s) + ' to ' + fmt(bar.e));
    b.dataset.tip = who(ev) + ' \u00B7 ' + bar.s.toFixed(1) + '\u2013' + bar.e.toFixed(1) + ' s \u00B7 click to play this event';
    b.addEventListener('pointerenter', function (e) {
      if (e.pointerType !== 'mouse') return;
      self.hover = item;
      self.refresh();
    });
    b.addEventListener('pointerleave', function (e) {
      if (e.pointerType !== 'mouse' || self.hover !== item) return;
      self.hover = null;
      self.refresh();
    });
    b.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      self.playWindow(item);
    });
    this.items.push(item);
  };

  SBPlayer.prototype.refresh = function () {
    this.shown = undefined;
    this.renderDetails();
    this.applyFocus();
  };

  SBPlayer.prototype.seek = function (t, play) {
    const v = this.video;
    const go = function () {
      try { v.currentTime = Math.max(0, t); } catch (_) { /* not seekable yet */ }
      if (play) v.play().catch(function () {});
    };
    if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true });
    this.update(t);
  };

  SBPlayer.prototype.update = function (tOverride) {
    const c = this.clip;
    if (!c || !this.playhead || !this.view) return;  // media events fired before the first timeline / view exist
    const t = tOverride != null ? tOverride : (this.video.currentTime || 0);
    // an event window plays to its end and stops exactly there
    if (this.win && !this.video.paused && tOverride == null && t >= this.win.e - 0.004) { this.stopWindow(); return; }
    this.t = t;
    this.playhead.setTime(t);
    let latest = null;
    this.items.forEach(function (it) {
      const active = SB.isActive(it.bar, t);
      it.el.classList.toggle('is-active', active);
      if (active && (!latest || it.bar.s > latest.bar.s)) latest = it;
    });
    if (latest !== this.activeItem) {
      // playback moved on to another segment: drop a clicked selection, follow the playback again
      if (this.selected && latest && latest !== this.selected && !this.video.paused && !this.win) this.selected = null;
      this.activeItem = latest;
    }
    if (this.mode === 'time') this.drawPinned(t);
    else SB.drawBoxes(this.overlay, this.view.boxClip, t);
    this.renderDetails();
    this.applyFocus();
  };

  // Box any moment: the requested time follows the current time (playing, paused, clicked, dragged): the pin sits on the
  // nearest tick of the queried grid and the model's boxes for that tick are drawn while the time is within half a grid
  // step of it (always, inside the grid).
  SBPlayer.prototype.drawPinned = function (t) {
    const d = this.clip.modes.dense;
    const pin = this.snap(t);
    this.pinT = pin;
    if (this.pinEl) {
      this.pinEl.style.left = this.pct(pin);
      this.pinEl.firstChild.textContent = fmt(pin);
      this.pinEl.style.display = '';
    }
    const here = Math.abs(t - pin) <= d.step / 2 + 1e-3;
    this.stage.classList.toggle('is-at-moment', here);
    this.setBadge(LABELS.time + ': boxes at ' + fmt(pin));
    const items = [];
    if (here) {
      this.view.lanes.forEach(function (ev) {
        ev.bars.forEach(function (bar) {
          (bar.track || []).forEach(function (k) {
            if (Math.abs(k.t - pin) >= 0.051) return;
            k.b.forEach(function (box, j) { items.push({ box: box, color: ev.color, label: j ? '' : (ev.type === 'speech' && ev.speaker ? ev.speaker : SB.typeTag(ev.type)) }); });
          });
        });
      });
    }
    SB.renderBoxes(this.overlay, items);
  };

  // The sound shown when nothing is hovered or picked: the one playing now, else the next one, else the first.
  SBPlayer.prototype.currentItem = function () {
    const t = this.t || 0;
    let best = null;
    this.items.forEach(function (it) {
      if (SB.isActive(it.bar, t) && (!best || it.bar.s > best.bar.s)) best = it;
    });
    if (best) return best;
    this.items.forEach(function (it) { if (it.bar.s >= t && (!best || it.bar.s < best.bar.s)) best = it; });
    return best || this.items[0] || null;
  };

  // Output panel: the hovered / picked bar's full output; else the current sound (Describe everything), every sound
  // with the ones heard at the picked time highlighted (Box any moment), or the answer (Search for a sound).
  SBPlayer.prototype.renderDetails = function () {
    let item = null, picked = false;
    if (this.hover || this.selected) {
      item = this.hover || this.selected;
      picked = true;
    } else if (this.mode === 'open') {
      item = this.currentItem();
    }
    const key = item || (this.mode + ':' + (this.mode === 'time' ? this.pinT : this.queryIdx));
    if (key === this.shown) return;
    this.shown = key;
    // only a hovered / picked bar is outlined in ink; the playing one keeps its source-color outline
    this.items.forEach(function (it) { it.el.classList.toggle('is-selected', picked && it === item); });
    const box = this.detailsInner;
    box.innerHTML = '';
    if (item) { box.appendChild(this.mode === 'time' ? this.timeDetails(item.ev, item.bar) : SB.eventDetails(this.clip, item.ev, item.bar)); return; }
    box.appendChild(this.mode === 'time' ? this.timeSummary() : this.answerSummary());
  };

  // One bar of the time query's output: no on / off screen (only known at the requested times) and no list of its boxed
  // times (2026-11-23: the 'boxed at ...' label removed; the boxes show on the video at the picked time).
  SBPlayer.prototype.timeDetails = function (ev, bar) {
    const frag = SB.eventDetails(this.clip, ev, bar);
    const vis = frag.querySelector('.sb-details-vis');
    if (vis) vis.remove();
    return frag;
  };

  // The time query's full output in time order: every sound with its times (speech: each line); the ones heard at the
  // picked time highlighted, marked when the model boxed them there.
  SBPlayer.prototype.timeSummary = function () {
    const t = this.pinT != null ? this.pinT : 0;
    const frag = el('div', 'sb-details-body sb-tq');
    frag.appendChild(el('h4', null, 'Every sound in the clip'));
    this.view.lanes.forEach(function (ev) {
      const heard = ev.bars.some(function (x) { return heardAt(x, t); });
      const boxed = ev.bars.some(function (x) {
        return (x.track || []).some(function (k) { return Math.abs(k.t - t) < 0.051 && k.b.length; });
      });
      const row = el('div', 'sb-tq-row' + (heard ? ' is-heard' : ''));
      row.style.setProperty('--c', ev.color);
      row.dataset.ev = ev.index;
      const head = el('div', 'sb-tq-head');
      head.appendChild(el('b', null, who(ev)));
      if (heard) head.appendChild(el('span', 'sb-tq-tag', 'heard at ' + fmt(t) + (boxed ? ' \u00B7 boxed' : '')));
      row.appendChild(head);
      row.appendChild(el('div', 'sb-tq-caption', ev.caption));
      const list = el('ul', 'sb-tq-ranges' + (ev.type === 'speech' ? '' : ' is-inline'));
      let last = null;
      ev.bars.slice().sort(function (a, b) { return a.s - b.s; }).forEach(function (bar) {
        if (ev.type === 'speech' && !bar.tx && last && Math.abs(bar.s - last.e) < 0.15) {
          last.e = bar.e;
          last.time.textContent = last.s.toFixed(1) + '\u2013' + bar.e.toFixed(1) + ' s';
          if (heardAt(bar, t)) last.li.classList.add('is-heard');
          return;
        }
        const li = el('li', heardAt(bar, t) ? 'is-heard' : '');
        const time = el('span', 'sb-tq-time', bar.s.toFixed(1) + '\u2013' + bar.e.toFixed(1) + ' s');
        li.appendChild(time);
        if (bar.tx) li.appendChild(el('span', 'sb-tq-tx', '\u201c' + bar.tx + '\u201d'));
        list.appendChild(li);
        last = { li: li, time: time, s: bar.s, e: bar.e };
      });
      row.appendChild(list);
      frag.appendChild(row);
    });
    return frag;
  };

  function itemRow(color, label, text, quote, onText) {
    const row = el('div', 'sb-answer');
    row.style.setProperty('--c', color);
    const head = el('div', 'sb-answer-head');
    head.appendChild(el('b', null, label));
    if (onText) head.appendChild(el('span', 'sb-answer-vis ' + (onText === 'on screen' ? 'on' : 'off'), onText));
    row.appendChild(head);
    if (text) row.appendChild(el('div', 'sb-answer-text', text));
    if (quote) row.appendChild(el('div', 'sb-answer-tx', '\u201c' + quote + '\u201d'));
    return row;
  }

  SBPlayer.prototype.answerSummary = function () {
    const q = this.clip.modes.queries[this.queryIdx];
    const frag = el('div', 'sb-details-body');
    frag.appendChild(el('h4', null, SB.chipLabel(q.label)));
    if (!q.events.length) {
      frag.appendChild(el('div', 'sb-answer-none', 'The model finds no matching sound in this clip.'));
      return frag;
    }
    q.events.forEach(function (ev) {
      const row = itemRow(ev.color, who(ev), ev.caption, null, null);
      const list = el('ul', 'sb-answer-ranges');
      ranges(ev).forEach(function (r) {
        const li = el('li');
        li.appendChild(el('span', 'sb-answer-time', r.s.toFixed(1) + '\u2013' + r.e.toFixed(1) + ' s'));
        li.appendChild(el('span', 'sb-answer-vis ' + (r.on ? 'on' : 'off'), r.on ? 'on screen' : 'off screen'));
        if (r.tx) li.appendChild(el('span', 'sb-answer-tx', '\u201c' + r.tx + '\u201d'));
        list.appendChild(li);
      });
      row.appendChild(list);
      frag.appendChild(row);
    });
    return frag;
  };

  // While the mouse is on a bar, that sound's boxes stay and the others dim (boxes are drawn in the order of
  // view.boxClip.events). Only an active mouse hover dims: a clicked / tapped sound (this.selected, kept for the Output
  // panel) does not, or the other boxes stayed faded after the pointer left (paused, between segments, after a tap).
  SBPlayer.prototype.applyFocus = function () {
    const item = this.mode === 'time' ? null : this.hover;
    const boxes = this.overlay.children;
    const t = this.t || 0;
    let k = 0;
    if (this.mode !== 'time' && this.view) {
      this.view.boxClip.events.forEach(function (ev) {
        ev.bars.forEach(function (bar) {
          SB.boxesAt(bar, t).forEach(function () {
            const d = boxes[k++];
            if (d) d.classList.toggle('is-focus', !!item && item.ev === ev);
          });
        });
      });
    }
    this.stage.classList.toggle('has-focus', !!item);
  };

  SB.Player = SBPlayer;
  SB.MODE_LABELS = LABELS;

  function init() {
    const root = document.getElementById('sb-player');
    if (!root || !SB || !window.SB_CLIPS || !window.SB_CLIPS.length) return;
    // the clips listed in data-clips (window.SB_CLIPS also holds the hero-only clips); all of them if unset
    const want = (root.dataset.clips || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    const clips = want.length ? want.map(function (id) { return window.SB_CLIPS.find(function (c) { return c.id === id; }); })
      .filter(Boolean) : window.SB_CLIPS;
    if (!clips.length) return;
    const P = window.sbPlayer = new SBPlayer(root, clips);
    const refit = function () { if (P.timeline) { P.fitLabels(); SB.labelPop.sync(); } };
    window.addEventListener('resize', refit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(refit);
    // index.html?mode=time&clip=clip02&t=2.5#explore (or &q=<query index>): open that mode on that example
    const params = new URLSearchParams(window.location.search);
    const MODE_ALIASES = { box: 'time' };  // index.html?mode=box: same as mode=time (Box any moment)
    const mode = MODE_ALIASES[params.get('mode')] || params.get('mode');
    if (mode && LABELS[mode]) {
      const pick = mode === 'query' ? parseInt(params.get('q'), 10) : parseFloat(params.get('t'));
      P.show(mode, params.get('clip') || P.clip.id, isNaN(pick) ? null : pick);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
