// Draft (modes.html): "Three ways to use SoundingBoxes" as three animated figures, one per mode, built from the page's
// real frames and model outputs (static/player/clips.js): open-mode output, time-query output, caption-query outputs.
// Each figure is a pure function of its loop time (render(ms)): it autoplays when scrolled into view, loops, pauses
// off screen, and shows its final frame statically under prefers-reduced-motion.
// Needs sb-core.js. window.modeFigs = the three figures (for tests / screenshots: fig.render(ms), fig.state).
(function () {
  'use strict';
  const SB = window.SB;
  const el = SB.el;
  const fmt = SB.fmt;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CURSOR = '<svg viewBox="0 0 20 24" aria-hidden="true"><path d="M2 2 L2 19 L6.5 15 L9.5 22 L12.5 20.7 L9.6 14 L16 14 Z"/></svg>';

  const clamp = function (x, a, b) { return Math.max(a, Math.min(b, x)); };
  const ease = function (x) { x = clamp(x, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  const prog = function (ms, a, b) { return clamp((ms - a) / (b - a), 0, 1); };  // 0 before a, 1 after b
  const lerp = function (a, b, x) { return a + (b - a) * x; };

  function media(q) { return !!(window.matchMedia && window.matchMedia(q).matches); }
  function byId(id) { return SB.prepareClip((window.SB_CLIPS || []).filter(function (c) { return c.id === id; })[0]); }
  function who(ev) { return ev.type === 'speech' && ev.speaker ? ev.speaker : (ev.type === 'music' ? 'music' : (SB.TYPE_NAMES[ev.type] || ev.type)); }
  function firstStart(ev) { return ev.bars.reduce(function (m, b) { return Math.min(m, b.s); }, Infinity); }
  function short(text, n) { return text.length > n ? text.slice(0, n - 1).replace(/[\s,;]+\S*$/, '') + '\u2026' : text; }
  function descriptor(ev) { return ev.type === 'speech' ? ev.lane.replace(/^S\d+:\s*/, '') : short(ev.caption, 60); }

  // Keyframe image nearest to t among the clip's keyframes (the base frame under the video, and the fallback when the
  // video cannot be decoded).
  function kfAt(clip, t, events) {
    let best = null;
    (events || clip.events).forEach(function (ev) {
      ev.bars.forEach(function (b) {
        (b.kf || []).forEach(function (f) { if (!best || Math.abs(f.t - t) < Math.abs(best.t - t)) best = f; });
      });
    });
    return best ? (clip.kfBase || '') + best.src : clip.still || clip.poster;
  }

  // Keyframe image at exactly t (|dt| < 0.05 s) among the given events' keyframes, or null.
  function kfExact(clip, events, t) {
    let src = null;
    events.forEach(function (ev) {
      ev.bars.forEach(function (b) { (b.kf || []).forEach(function (f) { if (!src && Math.abs(f.t - t) < 0.05) src = f.src; }); });
    });
    return src ? (clip.kfBase || '') + src : null;
  }

  const STILL_V = {"clip20_t0.58.jpg":"acee6094","clip20_t3.78.jpg":"72920f0b","clip20_t5.58.jpg":"085b69cc","clip22_t1.00.jpg":"eae9d223","clip22_t6.20.jpg":"59dc56e8"};
  function stillSrc(clip, t) {
    const name = clip.id + '_t' + t.toFixed(2) + '.jpg';
    return 'static/modes/' + name + (STILL_V[name] ? '?v=' + STILL_V[name] : '');
  }

  // ---- shared building blocks

  // Stage: a keyframe image under the (muted) video, the box overlay, and an optional cursor. With `stills`, no video:
  // the figure only holds exact-time still frames (addStill / still), so a shown frame always matches its boxes.
  function Stage(clip, stills) {
    this.clip = clip;
    this.el = el('div', 'mf-stage');
    this.overlay = el('div', 'sb-overlay mf-overlay');
    this.flash = el('div', 'mf-flash');
    this.stills = {};
    this.onready = null;
    if (!stills) {
      this.img = el('img', 'mf-frame'); this.img.alt = '';
      this.video = el('video', 'mf-video');
      const v = this.video;
      v.muted = true; v.playsInline = true; v.preload = 'auto';
      v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
      v.src = clip.video;
      this.el.appendChild(this.img); this.el.appendChild(this.video);
    }
    this.el.appendChild(this.overlay); this.el.appendChild(this.flash);
    this.imgSrc = '';
  }
  Stage.prototype.frame = function (src) { if (src && src !== this.imgSrc) { this.img.src = src; this.imgSrc = src; } };
  // Hold the video at t (paused), or let it play from t (resynced when it drifts).
  Stage.prototype.at = function (t, playing) {
    const v = this.video;
    if (!v) return;
    if (playing) {
      if (Math.abs((v.currentTime || 0) - t) > 0.3) { try { v.currentTime = t; } catch (_) { /* not ready */ } }
      if (v.paused) { const p = v.play(); if (p && p.catch) p.catch(function () {}); }
      return;
    }
    if (!v.paused) v.pause();
    if (Math.abs((v.currentTime || 0) - t) > 0.04) { try { v.currentTime = t; } catch (_) { /* not ready */ } }
  };
  Stage.prototype.stop = function () { if (this.video && !this.video.paused) this.video.pause(); };
  // Preload the still at t (fallback: the clip's keyframe at that time if the still is missing).
  Stage.prototype.addStill = function (t, fallback) {
    const key = t.toFixed(2);
    if (this.stills[key]) return;
    const self = this;
    const img = el('img', 'mf-frame mf-still');
    img.alt = '';
    img.dataset.t = key;
    img.addEventListener('load', function () { if (self.onready) self.onready(); });
    img.addEventListener('error', function () { if (fallback && img.getAttribute('src') !== fallback) img.src = fallback; });
    img.src = stillSrc(this.clip, t);
    this.el.insertBefore(img, this.overlay);
    this.stills[key] = img;
  };
  // Show only the still at t, once it has loaded (nothing before: never another time's frame under these boxes);
  // returns whether it is showing, so the figure can hold its boxes until it is.
  Stage.prototype.still = function (t) {
    const key = t.toFixed(2), stills = this.stills;
    const img = stills[key];
    const ready = !!img && img.complete && img.naturalWidth > 0;
    Object.keys(stills).forEach(function (k) { stills[k].classList.toggle('is-shown', ready && k === key); });
    return ready;
  };

  // Printed-chart mini timeline: hairline axis with ticks, one thin lane per source (tag + bars), playhead, pins.
  function Timeline(clip, events) {
    const self = this;
    this.clip = clip;
    this.el = el('div', 'mf-tl');
    const axis = el('div', 'mf-tl-axis');
    const step = clip.duration > 20 ? 5 : 2;
    for (let t = 0; t <= clip.duration + 1e-6; t += step / 2) {
      const major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
      const tk = el('span', 'mf-tl-tick' + (major ? ' major' : ''));
      tk.style.left = this.pct(t);
      tk.dataset.t = t;
      if (major) tk.appendChild(el('span', null, Math.round(t) + ' s'));
      axis.appendChild(tk);
    }
    this.el.appendChild(axis);
    this.lanesEl = el('div', 'mf-tl-lanes');
    this.lanes = events.map(function (ev) {
      const lane = el('div', 'mf-tl-lane');
      lane.style.setProperty('--c', ev.color);
      lane.appendChild(el('b', 'mf-tl-tag', who(ev)));
      const track = el('div', 'mf-tl-track');
      const bars = ev.bars.map(function (b) {
        const bar = el('i', 'mf-tl-bar' + (b.on ? '' : ' off'));
        bar.style.left = self.pct(b.s);
        bar.style.width = Math.max(0.5, (b.e - b.s) / clip.duration * 100) + '%';
        track.appendChild(bar);
        return { el: bar, s: b.s, e: b.e };
      });
      lane.appendChild(track);
      self.lanesEl.appendChild(lane);
      return { el: lane, track: track, ev: ev, bars: bars };
    });
    this.el.appendChild(this.lanesEl);
    this.marks = el('div', 'mf-tl-marks');
    this.head = el('div', 'mf-tl-head');
    this.marks.appendChild(this.head);
    this.el.appendChild(this.marks);
  }
  Timeline.prototype.pct = function (t) { return clamp(t / this.clip.duration * 100, 0, 100) + '%'; };
  // reveal bars up to time `upTo` (bars grow as the playhead passes them)
  Timeline.prototype.reveal = function (upTo) {
    this.lanes.forEach(function (l) {
      l.bars.forEach(function (b) {
        const f = clamp((upTo - b.s) / Math.max(0.01, b.e - b.s), 0, 1);
        b.el.style.clipPath = f >= 1 ? '' : 'inset(0 ' + ((1 - f) * 100).toFixed(2) + '% 0 0)';
        b.el.style.opacity = f > 0 ? '' : '0';
      });
    });
  };
  Timeline.prototype.playhead = function (t, show) {
    this.head.style.left = this.pct(t);
    this.head.style.opacity = show ? '1' : '0';
  };
  Timeline.prototype.pin = function (t, label) {
    const p = el('div', 'mf-tl-pin');
    p.style.left = this.pct(t);
    p.appendChild(el('span', null, label));
    this.marks.appendChild(p);
    return p;
  };
  // x (px, relative to `rel`) of time t on the lanes' track
  Timeline.prototype.xOf = function (t, rel) {
    const tr = this.lanes[0].track.getBoundingClientRect(), r = rel.getBoundingClientRect();
    return tr.left - r.left + tr.width * clamp(t / this.clip.duration, 0, 1);
  };

  function cursor(host) {
    const c = el('div', 'mf-cursor');
    c.innerHTML = CURSOR;
    c.appendChild(el('span', 'mf-cursor-ring'));
    host.appendChild(c);
    return c;
  }

  // Figure shell: heading, the figure (click opens the mode in the demo), caption.
  function Figure(def) {
    const self = this;
    this.def = def;
    this.ms = 0;
    this.state = '';
    this.el = el('section', 'mf-col');
    this.el.dataset.mode = def.mode;
    this.el.appendChild(el('h3', 'mf-name', SB.MODE_LABELS ? SB.MODE_LABELS[def.mode] : def.name));
    const fig = this.fig = el('figure', 'mf-fig');
    this.link = el('a', 'mf-box');
    // opens this mode on the figure's example in the results player (same page: no reload, see open())
    this.setPick(def.pick);
    this.link.setAttribute('aria-label', def.name + ': open it in Explore the results');
    this.link.addEventListener('click', function (e) {
      if (!window.sbPlayer || !document.getElementById('explore')) return;  // draft page: follow the link
      e.preventDefault();
      SB.openInPlayer(def.mode, def.clip, def.pick);
    });
    fig.appendChild(this.link);
    fig.appendChild(el('figcaption', 'mf-caption', def.caption));
    this.el.appendChild(fig);
  }
  // The click-through target: the player opens def.mode on def.clip at `pick` (time for open / time mode, query index
  // for search); figures that animate through times update it as they go.
  Figure.prototype.setPick = function (pick) {
    const def = this.def;
    if (pick === this.linkPick && this.link.href) return;
    def.pick = pick;
    this.linkPick = pick;
    const q = new URLSearchParams({ mode: def.mode, clip: def.clip });
    if (pick != null) q.set(def.mode === 'query' ? 'q' : 't', String(pick));
    this.link.href = 'index.html?' + q.toString() + '#explore';
  };
  Figure.prototype.setState = function (s) {
    if (s === this.state) return;
    this.state = s;
    this.link.dataset.state = s;
  };
  Figure.prototype.replay = function () { this.t0 = null; this.ms = 0; this.render(0); if (this.player) this.player.kick(); };
  // Freeze-frame figures: when a still finishes loading while no animation loop runs (off screen, reduced motion),
  // redraw the current state so its frame and boxes appear together.
  Figure.prototype.watchStills = function () {
    const self = this;
    this.stage.onready = function () { if (!(self.player && self.player.raf)) self.render(self.ms); };
  };

  // ---- 1. Describe everything: the video plays; boxes on each source while it sounds, caption lines appear, lanes
  // fill in; holds on the fully annotated frame.
  // A trimmed hero variant (clip.sourceClip / sourceStart) opens the full clip in the player at the source time.
  function Describe(clip) {
    Figure.call(this, {
      mode: 'open', name: 'Describe everything', clip: clip.sourceClip || clip.id,
      pick: clip.sourceClip ? Math.round((clip.sourceStart || 0) * 100) / 100 : null,
      caption: 'SoundingBoxes describes every sound event in the video: what it is, when it happens, and where it comes from.',
    });
    const self = this;
    this.clip = clip;
    this.T = Math.min(8, clip.duration - 0.05);  // playback span shown (s)
    this.HOLD = 1800;
    this.LOOP = this.T * 1000 + this.HOLD + 500;
    this.stage = new Stage(clip);
    this.link.appendChild(this.stage.el);
    const panel = el('div', 'mf-panel mf-list');
    this.rows = clip.events.slice().sort(function (a, b) { return firstStart(a) - firstStart(b); }).map(function (ev) {
      const row = el('div', 'mf-row');
      row.style.setProperty('--c', ev.color);
      const head = el('div', 'mf-row-head');
      head.appendChild(el('b', 'mf-tag', who(ev)));
      head.appendChild(el('span', 'mf-desc', descriptor(ev)));
      row.appendChild(head);
      const line = ev.type === 'speech' ? el('div', 'mf-quote') : null;
      if (line) row.appendChild(line);
      panel.appendChild(row);
      return { el: row, ev: ev, line: line, start: firstStart(ev), text: null };
    });
    this.link.appendChild(panel);
    this.tl = new Timeline(clip, clip.events);
    this.link.appendChild(this.tl.el);
  }
  Describe.prototype = Object.create(Figure.prototype);

  Describe.prototype.render = function (ms) {
    const clip = this.clip;
    const playing = ms < this.T * 1000;
    const t = playing ? ms / 1000 : this.T;
    const fadeOut = prog(ms, this.LOOP - 450, this.LOOP);
    this.setState(playing ? 'playing' : (fadeOut > 0 ? 'reset' : 'annotated'));
    this.stage.at(t, playing && this.running);
    this.stage.frame(kfAt(clip, t));
    SB.drawBoxes(this.stage.overlay, clip, t);
    // caption lines: appear when their sound starts; speech shows its current (or last) line in quotes
    this.rows.forEach(function (r) {
      const shown = t + 1e-6 >= r.start;
      r.el.classList.toggle('is-on', shown);
      r.el.classList.toggle('is-sounding', r.ev.bars.some(function (b) { return SB.isActive(b, t); }));
      if (r.line) {
        let tx = null;
        r.ev.bars.forEach(function (b) { if (b.tx && b.s <= t + 1e-6) tx = b.tx; });
        const text = tx ? '\u201c' + tx + '\u201d' : '';
        if (text !== r.text) { r.line.textContent = text; r.text = text; }
      }
    });
    // lanes fill in behind the playhead, then complete during the hold
    const pd = ease(prog(ms, this.T * 1000, this.T * 1000 + 700));
    const done = pd >= 1 ? Infinity : lerp(t, clip.duration, pd);  // complete (bar ends may exceed the rounded duration)
    this.tl.reveal(done);
    this.tl.playhead(t, playing);
    // click-through: the player clip at the shown time (a variant that is not in the player opens its full clip at the
    // source time)
    this.setPick(Math.round(((clip.sourceClip ? clip.sourceStart || 0 : 0) + t) * 10) / 10);
    this.link.style.opacity = String(1 - 0.85 * fadeOut);
  };
  Describe.prototype.finalMs = function () { return this.T * 1000 + 900; };

  // ---- 2. Box any moment: the full time-query output is listed throughout; a cursor drops pins on the timeline, the
  // frame jumps to each pinned time and its boxes snap on; the sounds heard at that time are highlighted.
  function PointTime(clip, times) {
    Figure.call(this, {
      mode: 'time', name: 'Box any moment', clip: clip.id, pick: times[0],
      caption: 'Provide a timestamp and SoundingBoxes localizes all sound sources at that moment, alongside the full description.',
    });
    const self = this;
    this.clip = clip;
    const events = clip.modes.timeEvents.slice().sort(function (a, b) { return firstStart(a) - firstStart(b); });
    events.forEach(function (ev) { const src = clip.events[ev.src]; ev.color = src ? src.color : '#6b7280'; });
    this.events = events;
    this.moments = times.map(function (t) { return clip.modes.moments.filter(function (m) { return Math.abs(m.t - t) < 0.05; })[0]; }).filter(Boolean);
    // schedule: per pin, cursor travel -> click -> frame + boxes; then hold, reset. Clicks STEP ms apart; from the last
    // pin back to the first (next loop) WRAP ms (was 5200 ms with two pins: 2026-11-20 cut by 2 s)
    const FIRST = 1500, STEP = 2800, WRAP = 3200;
    this.CLICK = this.moments.map(function (_, i) { return FIRST + i * STEP; });
    this.LOOP = this.CLICK[this.CLICK.length - 1] + WRAP - FIRST;
    // frames: each pin's exact time; before the first click (no time pointed at yet, no boxes) the first pin's frame,
    // so the click only adds its boxes
    this.stage = new Stage(clip, true);
    this.moments.forEach(function (m) { self.stage.addStill(m.t, (clip.kfBase || '') + m.img); });
    this.watchStills();
    this.link.appendChild(this.stage.el);
    this.badge = el('div', 'mf-badge');
    this.stage.el.appendChild(this.badge);
    const panel = el('div', 'mf-panel mf-list');
    this.rows = events.map(function (ev) {
      const row = el('div', 'mf-row is-on');
      row.style.setProperty('--c', ev.color);
      const head = el('div', 'mf-row-head');
      head.appendChild(el('b', 'mf-tag', who(ev)));
      head.appendChild(el('span', 'mf-desc', descriptor(ev)));
      row.appendChild(head);
      const line = el('div', 'mf-quote');
      if (ev.type !== 'speech') line.classList.add('mf-times');
      row.appendChild(line);
      panel.appendChild(row);
      return { el: row, ev: ev, line: line, text: null };
    });
    this.link.appendChild(panel);
    this.tl = new Timeline(clip, events);
    this.tl.el.classList.add('mf-tl-solid');
    this.link.appendChild(this.tl.el);
    this.pins = this.moments.map(function (m) { return self.tl.pin(m.t, fmt(m.t)); });
    // axis labels next to a pin would sit under its tag: hide them
    Array.prototype.forEach.call(this.tl.el.querySelectorAll('.mf-tl-tick span'), function (sp) {
      const t = +sp.parentNode.dataset.t;
      if (self.moments.some(function (m) { return Math.abs(m.t - t) < clip.duration * 0.09; })) sp.style.visibility = 'hidden';
    });
    this.cur = cursor(this.link);
  }
  PointTime.prototype = Object.create(Figure.prototype);

  PointTime.prototype.render = function (ms) {
    const self = this, clip = this.clip;
    const fadeOut = prog(ms, this.LOOP - 450, this.LOOP);
    // the active pin: the last one clicked
    let k = -1;
    this.CLICK.forEach(function (c, i) { if (ms >= c && i < self.moments.length) k = i; });
    const m = k >= 0 ? this.moments[k] : null;
    // cursor: rests at the stage's lower right, travels to each pin's x on the timeline before its click
    const box = this.link.getBoundingClientRect();
    const tlr = this.tl.lanesEl.getBoundingClientRect();
    const restX = box.width * 0.82, restY = box.height * 0.36;
    let x = restX, y = restY, show = 0;
    const leg = function (i) {
      const c = self.CLICK[i], tx = self.tl.xOf(self.moments[i].t, self.link), ty = tlr.top - box.top + tlr.height * 0.45;
      return { a: c - 900, c: c, x: tx, y: ty };
    };
    if (this.moments.length && box.width) {
      const legs = this.moments.map(function (_, i) { return leg(i); });
      show = prog(ms, 300, 700) * (1 - prog(ms, this.LOOP - 1000, this.LOOP - 600));  // gone before the fade-out
      const l0 = legs[0];
      if (ms < l0.c) { const p = ease(prog(ms, l0.a, l0.c - 120)); x = lerp(restX, l0.x, p); y = lerp(restY, l0.y, p); }
      else {
        let i = 0;
        while (i + 1 < legs.length && ms >= legs[i + 1].a) i++;
        const cur = legs[i];
        if (ms < cur.c) { const prev = legs[i - 1], p = ease(prog(ms, cur.a, cur.c - 120)); x = lerp(prev.x, cur.x, p); y = prev.y; }
        else { x = cur.x; y = cur.y; }
      }
    }
    this.cur.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)';
    this.cur.style.opacity = show.toFixed(3);
    const sinceClick = k >= 0 ? ms - this.CLICK[k] : -1;
    this.cur.classList.toggle('is-click', sinceClick >= 0 && sinceClick < 450);
    // only the current pin is shown: it drops in at its click, the previous one disappears
    this.pins.forEach(function (p, i) {
      const d = i === k ? ease(prog(ms, self.CLICK[i], self.CLICK[i] + 280)) : 0;
      p.style.opacity = d.toFixed(3);
      p.style.transform = 'translate(-50%,' + ((1 - d) * -10).toFixed(1) + 'px)';
      p.classList.toggle('is-active', i === k);
    });
    // frame + boxes at the active pinned time (snap on just after the click, once that frame is showing)
    const t = m ? m.t : 0;
    const ready = this.moments.length ? this.stage.still(m ? m.t : this.moments[0].t) : false;
    const snap = m && ready ? ease(prog(sinceClick, 120, 380)) : 0;
    const items = [];
    if (m && snap > 0) {
      m.items.forEach(function (it) {
        const src = clip.events[it.src];
        it.b.forEach(function (b, j) {
          items.push({ box: b, color: src ? src.color : '#6b7280', label: j ? '' : (it.type === 'speech' && it.speaker ? it.speaker : SB.typeTag(it.type)) });
        });
      });
    }
    SB.renderBoxes(this.stage.overlay, items);
    this.stage.overlay.style.opacity = snap.toFixed(3);
    this.stage.overlay.style.transform = 'scale(' + (1.02 - 0.02 * snap).toFixed(4) + ')';
    this.stage.flash.style.opacity = m ? (0.35 * (1 - prog(sinceClick, 0, 260))).toFixed(3) : '0';
    // the badge names the pinned time only: before the first click (and after the loop wraps) it is not shown at all
    // (2026-11-23: the intro label 'every sound, what and when' removed)
    this.badge.textContent = m ? 'boxes at ' + fmt(m.t) : '';
    this.badge.style.display = m ? '' : 'none';
    // the full list stays; at a pinned time the sounds heard then are highlighted (speech: the line heard then)
    this.rows.forEach(function (r) {
      const heard = !!m && r.ev.bars.some(function (b) { return b.s - 1e-6 <= t && t <= b.e + 1e-6; });
      r.el.classList.toggle('is-heard', heard && snap > 0.5);
      let text;
      if (r.ev.type === 'speech') {
        let tx = null;
        r.ev.bars.forEach(function (b) { if (b.tx && (!m ? !tx : b.s <= t + 1e-6)) tx = b.tx; });
        text = tx ? '\u201c' + tx + '\u201d' : '';
      } else {
        text = r.ev.bars.map(function (b) { return b.s.toFixed(1) + '\u2013' + b.e.toFixed(1) + ' s'; }).join(' \u00B7 ');
      }
      if (text !== r.text) { r.line.textContent = text; r.text = text; }
    });
    this.tl.reveal(Infinity);
    this.tl.playhead(t, false);
    if (this.moments.length) this.setPick((m || this.moments[0]).t);  // the click-through opens the shown time
    this.setState(fadeOut > 0 ? 'reset' : (k < 0 ? 'idle' : 'pin' + (k + 1)));
    this.link.style.opacity = String(1 - 0.85 * fadeOut);
  };
  PointTime.prototype.finalMs = function () { return this.CLICK[this.CLICK.length - 1] + 900; };

  // ---- 3. Search for a sound: a search field types a query (the exact text sent to the model); everything else dims,
  // the answered source stays boxed and bright, only its lane lights up, a small answer appears; then the next query.
  // frameT: one still time for every query, or one per query (a query whose answer is boxed in another shot gets its own
  // frame; the frame changes when that query starts typing). Each query's slot fits its typing, so every answer holds
  // equally long (timing(k)).
  function Search(clip, labels, frameT) {
    Figure.call(this, {
      mode: 'query', name: 'Search for a sound', clip: clip.id,
      pick: Math.max(0, clip.modes.queries.findIndex(function (q) { return q.label === labels[0]; })),
      caption: 'Query for a sound, speaker, or quote and SoundingBoxes returns just those corresponding events.',
    });
    const self = this;
    this.clip = clip;
    this.queries = labels.map(function (l) { return clip.modes.queries.filter(function (q) { return q.label === l; })[0]; }).filter(Boolean);
    // per query: type (60 ms / char after 350 ms, at most 1.8 s), a 550 ms hold on the typed query, the answer fades in
    // (420 ms) and holds (1.5 s), then clears (520 ms)
    let start = 0;
    this.slots = this.queries.map(function (q) {
      const len = SB.chipLabel(q.label).length;
      const perChar = Math.min(60, 1800 / len);
      const typeEnd = 350 + len * perChar, answerAt = typeEnd + 550, end = answerAt + 420 + 1500 + 520;
      const slot = { start: start, perChar: perChar, typeEnd: typeEnd, answerAt: answerAt, clearAt: end - 520, end: end };
      start += end;
      return slot;
    });
    this.LOOP = start + 300;
    this.stage = new Stage(clip, true);
    this.watchStills();
    this.link.appendChild(this.stage.el);
    const panel = el('div', 'mf-panel mf-search');
    const field = el('div', 'mf-pill');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16'); svg.setAttribute('class', 'mf-field-icon'); svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<circle cx="6.5" cy="6.5" r="4.5"/><line x1="10" y1="10" x2="14.5" y2="14.5"/>';
    field.appendChild(svg);
    this.typed = el('span', 'mf-typed');
    this.caret = el('span', 'mf-caret');
    this.placeholder = el('span', 'mf-placeholder', 'Describe a sound\u2026');
    const text = this.pillText = el('span', 'mf-pill-text');
    text.appendChild(this.placeholder); text.appendChild(this.typed); text.appendChild(this.caret);
    // the whole query, invisible: its width sets the pill's font size / wrapping before typing starts (fitPill)
    this.measure = el('span', 'mf-measure');
    text.appendChild(this.measure);
    this.pill = field;
    field.appendChild(text);
    panel.appendChild(field);
    // the answer: the source tag + on / off screen, then EVERY range the model returned for the query (speech: one row
    // per line with its time range; other sounds: the caption, then all spans); the range on the frame is emphasised
    this.answer = el('div', 'mf-answer');
    this.ansHead = el('div', 'mf-answer-head');
    this.ansTag = el('b', 'mf-tag');
    this.ansMeta = el('span', 'mf-answer-meta');
    this.ansHead.appendChild(this.ansTag); this.ansHead.appendChild(this.ansMeta);
    this.ansList = el('div', 'mf-ans-list');
    this.answer.appendChild(this.ansHead); this.answer.appendChild(this.ansList);
    panel.appendChild(this.answer);
    this.link.appendChild(panel);
    this.tl = new Timeline(clip, clip.events);
    const tagLen = clip.events.reduce(function (m, ev) { return Math.max(m, who(ev).length); }, 0);
    const tagPx = Math.min(96, Math.max(40, Math.ceil(tagLen * 7.4) + 6));
    this.tl.el.style.setProperty('--tag-w', tagPx > 40 ? 'min(' + tagPx + 'px, 20%)' : tagPx + 'px');
    // each lane also gets the answer's own bars (the caption-query output), shown when its source is the answer
    this.tl.lanes.forEach(function (l) { l.answer = el('div', 'mf-tl-answer'); l.track.appendChild(l.answer); });
    this.link.appendChild(this.tl.el);
    // a fixed frame per query (only the query, dimming, boxes and answer change); each answer's box is the model's box
    // sample nearest that frame within the same shot (never across a scene cut)
    this.frames = this.queries.map(function (q, k) { return Array.isArray(frameT) ? frameT[k] : frameT; });
    this.frames.forEach(function (t) { self.stage.addStill(t, kfAt(clip, t)); });
    this.plan = this.queries.map(function (q, k) {
      const t = self.frames[k];
      const ev = q.events[0];
      const f = ev ? answerAt(ev, t, clip.cuts || []) : null;
      const bar = f ? f.bar : (ev ? ev.bars[0] : null);
      return { q: q, qi: clip.modes.queries.indexOf(q), ev: ev, src: ev ? ev.src : -1, t: t, boxT: f ? f.t : null,
               boxes: f ? f.b : null, bar: bar };
    });
  }
  Search.prototype = Object.create(Figure.prototype);

  // An answer's box for the fixed frame at t: the box sample nearest t among the samples in t's shot (between the
  // scene cuts around t); null when the answer has no box in that shot.
  function answerAt(ev, t, cuts) {
    const lo = cuts.filter(function (c) { return c <= t; }).reduce(function (a, c) { return Math.max(a, c); }, -Infinity);
    const hi = cuts.filter(function (c) { return c > t; }).reduce(function (a, c) { return Math.min(a, c); }, Infinity);
    let best = null;
    ev.bars.forEach(function (b) {
      (b.track || []).forEach(function (x) {
        if (!x.b.length || x.t < lo - 1e-6 || x.t >= hi - 1e-6) return;
        if (!best || Math.abs(x.t - t) < Math.abs(best.t - t)) best = { bar: b, t: x.t, b: x.b };
      });
    });
    return best;
  }

  function answerRows(ev) {
    const rows = [];
    ev.bars.slice().sort(function (a, b) { return a.s - b.s; }).forEach(function (b) {
      const last = rows[rows.length - 1];
      if (last && !b.tx && b.s - last.e < 0.05) { last.e = Math.max(last.e, b.e); last.bars.push(b); return; }
      rows.push({ s: b.s, e: b.e, tx: b.tx || null, bars: [b] });
    });
    return rows;
  }

  Search.prototype.render = function (ms) {
    const self = this, clip = this.clip;
    let k = 0;
    while (k < this.slots.length - 1 && ms >= this.slots[k].end + this.slots[k].start) k++;
    const sl = this.slots[k];
    const local = ms - sl.start;
    const p = this.plan[k];
    this.setPick(p.qi);  // the click-through opens the query being shown
    const text = SB.chipLabel(p.q.label);  // as the player's chip shows it
    const answerAt = sl.answerAt;
    const clearAt = sl.clearAt;
    const n = Math.round(clamp((local - 350) / sl.perChar, 0, text.length));
    const cleared = local >= clearAt;
    this.fitPill(text);
    this.typed.textContent = cleared ? '' : text.slice(0, n);
    this.placeholder.style.display = (n === 0 || cleared) ? '' : 'none';
    this.caret.classList.toggle('is-typing', local < answerAt && !cleared);
    const a = cleared ? 0 : ease(prog(local, answerAt, answerAt + 420));
    const fadeOut = prog(ms, this.LOOP - 300, this.LOOP);
    this.setState(fadeOut > 0 ? 'reset' : ('q' + (k + 1) + (local < answerAt ? '-typing' : (cleared ? '-clear' : '-answer'))));
    // the query's fixed frame throughout its slot (while typing too, undimmed and unboxed); boxes once it shows
    const ready = this.stage.still(p.t);
    const items = [];
    if (a > 0 && p.boxes && ready) {
      const src = clip.events[p.src];
      p.boxes.forEach(function (b, j) { items.push({ box: b, color: src ? src.color : '#6b7280', label: j ? '' : (src ? who(src) : '') }); });
    }
    const shown = ready ? a : 0;
    SB.renderBoxes(this.stage.overlay, items);
    this.stage.el.style.setProperty('--veil', (0.72 * shown).toFixed(3));  // everything but the answer box dims
    this.stage.overlay.style.opacity = shown.toFixed(3);
    // lanes: only the events returned for this query, each with the answer's own bars (nothing before the answer)
    const answered = {};
    p.q.events.forEach(function (ev) { if (ev.src >= 0) answered[ev.src] = ev; });
    this.tl.lanes.forEach(function (l) {
      const mine = a > 0 && !!answered[l.ev.index];
      l.el.classList.toggle('is-answer', mine);
      l.el.classList.toggle('is-hidden', !mine);
      l.el.style.opacity = mine ? a.toFixed(3) : '';
      if (mine && l.answerFor !== k) {
        l.answer.innerHTML = '';
        answered[l.ev.index].bars.forEach(function (b) {
          const bar = el('i', 'mf-tl-bar' + (b.on ? '' : ' off'));
          bar.style.left = self.tl.pct(b.s);
          bar.style.width = Math.max(0.5, (b.e - b.s) / clip.duration * 100) + '%';
          l.answer.appendChild(bar);
        });
        l.answerFor = k;
      }
    });
    this.tl.reveal(Infinity);
    this.tl.playhead(0, false);
    // the answer: source, on / off screen, and every returned range (answerRows), the one on the frame emphasised
    if (p.ev && this.ansFor !== k) {
      this.ansFor = k;
      const src = clip.events[p.src];
      this.answer.style.setProperty('--c', src ? src.color : '#6b7280');
      this.ansTag.textContent = src ? who(src) : who(p.ev);
      const on = p.ev.bars.some(function (b) { return b.on; }), off = p.ev.bars.some(function (b) { return !b.on; });
      this.ansMeta.textContent = on && off ? 'on / off screen' : (on ? 'on screen' : 'off screen');
      const list = this.ansList;
      list.innerHTML = '';
      const rows = answerRows(p.ev);
      if (!rows.some(function (r) { return r.tx; })) {  // not speech: the caption once, then all spans on one row
        list.appendChild(el('div', 'mf-ans-cap', short(p.ev.caption, 70)));
        const spans = el('div', 'mf-ans-spans');
        rows.forEach(function (r, i) {
          if (i) spans.appendChild(document.createTextNode(' \u00B7 '));
          spans.appendChild(el('span', 'mf-ans-t' + (r.bars.indexOf(p.bar) >= 0 ? ' is-current' : ''), r.s.toFixed(1) + '\u2013' + r.e.toFixed(1) + ' s'));
        });
        list.appendChild(spans);
      } else {
        rows.forEach(function (r) {
          const row = el('div', 'mf-ans-row' + (r.bars.indexOf(p.bar) >= 0 ? ' is-current' : ''));
          row.appendChild(el('span', 'mf-ans-t', r.s.toFixed(1) + '\u2013' + r.e.toFixed(1) + ' s'));
          row.appendChild(el('span', 'mf-ans-q', r.tx ? '\u201c' + r.tx + '\u201d' : ''));
          list.appendChild(row);
        });
      }
    }
    this.answer.style.opacity = a.toFixed(3);
    this.answer.style.transform = 'translateY(' + ((1 - a) * 6).toFixed(1) + 'px)';
    this.link.style.opacity = String(1 - 0.85 * fadeOut);
  };
  Search.prototype.fitPill = function (text) {
    const avail = this.pillText.clientWidth - 1;
    const key = text + '|' + avail;
    if (key === this.fitKey) return;
    this.fitKey = key;
    this.pillText.style.fontSize = '';
    this.measure.textContent = text;
    const w = this.measure.offsetWidth;  // at the pill's own font size
    let sc = 1, wrap = false;
    if (avail > 0 && w > avail) {
      sc = Math.max(0.85, Math.floor(avail / w * 1000) / 1000);
      this.pillText.style.fontSize = sc.toFixed(3) + 'em';
      wrap = this.measure.offsetWidth > avail;  // measured again at that size (glyph widths do not scale exactly)
    }
    this.pillText.style.fontSize = sc === 1 ? '' : sc.toFixed(3) + 'em';
    this.pill.classList.toggle('is-wrap', wrap);
    this.fit = { scale: sc, wrap: wrap };
  };
  // the last query's answer, fully shown
  Search.prototype.finalMs = function () {
    const sl = this.slots[this.slots.length - 1];
    return sl.start + sl.answerAt + 700;
  };
  // absolute times (ms in the loop) of query k: start, typing done, answer starts, clear, end
  Search.prototype.timing = function (k) {
    const sl = this.slots[k];
    return { start: sl.start, typeEnd: sl.start + sl.typeEnd, answerAt: sl.start + sl.answerAt, clearAt: sl.start + sl.clearAt,
             end: sl.start + sl.end, perChar: sl.perChar };
  };

  // ---- playback: each figure runs while it is on screen, from its own clock; reduced motion = final frame
  function Player(fig) {
    const self = this;
    this.fig = fig;
    fig.player = this;
    this.visible = false;
    this.raf = 0;
    this.tick = function (now) {
      if (!self.visible) { self.raf = 0; return; }
      if (fig.t0 == null) fig.t0 = now - fig.ms;
      fig.ms = (now - fig.t0) % fig.LOOP;
      if (now - fig.t0 >= fig.LOOP) fig.t0 = now - fig.ms;
      fig.render(fig.ms);
      self.raf = requestAnimationFrame(self.tick);
    };
  }
  Player.prototype.kick = function () {
    if (media('(prefers-reduced-motion: reduce)')) { this.fig.running = false; this.fig.ms = this.fig.finalMs(); this.fig.render(this.fig.ms); return; }
    if (this.visible && !this.raf) { this.fig.t0 = null; this.raf = requestAnimationFrame(this.tick); }
  };
  Player.prototype.show = function (on) {
    this.visible = on;
    this.fig.running = on;
    if (!on) { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; if (this.fig.stage) this.fig.stage.stop(); return; }
    this.kick();
  };

  function init() {
    const root = document.getElementById('mf-grid');
    if (!root || !window.SB_CLIPS) return;
    const figs = [
      // Guitar and voice, 2nd-shot crop (the same clip10 as in the hero and the player; opens it at the shown time)
      new Describe(byId('clip10')),
      new PointTime(byId('clip20'), [0.5819, 3.7819, 5.5819]),
      new Search(byId('clip22'), ['Audience laughter', 'the blonde woman in the green coat',
        '\u201cSee, Pheebs, I promised you no one would die\u201d'], [6.2, 6.2, 1.0]),
    ];
    figs.forEach(function (f) { root.appendChild(f.el); });
    window.modeFigs = figs;
    const reduced = media('(prefers-reduced-motion: reduce)');
    figs.forEach(function (f) {
      const p = new Player(f);
      f.ms = reduced ? f.finalMs() : 0;
      f.render(f.ms);
      if (reduced) return;
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(function (entries) {
          entries.forEach(function (e) { p.show(e.isIntersecting); });
        }, { threshold: 0.35 }).observe(f.fig);
      } else {
        p.show(true);
      }
    });
  }
  SB.modeFigures = { Describe: Describe, PointTime: PointTime, Search: Search };

  // Open a mode / clip / time (Box any moment) or query index (Search for a sound) in the results player and scroll
  // to it (the live page; also used for index.html?mode=...&clip=...&t=...|q=... links).
  SB.openInPlayer = function (mode, clipId, pick) {
    const P = window.sbPlayer;
    if (!P) return;
    P.show(mode, clipId, pick);
    const target = document.getElementById('explore') || P.root;
    if (target.scrollIntoView) target.scrollIntoView({ behavior: media('(prefers-reduced-motion: reduce)') ? 'auto' : 'smooth', block: 'start' });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
