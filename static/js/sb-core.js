(function () {
  'use strict';
  const SB = window.SB = window.SB || {};

  SB.TYPE_NAMES = { speech: 'speech', music: 'music', sfx: 'sound', background: 'sound', misc: 'sound' };
  SB.TYPE_TAGS = { sfx: 'sound', background: 'sound', misc: 'sound' };
  SB.typeTag = function (type) { return SB.TYPE_TAGS[type] || type; };

  // One clearly distinct color per source (speaker or sound) in a clip, in order of first appearance; the same color
  // is used for its boxes, timeline bars and rows. Labels on light colors use dark text (SB.textOn).
  // Okabe-Ito (color-blind safe), yellow darkened to hold on a white page (design kit v2, set III).
  let SOURCE_COLORS = ['#0072B2', '#E69F00', '#009E73', '#D55E00', '#CC79A7', '#56B4E9', '#C9B400', '#1A1A1A'];
  // Palette override for previewing: ?palette=0072B2,F2B705,... in the page URL, or SB.setPalette([...]).
  SB.setPalette = function (colors) {
    SOURCE_COLORS = colors.map(function (c) { return c.charAt(0) === '#' ? c : '#' + c; });
    (window.SB_CLIPS || []).forEach(function (c) { c._prepared = false; });
  };
  const paletteParam = new URLSearchParams(window.location.search).get('palette');
  if (paletteParam) SB.setPalette(paletteParam.split(',').filter(Boolean));

  // Translucent fill inside each box (like SAM Audio's highlighted objects); 0 disables it.
  SB.BOX_FILL_ALPHA = 0.22;
  SB.rgba = function (hex, a) {
    const v = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((v >> 16) & 255) + ',' + ((v >> 8) & 255) + ',' + (v & 255) + ',' + a + ')';
  };

  SB.textOn = function (hex) {
    const v = parseInt(hex.slice(1), 16), r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 160 ? '#1a1a1a' : '#fff';
  };

  SB.el = function (tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  SB.fmt = function (t) { return t.toFixed(1) + ' s'; };

  // Standard speaker icon for sound toggles (inline SVG, currentColor, 1em-ish): waves when sound is on, a cross when muted.
  SB.speakerIcon = function (on) {
    return '<svg class="sb-speaker" viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
      '<path d="M2 5.8h2.6L8.3 2.8v10.4L4.6 10.2H2z" fill="currentColor"/>' +
      (on ? '<path d="M10.4 5.5a3.6 3.6 0 0 1 0 5M12.3 3.6a6.3 6.3 0 0 1 0 8.8"/>' : '<path d="M10.6 5.9l4 4.2M14.6 5.9l-4 4.2"/>') +
      '</svg>';
  };

  // Assign ev.index and ev.color once per clip: each source gets its own color, in order of first appearance.
  SB.prepareClip = function (clip) {
    if (clip._prepared) return clip;
    clip.events.forEach(function (ev, i) { ev.index = i; });
    const first = function (ev) { return ev.bars.reduce(function (m, x) { return Math.min(m, x.s); }, Infinity); };
    clip.events.slice().sort(function (x, y) { return first(x) - first(y) || x.index - y.index; })
      .forEach(function (ev, k) { ev.color = SOURCE_COLORS[k % SOURCE_COLORS.length]; });
    clip._prepared = true;
    return clip;
  };

  // Boxes at time t from a keyframe track: linear interpolation between keyframes, held at the ends;
  // a change in the number of boxes snaps to the nearer keyframe.
  SB.interp = function (track, t) {
    if (!track.length) return [];
    if (t <= track[0].t) return track[0].b;
    const last = track[track.length - 1];
    if (t >= last.t) return last.b;
    let i = 0;
    while (i < track.length - 1 && track[i + 1].t <= t) i++;
    const a = track[i], b = track[i + 1];
    const f = (b.t - a.t) > 1e-6 ? (t - a.t) / (b.t - a.t) : 0;
    if (a.b.length !== b.b.length) return (f < 0.5 ? a : b).b;
    return a.b.map(function (box, j) { return box.map(function (c, k) { return c + (b.b[j][k] - c) * f; }); });
  };

  SB.isActive = function (bar, t) { return t >= bar.s && t < bar.e; };

  SB.boxesAt = function (bar, t) {
    if (!SB.isActive(bar, t) || !bar.track.length) return [];
    if (bar.noLead && t < bar.track[0].t) return [];
    return SB.interp(bar.track, t);
  };

  // Label popup (hero + Explore player): a label whose text is cut (CSS ellipsis / line clamp) shows its full text in a
  // small light popup on hover, on keyboard focus (it is then focusable) and on a tap; never for a label that fits.
  // SB.labelPop.add(owner, textEl, {text, who, color}); .sync() after rendering (tabindex only on cut labels).
  const pop = { el: null, owner: null, at: 0, targets: [] };
  function isTruncated(t) { return t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 1; }
  function hidePop() {
    if (pop.el) pop.el.classList.remove('is-shown');
    pop.owner = null;
  }
  function showPop(owner) {
    const d = owner.sbPop;
    if (!d || !isTruncated(d.textEl)) { hidePop(); return; }
    if (!pop.el) {
      pop.el = SB.el('div', 'sb-label-pop');
      pop.el.setAttribute('role', 'tooltip');
      pop.el.id = 'sb-label-pop';
      document.body.appendChild(pop.el);
    }
    pop.el.innerHTML = '';
    pop.el.style.setProperty('--c', d.color);
    if (d.who) pop.el.appendChild(SB.el('b', null, d.who));
    pop.el.appendChild(SB.el('span', null, d.text));
    pop.el.classList.add('is-shown');
    if (pop.owner !== owner) pop.at = Date.now();
    pop.owner = owner;
    const r = d.textEl.getBoundingClientRect(), w = pop.el.offsetWidth, h = pop.el.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left - 8));
    const below = r.bottom + 6 + h <= window.innerHeight - 4;
    pop.el.style.left = left + 'px';
    pop.el.style.top = (below ? r.bottom + 6 : Math.max(4, r.top - h - 6)) + 'px';
  }
  function addPop(owner, textEl, d) {
    owner.sbPop = { textEl: textEl, text: d.text, who: d.who, color: d.color };
    owner.addEventListener('mouseenter', function (e) { if (!e.pointerType || e.pointerType === 'mouse') showPop(owner); });
    owner.addEventListener('mouseleave', function () { if (pop.owner === owner && document.activeElement !== owner) hidePop(); });
    owner.addEventListener('focus', function () { showPop(owner); });
    owner.addEventListener('blur', function () { if (pop.owner === owner) hidePop(); });
    // a tap toggles (the focus that comes with it has just shown it: no toggle within the same gesture); a mouse click keeps it
    owner.addEventListener('click', function (e) {
      if (e.pointerType === 'mouse' || (pop.owner === owner && Date.now() - pop.at < 400)) { showPop(owner); return; }
      if (pop.owner === owner) hidePop(); else showPop(owner);
    });
    pop.targets.push(owner);
  }
  // keyboard access only where the text is cut (re-checked on render / resize / font load)
  function syncPops() {
    pop.targets = pop.targets.filter(function (o) { return o.isConnected; });
    pop.targets.forEach(function (o) {
      const cut = isTruncated(o.sbPop.textEl);
      o.classList.toggle('is-truncated', cut);
      if (cut) { o.tabIndex = 0; o.setAttribute('aria-describedby', 'sb-label-pop'); }
      else { o.removeAttribute('tabindex'); o.removeAttribute('aria-describedby'); }
    });
    if (pop.owner && !pop.owner.isConnected) hidePop();
  }
  document.addEventListener('pointerdown', function (e) { if (pop.owner && !pop.owner.contains(e.target)) hidePop(); }, true);
  window.addEventListener('scroll', function () { if (pop.owner && document.activeElement !== pop.owner) hidePop(); }, { passive: true });
  window.addEventListener('resize', function () { hidePop(); syncPops(); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(syncPops);

  SB.labelPop = { add: addPop, sync: syncPops, hide: hidePop, isTruncated: isTruncated,
    el: function () { return pop.el; }, owner: function () { return pop.owner; } };

  SB.fullLabel = function (ev) { return (ev.laneFull || ev.lane).replace(/^S\d+:\s*/, ''); };

  // Timeline legend (Explore player + hero When module): on screen (solid swatch) / off screen (hatched) / scene cut
  // (dotted hairline), plus the Explore player's requested time (withMoment; CSS shows it in Box any moment only). All
  // items always, whatever the clip (a clip without off-screen spans or scene cuts keeps them). Styles: sb-player.css.
  SB.timelineLegend = function (withMoment) {
    const legend = SB.el('div', 'sb-legend');
    const item = function (swatchCls, text, cls) {
      const s = SB.el('span', cls || null);
      s.appendChild(SB.el('i', swatchCls));
      s.appendChild(document.createTextNode(text));
      legend.appendChild(s);
      return s;
    };
    item('sb-swatch', 'on screen', 'sb-legend-onoff');
    item('sb-swatch hatched', 'off screen', 'sb-legend-onoff');
    item('sb-cut-swatch', 'scene cut');
    if (withMoment) item('sb-moment-swatch', 'requested time', 'sb-legend-moment');
    return legend;
  };

  // Short label for a box: the speaker id for speech, otherwise the shown category (numbered when a clip has several
  // events with the same shown category, e.g. "sound 1", "sound 2" -- sfx and background are both "sound").
  SB.boxLabel = function (clip, ev) {
    if (ev.type === 'speech') return ev.label;
    if (!clip._boxLabels) {
      const counts = {}, seen = {};
      clip.events.forEach(function (e) { if (e.type !== 'speech') counts[SB.typeTag(e.type)] = (counts[SB.typeTag(e.type)] || 0) + 1; });
      clip._boxLabels = new Map();
      clip.events.forEach(function (e) {
        if (e.type === 'speech') return;
        const tag = SB.typeTag(e.type);
        seen[tag] = (seen[tag] || 0) + 1;
        clip._boxLabels.set(e, counts[tag] > 1 ? tag + ' ' + seen[tag] : tag);
      });
    }
    return clip._boxLabels.get(ev) || SB.typeTag(ev.type);
  };

  // Draw the sources sounding at time t on an overlay that exactly covers the video (same aspect ratio): a 2 px outline
  // in the source color with a small tag on its corner; tags whose corners nearly coincide are stacked.
  SB.drawBoxes = function (overlay, clip, t) {
    const items = [];
    clip.events.forEach(function (ev) {
      ev.bars.forEach(function (bar) {
        SB.boxesAt(bar, t).forEach(function (box, k) {
          items.push({ box: box, color: ev.color, label: k ? '' : SB.boxLabel(clip, ev) });
        });
      });
    });
    SB.renderBoxes(overlay, items);
  };

  // items: [{box: [x0, y0, x1, y1] on the 0-1000 grid, color, label ('' = no tag)}]
  SB.renderBoxes = function (overlay, items) {
    const corners = [];
    items.forEach(function (it) {
      if (!it.label) { it.stack = 0; return; }
      it.stack = corners.filter(function (c) { return Math.abs(c[0] - it.box[0]) < 90 && Math.abs(c[1] - it.box[1]) < 60; }).length;
      corners.push([it.box[0], it.box[1]]);
    });
    while (overlay.children.length < items.length) {
      const d = SB.el('div', 'sb-box');
      d.appendChild(SB.el('span', 'sb-box-label'));
      overlay.appendChild(d);
    }
    while (overlay.children.length > items.length) overlay.removeChild(overlay.lastChild);
    items.forEach(function (it, i) {
      const d = overlay.children[i], b = it.box;
      d.style.left = b[0] / 10 + '%';
      d.style.top = b[1] / 10 + '%';
      d.style.width = Math.max(0, b[2] - b[0]) / 10 + '%';
      d.style.height = Math.max(0, b[3] - b[1]) / 10 + '%';
      d.style.setProperty('--c', it.color);
      d.style.setProperty('--on-c', SB.textOn(it.color));
      d.style.setProperty('--c-fill', SB.rgba(it.color, SB.BOX_FILL_ALPHA));
      d.style.setProperty('--stack', it.stack);
      d.classList.toggle('label-inside', b[1] < 60);
      const lab = d.firstChild;
      lab.textContent = it.label;
      lab.style.display = it.label ? '' : 'none';
    });
  };

  SB.boxesSvg = function (boxes, color) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 1000 1000');
    svg.setAttribute('preserveAspectRatio', 'none');
    boxes.forEach(function (b) {
      const r = document.createElementNS(ns, 'rect');
      const attrs = { x: b[0], y: b[1], width: b[2] - b[0], height: b[3] - b[1], fill: 'none', stroke: color,
                      'stroke-width': 14 };
      Object.keys(attrs).forEach(function (k) { r.setAttribute(k, String(attrs[k])); });
      svg.appendChild(r);
    });
    return svg;
  };

  // Details of one event segment (caption block): a rule in the source color; name, time range and screen on one
  // line; the line (speech) or the caption; up to three keyframes with that source's boxes.
  SB.eventDetails = function (clip, ev, bar) {
    const frag = SB.el('div', 'sb-details-body');
    frag.style.setProperty('--c', ev.color);
    const head = SB.el('div', 'sb-details-head');
    head.appendChild(SB.el('span', 'sb-details-who', ev.type === 'speech' && ev.speaker ? ev.speaker : (SB.TYPE_NAMES[ev.type] || ev.type)));
    head.appendChild(SB.el('span', 'sb-details-time', bar.s.toFixed(1) + '\u2013' + bar.e.toFixed(1) + ' s'));
    head.appendChild(SB.el('span', 'sb-details-vis', bar.on ? 'on screen' : 'off screen'));
    frag.appendChild(head);
    const tx = bar.tx || (ev.type === 'speech' ? ev.transcript : null);
    if (tx) frag.appendChild(SB.el('div', 'sb-details-tx', '\u201c' + tx + '\u201d'));
    frag.appendChild(SB.el('div', 'sb-details-caption', ev.caption));
    if (bar.kf && bar.kf.length) {
      const frames = SB.el('div', 'sb-details-frames');
      bar.kf.forEach(function (f) {
        const fig = SB.el('figure');
        const box = SB.el('div', 'sb-kf');
        const img = SB.el('img'); img.src = (clip.kfBase || '') + f.src; img.alt = ''; img.loading = 'lazy';
        box.appendChild(img);
        box.appendChild(SB.boxesSvg(f.b, ev.color));
        fig.appendChild(box);
        fig.appendChild(SB.el('figcaption', null, f.t.toFixed(1) + ' s'));
        frames.appendChild(fig);
      });
      frag.appendChild(frames);
    }
    return frag;
  };

  // Posters are a picked frame from the middle of the clip, not its first frame: while one is showing (before the first
  // play or seek) the stage gets .is-poster and its time-0 boxes are hidden, so they never sit on the wrong frame.
  SB.watchPoster = function (stage, video) {
    ['play', 'seeked'].forEach(function (e) {
      video.addEventListener(e, function () { stage.classList.remove('is-poster'); });
    });
  };

  // Small cursor-arrow icon (the timelines' "this is interactive" cue: lane ends, the hint above the player's timeline).
  SB.pointerIcon = function (cls) {
    const span = SB.el('span', cls);
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = '<svg viewBox="0 0 12 14"><path d="M1.5 1 L1.5 11 L4 8.8 L5.8 12.8 L7.6 12 L5.8 8.1 L9.5 8.1 Z"/></svg>';
    return span;
  };

  // Pointer tooltip for timeline bars carrying data-tip (e.g. "S2 \u00B7 2.3\u20133.6 s \u00B7 click to jump"); mouse only.
  let tipEl = null;
  SB.barTooltip = function (container) {
    const hide = function () { if (tipEl) tipEl.style.display = 'none'; };
    container.addEventListener('pointermove', function (e) {
      const b = e.pointerType === 'mouse' && e.target.closest ? e.target.closest('.sb-bar[data-tip]') : null;
      if (!b) { hide(); return; }
      if (!tipEl) { tipEl = SB.el('div', 'sb-bar-tip'); document.body.appendChild(tipEl); }
      tipEl.textContent = b.dataset.tip;
      tipEl.style.display = 'block';
      tipEl.style.left = Math.min(window.innerWidth - tipEl.offsetWidth - 8, e.clientX + 14) + 'px';
      tipEl.style.top = (e.clientY + 16) + 'px';
    });
    container.addEventListener('pointerleave', hide);
    window.addEventListener('scroll', hide, { passive: true });
  };

  SB.chipLabel = function (label) {
    return String(label).replace(/^([\s"'\u201C\u2018(]*)(\p{Ll})/u, function (m, pre, ch) { return pre + ch.toUpperCase(); });
  };

  // A seekable URL for a video: an in-memory blob of the file (fetched once per URL; URLs carry a content stamp ?v=, and
  // the fetch revalidates with the server), so seeking works even when the
  // server ignores Range requests (python http.server reports seekable [0, 0] until fully buffered). Returns a promise
  // resolving to the blob URL (the original URL if fetch fails); without fetch / blob support the promise carries
  // .sync = the original URL.
  const blobUrls = {};
  SB.seekableUrl = function (url) {
    if (!url || /^blob:/.test(url) || !window.fetch || !window.URL || !URL.createObjectURL) {
      const p = Promise.resolve(url);
      p.sync = url;
      return p;
    }
    if (!blobUrls[url]) {
      blobUrls[url] = fetch(url, { cache: 'no-cache' }).then(function (r) { return r.ok ? r.blob() : Promise.reject(r.status); })
        .then(function (b) { return URL.createObjectURL(b); })
        .catch(function () { return url; });
    }
    return blobUrls[url];
  };

  SB.bindScrub = function (o) {
    const tl = o.el;
    let drag = null, swallowClick = false, touchPress = false;
    if (o.noTouchClick) {
      document.addEventListener('touchend', function (e) {
        if (!touchPress) return;
        touchPress = false;
        if (e.cancelable) e.preventDefault();
      }, { capture: true, passive: false });
    }
    const timeAt = function (x) {
      const m = tl.querySelector('.sb-marks');
      const r = m ? m.getBoundingClientRect() : null;
      if (!r || r.width <= 0) return null;
      return Math.max(0, Math.min(1, (x - r.left) / r.width)) * o.duration();
    };
    const begin = function (x) {
      drag.started = true;
      o.root.classList.add('is-scrubbing');
      if (o.onStart) o.onStart();
      if (!o.video.paused) o.video.pause();
      const t = timeAt(x);
      if (t != null) o.scrubTo(t);
    };
    const end = function (e) {
      if (!drag) return;
      const d = drag;
      drag = null;
      if (d.started) {
        o.root.classList.remove('is-scrubbing');
        swallowClick = true;
        setTimeout(function () { swallowClick = false; }, 0);
        if (d.wasPlaying) o.video.play().catch(function () {});
        return;
      }
      if (d.bar && o.onTap && e && e.type === 'pointerup') o.onTap(d.bar, e);
    };
    tl.addEventListener('pointerdown', function (e) {
      if ((e.button != null && e.button > 0) || !o.duration()) return;
      const head = e.target.closest && e.target.closest('.sb-playhead');
      const onTrack = e.target.closest && e.target.closest('.sb-track');
      if (!head && !onTrack) return;
      const bar = !head && e.target.closest('.sb-bar');
      drag = { id: e.pointerId, x0: e.clientX, started: false, wasPlaying: !o.video.paused, bar: bar || null };
      touchPress = e.pointerType === 'touch';
      try { tl.setPointerCapture(e.pointerId); } catch (_) { /* synthetic event */ }
      e.preventDefault();
      if (head) head.focus({ preventScroll: true });
      if (!bar) begin(e.clientX);
    });
    tl.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.started) {
        if (Math.abs(e.clientX - drag.x0) < 4) return;
        begin(e.clientX);
        return;
      }
      const t = timeAt(e.clientX);
      if (t != null) o.scrubTo(t);
    });
    tl.addEventListener('pointerup', end);
    tl.addEventListener('pointercancel', end);
    tl.addEventListener('lostpointercapture', function () { end(null); });
    // a drag ends with a click on whatever is under the pointer: not a jump
    tl.addEventListener('click', function (e) { if (swallowClick) { e.stopPropagation(); e.preventDefault(); } }, true);
    tl.addEventListener('keydown', function (e) {
      if (!e.target.classList || !e.target.classList.contains('sb-playhead')) return;
      const d = o.duration(), t = o.video.currentTime || 0, k = o.keyStep ? o.keyStep() : 0.5;
      const dir = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
      const to = dir && o.keyTo ? o.keyTo(t, dir) : { ArrowLeft: t - k, ArrowRight: t + k, ArrowDown: t - k, ArrowUp: t + k, Home: 0, End: d - 0.05 }[e.key];
      if (to == null) return;
      e.preventDefault();
      if (o.onStart) o.onStart();
      o.scrubTo(Math.max(0, Math.min(d - 0.05, to)));
    });
    return { dragging: function () { return !!(drag && drag.started); } };
  };

  // The timeline playhead as a draggable, focusable slider (SB.bindScrub); the grip widens its hit area.
  SB.playhead = function (duration) {
    const head = SB.el('div', 'sb-playhead');
    head.tabIndex = 0;
    head.setAttribute('role', 'slider');
    head.setAttribute('aria-label', 'Playback position (drag, or use the arrow keys)');
    head.setAttribute('aria-valuemin', '0');
    head.setAttribute('aria-valuemax', duration.toFixed(1));
    head.appendChild(SB.el('span', 'sb-playhead-grip'));
    let shown = null;
    head.setTime = function (t) {
      head.style.left = Math.max(0, Math.min(100, t / duration * 100)) + '%';
      const v = (Math.round(t * 10) / 10).toFixed(1);
      if (v !== shown) { shown = v; head.setAttribute('aria-valuenow', v); head.setAttribute('aria-valuetext', v + ' s'); }
    };
    return head;
  };

  SB.stripImage = function (c) { return c.still || c.poster; };

  // Clip strips (hero, results player, AVATAR-300 examples): one row of 150 px frames that scrolls sideways, with light
  // round arrow buttons at its ends (hidden at the start / end and when everything fits; about a page of frames per
  // click), an edge fade on the side that has more, Left / Right between focused frames, and the active frame kept in
  // view. Styles: sb-player.css (.sb-snav).
  const CHEVRON = { prev: 'M10 3 5 8l5 5', next: 'M6 3l5 5-5 5' };
  SB.stripNav = function (strip, what) {
    if (!strip || strip.dataset.snav) return null;
    strip.dataset.snav = '1';
    const wrap = SB.el('div', 'sb-snav');
    strip.parentNode.insertBefore(wrap, strip);
    wrap.appendChild(strip);
    strip.classList.add('sb-snav-strip');
    if (!strip.id) strip.id = 'sb-snav-' + (++SB._snavCount || (SB._snavCount = 1));
    const btn = function (dir, label) {
      const b = SB.el('button', 'sb-snav-btn sb-snav-' + dir);
      b.type = 'button';
      b.setAttribute('aria-label', label);
      b.setAttribute('aria-controls', strip.id);
      b.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path d="' + CHEVRON[dir] +
        '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      wrap.appendChild(b);
      return b;
    };
    const prev = btn('prev', 'Show previous ' + (what || 'clips'));
    const next = btn('next', 'Show more ' + (what || 'clips'));
    const update = function () {
      const max = strip.scrollWidth - strip.clientWidth;
      const atStart = strip.scrollLeft <= 2, atEnd = strip.scrollLeft >= max - 2;
      wrap.classList.toggle('is-overflowing', max > 2);
      wrap.classList.toggle('at-start', atStart);
      wrap.classList.toggle('at-end', atEnd);
      prev.disabled = atStart;
      next.disabled = atEnd || max <= 2;
    };
    const page = function () {
      const first = strip.firstElementChild;
      const gap = parseFloat(getComputedStyle(strip).columnGap) || 0;
      const w = first ? first.getBoundingClientRect().width + gap : 150;
      return Math.max(w, (Math.floor(strip.clientWidth / w) - 0.5) * w);  // about a page, half a frame of overlap
    };
    const smooth = function () { return !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); };
    const go = function (dir) { strip.scrollBy({ left: dir * page(), behavior: smooth() ? 'smooth' : 'auto' }); };
    prev.addEventListener('click', function () { go(-1); });
    next.addEventListener('click', function () { go(1); });
    strip.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    if (window.ResizeObserver) new ResizeObserver(update).observe(strip);
    strip.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const items = Array.prototype.slice.call(strip.children);
      const i = items.indexOf(document.activeElement);
      if (i < 0) return;
      const j = Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
      if (j !== i) { e.preventDefault(); items[j].focus(); }
    });
    const reveal = function () {  // keep the active frame in view (e.g. a clip opened from a link)
      const a = strip.querySelector('.is-active');
      if (!a || strip.scrollWidth <= strip.clientWidth) return;
      const l = a.offsetLeft - strip.offsetLeft, r = l + a.offsetWidth;
      if (l < strip.scrollLeft || r > strip.scrollLeft + strip.clientWidth) {
        strip.scrollTo({ left: Math.max(0, l - 40), behavior: smooth() ? 'smooth' : 'auto' });
      }
    };
    if (window.MutationObserver) {
      new MutationObserver(reveal).observe(strip, { subtree: true, attributes: true, attributeFilter: ['class'] });
    }
    update();
    return { update: update, wrap: wrap };
  };

})();
