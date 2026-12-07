/* Canapé vs Couloir — interface */
(function () {
  'use strict';
  const G = window.CVC_GEOM, P = window.CVC_PLAN, DEG = G.DEG;
  const $ = s => document.querySelector(s);
  const STORAGE_KEY = 'canape-vs-couloir/v2'; // v2 : le plan du couloir remplace l'exemple générique
  const PRECISION = { fast: { res: 2, ang: 3 }, normal: { res: 1, ang: 2 }, fine: { res: 1, ang: 1 } };
  const fmt = P.fmt;

  /* ============================ État ============================ */

  /** L'unique plan de l'application : le couloir défini dans js/plan.js (copie profonde). */
  function defaultState() {
    const p = JSON.parse(JSON.stringify(window.CVC_PLAN_COULOIR));
    p.polygon = p.variants[p.variant].polygon;
    return p;
  }

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (s && Array.isArray(s.polygon) && s.polygon.length >= 3) return mergeDefaults(s);
    } catch (e) { /* ignore */ }
    return null;
  }

  function mergeDefaults(s) {
    const d = defaultState();
    const toPoly = pts => pts.map(p => ({ x: +p.x, y: +p.y }));
    const variants = Array.isArray(s.variants)
      ? s.variants.filter(v => v && Array.isArray(v.polygon) && v.polygon.length >= 3).map(v => ({ name: String(v.name || 'Variante'), polygon: toPoly(v.polygon) }))
      : [];
    const vi = variants.length ? Math.min(Math.max(0, s.variant | 0), variants.length - 1) : 0;
    return {
      version: 1,
      variants: variants.length ? variants : null,
      variant: vi,
      polygon: variants.length ? variants[vi].polygon : toPoly(s.polygon),
      obstacles: (s.obstacles || []).map(o => ({ name: o.name || 'Obstacle', x: +o.x, y: +o.y, w: +o.w, h: +o.h, under: +o.under || 0 })),
      furniture: Object.assign(d.furniture, s.furniture),
      start: Object.assign(d.start, s.start),
      goal: Object.assign(d.goal, s.goal),
      params: Object.assign(d.params, s.params, { orient: Object.assign(d.params.orient, s.params && s.params.orient) })
    };
  }

  let state = load() || defaultState();
  const save = () => {
    // le plan affiché est celui de la variante active
    if (state.variants && state.variants[state.variant]) state.variants[state.variant].polygon = state.polygon;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* quota */ }
  };
  const variantName = () => (state.variants && state.variants[state.variant] ? state.variants[state.variant].name : 'Plan de base');

  let results = [];        // une entrée par position de transport
  let selected = -1;       // résultat affiché
  const anim = { frame: 0, playing: false, speed: 0.5, last: 0 };
  let running = false, cancelRequested = false;
  let hoverVertex = -1;

  /* ============================ Meuble ============================ */

  function orientations() {
    const f = state.furniture, m = Math.max(0, state.params.margin || 0), o = state.params.orient;
    if (f.shape === 'L') {
      return [{
        key: 'flat', label: 'À plat', foot: `${fmt(f.L)} × ${fmt(Math.max(f.D, f.P))} cm au sol`, vert: f.H,
        shape: G.makeLShape(f.L, f.P, f.D, f.Pr, m, f.mirror), prep: null
      }];
    }
    const out = [];
    const add = (key, label, a, b, vert, prep) => out.push({
      key, label, vert, prep, foot: `${fmt(a)} × ${fmt(b)} cm au sol, ${fmt(vert)} cm de haut`, shape: G.makeRectShape(a, b, m)
    });
    if (o.flat) add('flat', 'À plat', f.L, f.P, f.H, null);
    if (o.side) add('side', 'Couché sur le dos / le flanc', f.L, f.H, f.P,
      `Coucher le meuble sur le dos (ou le flanc) avant de le déplacer : il occupe alors ${fmt(f.L)} × ${fmt(f.H)} cm au sol et ${fmt(f.P)} cm de haut.`);
    if (o.upright) add('upright', 'Debout sur une extrémité', Math.max(f.P, f.H), Math.min(f.P, f.H), f.L,
      `Redresser le meuble à la verticale, posé sur une extrémité : il occupe alors ${fmt(f.P)} × ${fmt(f.H)} cm au sol et ${fmt(f.L)} cm de haut.`);
    return out;
  }

  function displayShape() {
    if (selected >= 0 && results[selected] && results[selected].shape) return results[selected].shape;
    const os = orientations();
    const f = state.furniture;
    return os.length ? os[0].shape : G.makeRectShape(f.L, f.P, 0);
  }

  /* ============================ Vue / canvas ============================ */

  const canvas = $('#plan'), ctx = canvas.getContext('2d');
  const view = { scale: 1, ox: 0, oy: 0 };
  const w2s = (x, y) => [x * view.scale + view.ox, y * view.scale + view.oy];
  const s2w = (sx, sy) => [(sx - view.ox) / view.scale, (sy - view.oy) / view.scale];
  let drawQueued = false;
  const requestDraw = () => { if (!drawQueued) { drawQueued = true; requestAnimationFrame(draw); } };

  function fitView() {
    const pts = state.polygon.concat([{ x: state.start.x, y: state.start.y }, { x: state.goal.x, y: state.goal.y }]);
    const b = G.bbox(pts);
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    const pad = 60;
    const s = Math.min((cw - 2 * pad) / Math.max(1, b.maxx - b.minx), (ch - 2 * pad - 50) / Math.max(1, b.maxy - b.miny));
    view.scale = Math.max(0.05, s);
    view.ox = cw / 2 - (b.minx + b.maxx) / 2 * view.scale;
    view.oy = (ch - 40) / 2 - (b.miny + b.maxy) / 2 * view.scale;
    requestDraw();
  }

  function polyPath(pts) {
    ctx.beginPath();
    pts.forEach((p, i) => { const [x, y] = w2s(p.x, p.y); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.closePath();
  }

  function draw() {
    drawQueued = false;
    const dpr = window.devicePixelRatio || 1, cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#d8d1c6';
    ctx.fillRect(0, 0, cw, ch);
    drawHatch(cw, ch);

    const poly = state.polygon;
    polyPath(poly);
    ctx.fillStyle = '#fbfaf6';
    ctx.fill();
    ctx.save(); polyPath(poly); ctx.clip(); drawGrid(cw, ch); ctx.restore();

    // obstacles
    for (const o of state.obstacles) {
      const [x, y] = w2s(o.x, o.y);
      const high = o.under > 0;
      ctx.fillStyle = high ? 'rgba(47,111,219,.14)' : 'rgba(120,108,95,.35)'; ctx.strokeStyle = high ? '#2f6fdb' : '#6d6257'; ctx.lineWidth = 1.5;
      if (high) ctx.setLineDash([5, 3]);
      ctx.fillRect(x, y, o.w * view.scale, o.h * view.scale);
      ctx.strokeRect(x, y, o.w * view.scale, o.h * view.scale);
      ctx.setLineDash([]);
      if (o.w * view.scale > 40) {
        ctx.fillStyle = '#4a4239'; ctx.font = '11px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText((o.name || '') + (high ? ` (≥ ${fmt(o.under)} cm)` : ''), x + o.w * view.scale / 2, y + o.h * view.scale / 2);
      }
    }

    // murs
    polyPath(poly);
    ctx.lineWidth = 3; ctx.strokeStyle = '#2f2a25'; ctx.lineJoin = 'round'; ctx.stroke();
    drawEdgeLabels(poly);

    // arrivée
    const [gx, gy] = w2s(state.goal.x, state.goal.y);
    ctx.beginPath(); ctx.arc(gx, gy, Math.max(4, state.goal.r * view.scale), 0, 2 * Math.PI);
    ctx.fillStyle = 'rgba(31,138,76,.10)'; ctx.fill();
    ctx.setLineDash([6, 4]); ctx.strokeStyle = '#1f8a4c'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#1f8a4c'; ctx.font = '600 12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('Arrivée', gx, gy);

    const shape = displayShape();
    const r = selected >= 0 ? results[selected] : null;
    const frames = r && r.man ? r.man.frames : null;

    if (frames && frames.length) {
      // trace du centre
      ctx.beginPath();
      frames.forEach((f, i) => { const [x, y] = w2s(f.x, f.y); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      ctx.strokeStyle = r.status === 'ok' ? 'rgba(201,102,31,.7)' : 'rgba(200,55,45,.6)'; ctx.lineWidth = 2;
      ctx.setLineDash([2, 4]); ctx.stroke(); ctx.setLineDash([]);
      // poses clés
      for (const p of r.man.poses) drawFurniture(shape, p, { fill: 'rgba(232,131,58,.05)', stroke: 'rgba(201,102,31,.28)', lw: 1, marks: false });
      if (r.status !== 'ok' && r.blockPose) drawFurniture(shape, r.blockPose, { fill: 'rgba(200,55,45,.18)', stroke: '#c8372d', lw: 2, dash: [5, 3], marks: false });
      drawFurniture(shape, state.start, { fill: 'rgba(47,111,219,.06)', stroke: 'rgba(47,111,219,.5)', lw: 1.2, dash: [4, 4], marks: false });
      const f = frames[Math.min(frames.length - 1, Math.round(anim.frame))];
      drawFurniture(shape, f, { fill: r.status === 'ok' ? 'rgba(232,131,58,.45)' : 'rgba(200,55,45,.4)', stroke: r.status === 'ok' ? '#c9661f' : '#c8372d', lw: 2, marks: true });
    } else {
      if (r && r.blockPose) drawFurniture(shape, r.blockPose, { fill: 'rgba(200,55,45,.18)', stroke: '#c8372d', lw: 2, dash: [5, 3], marks: false });
      drawFurniture(shape, state.start, { fill: 'rgba(47,111,219,.28)', stroke: '#2f6fdb', lw: 2, marks: true, handle: true });
    }

    // poignées des sommets
    poly.forEach((p, i) => {
      const [x, y] = w2s(p.x, p.y);
      ctx.beginPath(); ctx.arc(x, y, i === hoverVertex ? 6 : 4, 0, 2 * Math.PI);
      ctx.fillStyle = i === hoverVertex ? '#2f6fdb' : '#fff'; ctx.fill();
      ctx.strokeStyle = '#2f2a25'; ctx.lineWidth = 1.5; ctx.stroke();
    });

    drawMeasures();
    drawScaleBar(ch);
  }

  function drawHatch(cw, ch) {
    ctx.save();
    ctx.strokeStyle = 'rgba(120,108,95,.18)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = -ch; x < cw; x += 12) { ctx.moveTo(x, ch); ctx.lineTo(x + ch, 0); }
    ctx.stroke();
    ctx.restore();
  }

  function drawGrid(cw, ch) {
    const [x0, y0] = s2w(0, 0), [x1, y1] = s2w(cw, ch);
    const minor = view.scale * 10 >= 7 ? 10 : 50;
    ctx.lineWidth = 1;
    for (const [step, color] of [[minor, '#efebe4'], [100, '#ddd6cb']]) {
      ctx.beginPath(); ctx.strokeStyle = color;
      for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) { const sx = Math.round(x * view.scale + view.ox) + 0.5; ctx.moveTo(sx, 0); ctx.lineTo(sx, ch); }
      for (let y = Math.floor(y0 / step) * step; y <= y1; y += step) { const sy = Math.round(y * view.scale + view.oy) + 0.5; ctx.moveTo(0, sy); ctx.lineTo(cw, sy); }
      ctx.stroke();
    }
  }

  function drawEdgeLabels(poly) {
    const ccw = G.signedArea(poly) < 0; // repère y vers le bas
    ctx.font = '11px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len * view.scale < 34) continue;
      let nx = (b.y - a.y) / len, ny = -(b.x - a.x) / len; // normale
      if (ccw) { nx = -nx; ny = -ny; }
      const [mx, my] = w2s((a.x + b.x) / 2, (a.y + b.y) / 2);
      const tx = mx - nx * 13, ty = my - ny * 13;
      const txt = fmt(len, 1);
      const w = ctx.measureText(txt).width + 8;
      ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(tx - w / 2, ty - 8, w, 16);
      ctx.fillStyle = '#5b5148'; ctx.fillText(txt, tx, ty);
    }
  }

  function drawFurniture(shape, pose, st) {
    const pts = G.shapeOutlineWorld(shape, pose.x, pose.y, pose.th * DEG);
    polyPath(pts);
    ctx.fillStyle = st.fill; ctx.fill();
    ctx.strokeStyle = st.stroke; ctx.lineWidth = st.lw;
    if (st.dash) ctx.setLineDash(st.dash);
    ctx.stroke(); ctx.setLineDash([]);
    if (st.marks) {
      const c = Math.cos(pose.th * DEG), s = Math.sin(pose.th * DEG);
      const mark = (m, label, color) => {
        const [x, y] = w2s(pose.x + m.x * c - m.y * s, pose.y + m.x * s + m.y * c);
        const rr = Math.max(6, Math.min(10, 6 * view.scale));
        ctx.beginPath(); ctx.arc(x, y, rr, 0, 2 * Math.PI); ctx.fillStyle = color; ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = `700 ${Math.round(rr * 1.2)}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(label, x, y + 0.5);
      };
      mark(shape.markA, 'A', '#2f6fdb');
      mark(shape.markB, 'B', '#8a7f73');
      const [cx, cy] = w2s(pose.x, pose.y);
      ctx.beginPath(); ctx.arc(cx, cy, 2.5, 0, 2 * Math.PI); ctx.fillStyle = st.stroke; ctx.fill();
    }
    if (st.handle) {
      const h = handlePos(shape, pose);
      const [x0, y0] = w2s(pose.x + shape.maxX * Math.cos(pose.th * DEG), pose.y + shape.maxX * Math.sin(pose.th * DEG));
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(h[0], h[1]); ctx.strokeStyle = '#2f6fdb'; ctx.lineWidth = 1.5; ctx.stroke();
      ctx.beginPath(); ctx.arc(h[0], h[1], 7, 0, 2 * Math.PI); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#2f6fdb'; ctx.font = '11px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('↻', h[0], h[1] + 0.5);
    }
  }

  function handlePos(shape, pose) {
    const c = Math.cos(pose.th * DEG), s = Math.sin(pose.th * DEG);
    const d = shape.maxX + 28 / view.scale;
    return w2s(pose.x + d * c, pose.y + d * s);
  }

  function drawScaleBar(ch) {
    const steps = [10, 20, 50, 100, 200, 500];
    let len = steps.find(v => v * view.scale >= 80) || 500;
    const px = len * view.scale, x = 16, y = ch - 22;
    ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillRect(x - 8, y - 18, px + 16, 30);
    ctx.strokeStyle = '#2f2a25'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4); ctx.moveTo(x, y); ctx.lineTo(x + px, y); ctx.moveTo(x + px, y - 4); ctx.lineTo(x + px, y + 4); ctx.stroke();
    ctx.fillStyle = '#2f2a25'; ctx.font = '11px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText(len >= 100 ? `${len / 100} m` : `${len} cm`, x + px / 2, y - 5);
  }

  /* ============================ Interactions sur le plan ============================ */

  let drag = null;

  /* ---------- Outil de mesure : distance entre deux points ---------- */

  const measure = { active: false, list: [], a: null, hover: null };

  /** Point du plan sous le curseur, aimanté aux coins puis aux murs (Alt : sans aimant). */
  function measurePoint(sx, sy, free) {
    const [wx, wy] = s2w(sx, sy);
    if (free) return { x: wx, y: wy, kind: 'free' };
    const corners = state.polygon.slice();
    const segs = [];
    state.polygon.forEach((p, i) => segs.push([p, state.polygon[(i + 1) % state.polygon.length]]));
    for (const o of state.obstacles) {
      const c = [{ x: o.x, y: o.y }, { x: o.x + o.w, y: o.y }, { x: o.x + o.w, y: o.y + o.h }, { x: o.x, y: o.y + o.h }];
      corners.push(...c);
      c.forEach((p, i) => segs.push([p, c[(i + 1) % 4]]));
    }
    let best = null, bd = 10;
    for (const p of corners) {
      const [x, y] = w2s(p.x, p.y), d = Math.hypot(x - sx, y - sy);
      if (d < bd) { bd = d; best = { x: p.x, y: p.y, kind: 'corner' }; }
    }
    if (best) return best;
    bd = 8;
    for (const [a, b] of segs) {
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      if (!l2) continue;
      const t = Math.max(0, Math.min(1, ((wx - a.x) * dx + (wy - a.y) * dy) / l2));
      const px = a.x + t * dx, py = a.y + t * dy;
      const [x, y] = w2s(px, py), d = Math.hypot(x - sx, y - sy);
      if (d < bd) { bd = d; best = { x: px, y: py, kind: 'wall' }; }
    }
    return best || { x: wx, y: wy, kind: 'free' };
  }

  const measureText = (a, b) => `${fmt(Math.hypot(b.x - a.x, b.y - a.y), 1)} cm`;

  function setMeasureMode(on) {
    measure.active = on;
    measure.a = null; measure.hover = null;
    $('#btnMeasure').classList.toggle('on', on);
    canvas.classList.toggle('measuring', on);
    $('#measureHint').hidden = !on;
    requestDraw();
  }

  function updateMeasureUi() {
    $('#btnMeasureClear').hidden = !measure.list.length;
  }

  function drawMeasures() {
    const line = (a, b, dashed) => {
      const [x1, y1] = w2s(a.x, a.y), [x2, y2] = w2s(b.x, b.y);
      ctx.save();
      ctx.strokeStyle = '#7b3fe4'; ctx.lineWidth = 2;
      if (dashed) ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.setLineDash([]);
      for (const [x, y] of [[x1, y1], [x2, y2]]) { ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fillStyle = '#7b3fe4'; ctx.fill(); }
      if (Math.hypot(x2 - x1, y2 - y1) > 2) {
        const txt = measureText(a, b);
        ctx.font = '700 12.5px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const w = ctx.measureText(txt).width + 12, mx = (x1 + x2) / 2, my = (y1 + y2) / 2 - 14;
        ctx.fillStyle = '#7b3fe4'; ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(mx - w / 2, my - 10, w, 20, 10); else ctx.rect(mx - w / 2, my - 10, w, 20);
        ctx.fill();
        ctx.fillStyle = '#fff'; ctx.fillText(txt, mx, my + 0.5);
      }
      ctx.restore();
    };
    for (const m of measure.list) line(m.a, m.b, false);
    if (measure.active && measure.a && measure.hover) line(measure.a, measure.hover, true);
    if (measure.active && measure.hover) {
      const [x, y] = w2s(measure.hover.x, measure.hover.y);
      ctx.save(); ctx.strokeStyle = '#7b3fe4'; ctx.lineWidth = 2;
      if (measure.hover.kind === 'corner') ctx.strokeRect(x - 6, y - 6, 12, 12);
      else if (measure.hover.kind === 'wall') { ctx.beginPath(); ctx.arc(x, y, 6, 0, 2 * Math.PI); ctx.stroke(); }
      else { ctx.beginPath(); ctx.moveTo(x - 7, y); ctx.lineTo(x + 7, y); ctx.moveTo(x, y - 7); ctx.lineTo(x, y + 7); ctx.stroke(); }
      ctx.restore();
    }
  }

  $('#btnMeasure').addEventListener('click', () => setMeasureMode(!measure.active));
  $('#btnMeasureClear').addEventListener('click', () => { measure.list = []; measure.a = null; updateMeasureUi(); requestDraw(); });

  function eventPos(e) {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  function snap(v, e) {
    if (!$('#snapToggle').checked) return Math.round(v * 10) / 10;
    const s = e && e.shiftKey ? 5 : 1;
    return Math.round(v / s) * s;
  }

  function findVertex(sx, sy) {
    let best = -1, bd = 9;
    state.polygon.forEach((p, i) => { const [x, y] = w2s(p.x, p.y); const d = Math.hypot(x - sx, y - sy); if (d < bd) { bd = d; best = i; } });
    return best;
  }

  function findEdge(sx, sy) {
    let best = -1, bd = 8;
    const poly = state.polygon;
    for (let i = 0; i < poly.length; i++) {
      const a = w2s(poly[i].x, poly[i].y), b = w2s(poly[(i + 1) % poly.length].x, poly[(i + 1) % poly.length].y);
      const d = G.pointSegDist(sx, sy, a[0], a[1], b[0], b[1]);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  canvas.addEventListener('pointerdown', e => {
    if (e.button === 2) return;
    const [sx, sy] = eventPos(e), [wx, wy] = s2w(sx, sy);
    if (measure.active) {
      drag = { type: 'pan', sx, sy, ox: view.ox, oy: view.oy, moved: false, measureClick: true, alt: e.altKey };
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    const shape = displayShape();
    const editingStart = !(selected >= 0 && results[selected] && results[selected].man);
    const h = handlePos(shape, state.start);
    let d = null;
    if (editingStart && Math.hypot(h[0] - sx, h[1] - sy) < 10) d = { type: 'rotate' };
    if (!d) { const v = findVertex(sx, sy); if (v >= 0) d = { type: 'vertex', i: v }; }
    if (!d) { const [gx, gy] = w2s(state.goal.x, state.goal.y); if (Math.hypot(gx - sx, gy - sy) < Math.max(14, state.goal.r * view.scale * 0.6)) d = { type: 'goal', dx: state.goal.x - wx, dy: state.goal.y - wy }; }
    if (!d && G.shapeContains(shape, state.start, wx, wy)) d = { type: 'start', dx: state.start.x - wx, dy: state.start.y - wy };
    if (!d) {
      const oi = state.obstacles.findIndex(o => wx >= o.x && wx <= o.x + o.w && wy >= o.y && wy <= o.y + o.h);
      if (oi >= 0) d = { type: 'obstacle', i: oi, dx: state.obstacles[oi].x - wx, dy: state.obstacles[oi].y - wy };
    }
    if (!d) d = { type: 'pan', sx, sy, ox: view.ox, oy: view.oy };
    d.moved = false;
    drag = d;
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('dragging');
  });

  canvas.addEventListener('pointermove', e => {
    const [sx, sy] = eventPos(e), [wx, wy] = s2w(sx, sy);
    $('#coords').textContent = `x ${fmt(wx)} cm · y ${fmt(wy)} cm`;
    if (measure.active) {
      measure.hover = measurePoint(sx, sy, e.altKey);
      if (measure.a) {
        const a = measure.a, b = measure.hover;
        $('#coords').textContent = `A → curseur : ${measureText(a, b)} (Δx ${fmt(Math.abs(b.x - a.x), 1)} · Δy ${fmt(Math.abs(b.y - a.y), 1)})`;
      }
      requestDraw();
    }
    if (drag && drag.measureClick && !drag.moved && Math.hypot(sx - drag.sx, sy - drag.sy) < 4) return;
    if (!drag) {
      const v = findVertex(sx, sy);
      if (v !== hoverVertex) { hoverVertex = v; requestDraw(); }
      return;
    }
    if (drag.type !== 'pan' && !drag.moved && running) return; // pas d'édition pendant un calcul
    drag.moved = true;
    switch (drag.type) {
      case 'pan': view.ox = drag.ox + sx - drag.sx; view.oy = drag.oy + sy - drag.sy; break;
      case 'vertex': state.polygon[drag.i] = { x: snap(wx, e), y: snap(wy, e) }; break;
      case 'goal': state.goal.x = snap(wx + drag.dx, e); state.goal.y = snap(wy + drag.dy, e); break;
      case 'start': state.start.x = snap(wx + drag.dx, e); state.start.y = snap(wy + drag.dy, e); break;
      case 'obstacle': state.obstacles[drag.i].x = snap(wx + drag.dx, e); state.obstacles[drag.i].y = snap(wy + drag.dy, e); break;
      case 'rotate': {
        let a = Math.atan2(wy - state.start.y, wx - state.start.x) / DEG;
        a = e.shiftKey ? Math.round(a / 15) * 15 : Math.round(a);
        state.start.th = ((a % 360) + 360) % 360;
        break;
      }
    }
    if (drag.type !== 'pan') { invalidate(); syncInputs(); }
    requestDraw();
  });

  const endDrag = e => {
    if (!drag) return;
    if (drag.measureClick && !drag.moved && e && e.type === 'pointerup') {
      const [sx, sy] = eventPos(e);
      const p = measurePoint(sx, sy, e.altKey);
      if (!measure.a) measure.a = p;
      else { measure.list.push({ a: measure.a, b: p }); measure.a = null; updateMeasureUi(); }
      requestDraw();
    }
    if (drag.moved && drag.type !== 'pan') { save(); renderTables(); }
    drag = null;
    canvas.classList.remove('dragging');
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', () => { if (hoverVertex !== -1 && !drag) { hoverVertex = -1; requestDraw(); } });

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const [sx, sy] = eventPos(e);
    const k = Math.exp(-e.deltaY * 0.0015);
    const ns = Math.min(40, Math.max(0.05, view.scale * k));
    view.ox = sx - (sx - view.ox) * ns / view.scale;
    view.oy = sy - (sy - view.oy) * ns / view.scale;
    view.scale = ns;
    requestDraw();
  }, { passive: false });

  canvas.addEventListener('dblclick', e => {
    if (running || measure.active) return;
    const [sx, sy] = eventPos(e);
    const i = findEdge(sx, sy);
    if (i < 0) return;
    const [wx, wy] = s2w(sx, sy);
    state.polygon.splice(i + 1, 0, { x: snap(wx, e), y: snap(wy, e) });
    changed();
  });

  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (measure.active) { measure.a = null; requestDraw(); return; }
    if (running) return;
    const [sx, sy] = eventPos(e);
    const v = findVertex(sx, sy);
    if (v >= 0 && state.polygon.length > 3) { state.polygon.splice(v, 1); hoverVertex = -1; changed(); }
  });

  window.addEventListener('resize', requestDraw);

  /* ============================ Formulaires ============================ */

  const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
  const setPath = (o, p, v) => { const ks = p.split('.'), last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; };

  function syncInputs() {
    document.querySelectorAll('[data-bind]').forEach(el => {
      if (el === document.activeElement) return;
      const v = getPath(state, el.dataset.bind);
      if (el.type === 'checkbox') el.checked = !!v;
      else if (el.type === 'number') el.value = typeof v === 'number' ? Math.round(v * 10) / 10 : '';
      else el.value = v;
    });
    const isL = state.furniture.shape === 'L';
    $('#lFields').hidden = !isL;
    document.querySelectorAll('.rectOnly').forEach(el => { el.style.display = isL ? 'none' : ''; });
  }

  document.querySelectorAll('[data-bind]').forEach(el => {
    el.addEventListener('change', () => {
      const path = el.dataset.bind;
      let v;
      if (el.type === 'checkbox') v = el.checked;
      else if (el.tagName === 'SELECT') v = el.value;
      else { v = parseFloat(el.value); if (!isFinite(v)) { syncInputs(); return; } }
      setPath(state, path, v);
      changed(false);
    });
  });

  function renderTables() {
    const vb = $('#vertexBody');
    vb.innerHTML = state.polygon.map((p, i) =>
      `<tr data-i="${i}"><td>${i + 1}</td>
        <td><input type="number" step="0.5" data-vi="${i}" data-k="x" value="${Math.round(p.x * 10) / 10}"></td>
        <td><input type="number" step="0.5" data-vi="${i}" data-k="y" value="${Math.round(p.y * 10) / 10}"></td>
        <td><button data-del-v="${i}" title="Supprimer ce sommet">✕</button></td></tr>`).join('');
    $('#vertexCount').textContent = state.polygon.length;

    const ob = $('#obsBody');
    ob.innerHTML = state.obstacles.map((o, i) =>
      `<tr><td><input type="text" data-oi="${i}" data-k="name" value="${escapeHtml(o.name || '')}"></td>` +
      ['x', 'y', 'w', 'h', 'under'].map(k => `<td><input type="number" step="0.5" data-oi="${i}" data-k="${k}" value="${Math.round((o[k] || 0) * 10) / 10}"${k === 'under' ? ' title="Hauteur du dessous (0 = du sol au plafond)"' : ''}></td>`).join('') +
      `<td><button data-del-o="${i}" title="Supprimer">✕</button></td></tr>`).join('');
    $('#obsCount').textContent = state.obstacles.length;

    const inter = G.selfIntersections(state.polygon);
    const w = $('#polyWarning');
    if (inter.length) {
      w.hidden = false;
      w.textContent = `⚠ Le contour se croise lui-même (murs ${inter.slice(0, 3).map(([a, b]) => `${a + 1}-${a + 2 > state.polygon.length ? 1 : a + 2} et ${b + 1}-${b + 2 > state.polygon.length ? 1 : b + 2}`).join(', ')}). Le calcul serait faux : corrigez les sommets.`;
    } else w.hidden = true;
  }

  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  $('#vertexBody').addEventListener('change', e => {
    const el = e.target; if (!el.dataset.vi) return;
    const v = parseFloat(el.value); if (!isFinite(v)) return;
    state.polygon[+el.dataset.vi][el.dataset.k] = v;
    changed(false);
  });
  $('#vertexBody').addEventListener('click', e => {
    const b = e.target.closest('[data-del-v]'); if (!b) return;
    if (state.polygon.length <= 3) return;
    state.polygon.splice(+b.dataset.delV, 1);
    changed();
  });
  $('#vertexBody').addEventListener('mouseover', e => {
    const tr = e.target.closest('tr'); const i = tr ? +tr.dataset.i : -1;
    if (i !== hoverVertex) { hoverVertex = i; requestDraw(); }
  });
  $('#obsBody').addEventListener('change', e => {
    const el = e.target; if (!el.dataset.oi) return;
    const o = state.obstacles[+el.dataset.oi];
    if (el.dataset.k === 'name') o.name = el.value;
    else { const v = parseFloat(el.value); if (!isFinite(v)) return; o[el.dataset.k] = v; }
    changed(false);
  });
  $('#obsBody').addEventListener('click', e => {
    const b = e.target.closest('[data-del-o]'); if (!b) return;
    state.obstacles.splice(+b.dataset.delO, 1);
    changed();
  });
  $('#btnAddObs').addEventListener('click', () => {
    const [cx, cy] = s2w(canvas.clientWidth / 2, canvas.clientHeight / 2);
    state.obstacles.push({ name: 'Radiateur', x: Math.round(cx - 40), y: Math.round(cy - 6), w: 80, h: 12, under: 0 });
    changed();
  });

  /* ---------- Variantes du plan (ex. « Voisins gentils ») ---------- */

  function ensureVariants() {
    if (!state.variants || !state.variants.length) { state.variants = [{ name: 'Plan de base', polygon: state.polygon }]; state.variant = 0; }
    state.variants[state.variant].polygon = state.polygon;
  }

  function renderVariants() {
    const vs = state.variants && state.variants.length ? state.variants : [{ name: 'Plan de base' }];
    const sel = $('#variantSelect');
    sel.innerHTML = vs.map((v, i) => `<option value="${i}">${escapeHtml(v.name)}</option>`).join('');
    sel.value = String(state.variants ? state.variant : 0);
    $('#btnVarDel').disabled = !(state.variants && state.variants.length > 1);
  }

  function selectVariant(i) {
    ensureVariants();
    state.variant = Math.min(Math.max(0, i), state.variants.length - 1);
    state.polygon = state.variants[state.variant].polygon;
    hoverVertex = -1;
    changed();
  }

  $('#variantSelect').addEventListener('change', e => { if (!running) selectVariant(+e.target.value); });
  $('#btnVarAdd').addEventListener('click', () => {
    if (running) return;
    const name = prompt('Nom de la nouvelle variante (copie du plan actuel) :', `Variante ${(state.variants ? state.variants.length : 1) + 1}`);
    if (!name) return;
    ensureVariants();
    state.variants.push({ name: name.trim() || 'Variante', polygon: state.polygon.map(p => ({ x: p.x, y: p.y })) });
    selectVariant(state.variants.length - 1);
  });
  $('#btnVarRename').addEventListener('click', () => {
    if (running) return;
    const name = prompt('Nouveau nom de la variante :', variantName());
    if (!name) return;
    ensureVariants();
    state.variants[state.variant].name = name.trim() || state.variants[state.variant].name;
    changed(false);
  });
  $('#btnVarDel').addEventListener('click', () => {
    if (running || !state.variants || state.variants.length < 2) return;
    if (!confirm(`Supprimer la variante « ${variantName()} » ?`)) return;
    state.variants.splice(state.variant, 1);
    selectVariant(Math.max(0, state.variant - 1));
  });

  /** À appeler après toute modification de l'état. */
  function changed(rerenderTables = true) {
    invalidate();
    save();
    syncInputs();
    renderVariants();
    if (rerenderTables) renderTables(); else { const w = G.selfIntersections(state.polygon); $('#polyWarning').hidden = !w.length; if (w.length) renderTables(); }
    requestDraw();
  }

  function invalidate() {
    if (!results.length) return;
    results = []; selected = -1; anim.playing = false;
    renderResults();
  }

  /* ============================ Simulation ============================ */

  const nextFrame = () => new Promise(r => setTimeout(r, 0));

  async function simulate() {
    if (running) return;
    const errors = [];
    if (state.polygon.length < 3) errors.push('Le plan doit avoir au moins 3 sommets.');
    if (G.selfIntersections(state.polygon).length) errors.push('Le contour du plan se croise lui-même.');
    if (!G.pointInPolygon(state.start.x, state.start.y, state.polygon)) errors.push('Le départ est en dehors du plan.');
    if (!G.pointInPolygon(state.goal.x, state.goal.y, state.polygon)) errors.push("L'arrivée est en dehors du plan.");
    const os = orientations();
    if (!os.length) errors.push('Cochez au moins une position de transport.');
    if (errors.length) { showVerdict('ko', '<b>Impossible de lancer la simulation</b><br>' + errors.join('<br>')); return; }

    running = true; cancelRequested = false;
    setBusy(true);
    $('#btnRun').disabled = true; $('#btnStop').hidden = false; $('#progress').hidden = false;
    anim.playing = false;
    const worldFor = vert => G.buildWorld(state.polygon,
      state.obstacles.filter(o => !(o.under > 0 && vert + Math.max(0, state.params.margin || 0) <= o.under)));
    const prec = PRECISION[state.params.precision] || PRECISION.normal;
    const margin = Math.max(0, state.params.margin || 0);
    results = os.map(o => Object.assign({}, o, { status: 'wait', msg: 'En attente…' }));
    selected = -1;
    renderResults();

    for (let k = 0; k < results.length; k++) {
      const r = results[k];
      if (cancelRequested) { r.status = 'na'; r.msg = 'Non calculé (arrêt demandé).'; continue; }
      if (r.vert + margin > state.params.clearH) {
        r.status = 'na';
        r.msg = `Trop haut : ${fmt(r.vert)} cm de haut (+ jeu) pour ${fmt(state.params.clearH)} cm de hauteur libre.`;
        renderResults(); continue;
      }
      r.status = 'run'; r.msg = 'Recherche en cours…'; renderResults();
      const t0 = performance.now();
      const W = worldFor(r.vert);
      const search = new P.Search(W, r.shape, { res: prec.res, angStep: prec.ang, start: state.start, goal: state.goal, weight: 2, maxExp: 3e7 });
      if (search.status === 'startBlocked') {
        r.status = 'ko'; r.blockPose = Object.assign({}, state.start);
        r.msg = 'Dans cette position, le meuble touche déjà un mur au départ : déplacez ou tournez le meuble de départ.';
        renderResults(); requestDraw(); continue;
      }
      if (search.status === 'tooBig') {
        r.status = 'na'; r.msg = 'Plan trop grand pour cette précision : choisissez « Rapide » ou réduisez le plan.';
        renderResults(); continue;
      }
      while (search.run(40000) === 'running') {
        const pct = Math.min(99, 100 * search.expanded / Math.max(1, search.N * 0.12));
        $('#progressBar').style.width = `${pct.toFixed(0)}%`;
        $('#progressText').textContent = `${r.label} : ${fmt(search.expanded)} positions explorées — au plus près de l'arrivée : ${fmt(Math.max(0, search.bestD - state.goal.r))} cm`;
        await nextFrame();
        if (cancelRequested) break;
      }
      const dt = (performance.now() - t0) / 1000;
      r.explored = search.expanded;
      if (search.status === 'found') {
        r.status = 'ok';
        r.man = P.buildManeuvers(W, r.shape, search.pathTo(search.goalState), prec.res);
        r.msg = `${r.man.steps.length} manœuvre${r.man.steps.length > 1 ? 's' : ''} · jeu minimal ${fmt(r.man.minClear, 1)} cm · ${fmt(search.expanded)} positions explorées en ${fmt(dt, 1)} s`;
      } else {
        r.status = cancelRequested && search.status === 'running' ? 'stopped' : 'ko';
        const best = search.best >= 0 ? search.best : search.start;
        r.man = P.buildManeuvers(W, r.shape, search.pathTo(best), prec.res);
        r.blockPose = r.man.poses[r.man.poses.length - 1];
        r.msg = (r.status === 'stopped' ? 'Recherche interrompue. ' : search.status === 'limit' ? 'Recherche abandonnée (trop de positions). ' :
          `Aucun chemin : les ${fmt(search.expanded)} positions accessibles ont toutes été essayées. `) +
          'Le contour rouge sur le plan montre la position la plus avancée atteinte.';
      }
      renderResults();
      if (selected < 0 && r.status === 'ok') selectResult(k);
      await nextFrame();
    }

    running = false;
    setBusy(false);
    $('#btnRun').disabled = false; $('#btnStop').hidden = true; $('#progress').hidden = true;
    if (selected < 0) {
      const i = results.findIndex(x => x.man);
      if (i >= 0) selectResult(i);
    }
    renderResults();
    requestDraw();
  }

  /** Pendant un calcul, le plan et les paramètres sont figés. */
  function setBusy(b) {
    document.querySelectorAll('.sidebar input, .sidebar select, .sidebar button, #btnReset, #fileImport').forEach(el => {
      if (el.id !== 'btnStop' && el.id !== 'btnRun') el.disabled = b;
    });
  }

  $('#btnRun').addEventListener('click', simulate);
  $('#btnStop').addEventListener('click', () => { cancelRequested = true; });

  /* ============================ Résultats ============================ */

  function showVerdict(kind, html) {
    const v = $('#verdict');
    v.className = 'verdict ' + kind;
    v.innerHTML = html;
  }

  function renderResults() {
    if (!results.length) {
      showVerdict('empty', 'Lancez la simulation pour savoir si le meuble passe.');
      $('#resultCards').innerHTML = '';
      $('#stepsWrap').hidden = true; $('#animBar').hidden = true;
      requestDraw();
      return;
    }
    const oks = results.filter(r => r.status === 'ok');
    if (running) showVerdict('empty', 'Calcul en cours…');
    else if (oks.length) showVerdict('ok', `<b>✔ Le meuble peut passer</b> <span class="muted">(${escapeHtml(variantName())})</span><br>Position${oks.length > 1 ? 's' : ''} possible${oks.length > 1 ? 's' : ''} : ${oks.map(r => r.label.toLowerCase()).join(', ')}.`);
    else if (results.some(r => r.status === 'stopped')) showVerdict('empty', 'Simulation interrompue.');
    else showVerdict('ko', `<b>✘ Le meuble ne passe pas</b> <span class="muted">(${escapeHtml(variantName())})</span><br>Aucune des positions essayées ne permet d'atteindre l'arrivée avec ${fmt(state.params.margin, 1)} cm de jeu.`);

    const badge = { ok: ['ok', '✔ Passe'], ko: ['ko', '✘ Bloqué'], na: ['na', '— Exclu'], run: ['run', '… Calcul'], wait: ['na', 'En attente'], stopped: ['na', 'Interrompu'] };
    $('#resultCards').innerHTML = results.map((r, i) => {
      const [cls, txt] = badge[r.status] || badge.na;
      const clickable = !!r.man;
      return `<div class="res-card ${clickable ? '' : 'na'} ${i === selected ? 'sel' : ''}" data-ri="${i}">
        <div class="res-head"><span class="badge ${cls}">${txt}</span><b>${r.label}</b><small>${r.foot}</small></div>
        <div class="res-msg">${r.msg || ''}</div></div>`;
    }).join('');
    renderSteps();
    requestDraw();
  }

  $('#resultCards').addEventListener('click', e => {
    const c = e.target.closest('[data-ri]'); if (!c) return;
    const i = +c.dataset.ri;
    if (results[i] && results[i].man) selectResult(i);
  });

  function selectResult(i) {
    selected = i;
    anim.frame = 0; anim.playing = false;
    const r = results[i];
    const range = $('#animRange');
    range.max = r.man.frames.length - 1; range.value = 0;
    renderResults();
    updateAnimUi();
  }

  function isSmall(st) {
    const d = Math.hypot(st.b.x - st.a.x, st.b.y - st.a.y), rot = Math.abs(st.b.th - st.a.th);
    return d < 25 && rot < 20;
  }

  function stepHtml(st, idx) {
    const tight = st.minClear < 2 ? ' class="tight"' : '';
    return `<span class="ico">${st.icon}</span>${st.text}
      <span class="meta">Jeu minimal pendant ce mouvement : <span${tight}>${fmt(st.minClear, 1)} cm</span> · ensuite : centre (${fmt(st.b.x)}, ${fmt(st.b.y)}), angle ${fmt(P.normAngle(st.b.th))}°</span>`;
  }

  function renderSteps() {
    const r = selected >= 0 ? results[selected] : null;
    if (!r || !r.man) { $('#stepsWrap').hidden = true; $('#animBar').hidden = true; return; }
    $('#stepsWrap').hidden = false; $('#animBar').hidden = false;
    $('#stepsTitle').textContent = r.status === 'ok' ? `Manœuvres — ${r.label.toLowerCase()}` : `Jusqu'au blocage — ${r.label.toLowerCase()}`;
    const steps = r.man.steps;
    const items = [];
    items.push(`<li class="prep" data-frame="0" data-s0="-1" data-s1="-1"><span class="n">★</span><div>Position de départ : centre (${fmt(state.start.x)}, ${fmt(state.start.y)}), angle ${fmt(P.normAngle(state.start.th))}°. ${r.prep ? r.prep : 'Meuble porté à plat.'}
      <span class="meta">Repérez les extrémités A et B du meuble comme sur le plan. Les directions (haut, bas, gauche, droite) sont celles du plan. Les rotations se font autour du centre du meuble.</span></div></li>`);
    let i = 0, n = 0;
    while (i < steps.length) {
      let j = i;
      while (j < steps.length && isSmall(steps[j])) j++;
      if (j - i >= 3) {
        const a = steps[i].a, b = steps[j - 1].b, rot = b.th - a.th, d = Math.hypot(b.x - a.x, b.y - a.y);
        const minC = Math.min(...steps.slice(i, j).map(s => s.minClear));
        n++;
        items.push(`<li class="group" data-frame="${steps[i].frameStart}" data-s0="${i}" data-s1="${j - 1}"><span class="n">${n}</span><div>
          <span class="ico">↯</span>Manœuvre fine en ${j - i} petits mouvements : le meuble avance de <b>${fmt(d)} cm</b> au total en tournant de <b>${fmt(Math.abs(rot))}°</b> ${rot >= 0 ? 'dans le sens horaire ↻' : 'dans le sens antihoraire ↺'} (petites rotations et petits glissements alternés).
          <span class="meta">Jeu minimal : <span${minC < 2 ? ' class="tight"' : ''}>${fmt(minC, 1)} cm</span> — suivez l'animation.</span>
          <details><summary class="meta">Détail des ${j - i} mouvements</summary><ul>${steps.slice(i, j).map(s => `<li>${s.icon} ${s.text}</li>`).join('')}</ul></details></div></li>`);
        i = j;
      } else {
        const end = Math.max(j, i + 1);
        for (let k = i; k < end; k++) {
          n++;
          items.push(`<li data-frame="${steps[k].frameStart}" data-s0="${k}" data-s1="${k}"><span class="n">${n}</span><div>${stepHtml(steps[k], k)}</div></li>`);
        }
        i = end;
      }
    }
    if (r.status === 'ok') items.push(`<li class="prep" data-frame="${r.man.frames.length - 1}" data-s0="${steps.length}" data-s1="${steps.length}"><span class="n">✔</span><div>Le meuble est arrivé.</div></li>`);
    else items.push(`<li class="prep" data-frame="${r.man.frames.length - 1}" data-s0="${steps.length}" data-s1="${steps.length}"><span class="n">✘</span><div><b>Blocage :</b> le meuble ne peut pas aller plus loin dans cette position (contour rouge sur le plan).</div></li>`);
    $('#steps').innerHTML = items.join('');
    updateAnimUi();
  }

  $('#steps').addEventListener('click', e => {
    if (e.target.closest('details')) return;
    const li = e.target.closest('li[data-frame]'); if (!li) return;
    anim.frame = +li.dataset.frame; anim.playing = false;
    updateAnimUi(); requestDraw();
  });

  /* ============================ Animation ============================ */

  function currentFrames() { const r = results[selected]; return r && r.man ? r.man.frames : null; }

  function updateAnimUi() {
    const frames = currentFrames(); if (!frames) return;
    const f = frames[Math.min(frames.length - 1, Math.round(anim.frame))];
    $('#animRange').value = Math.round(anim.frame);
    $('#btnPlay').textContent = anim.playing ? '❚❚' : '▶';
    const total = results[selected].man.steps.length;
    const atEnd = Math.round(anim.frame) >= frames.length - 1;
    $('#animLabel').textContent = atEnd ? `Fin (${total} mvts)` : `Mouvement ${f.step + 1} / ${total}`;
    const cur = atEnd ? total : Math.round(anim.frame) === 0 ? -1 : f.step;
    document.querySelectorAll('#steps > li').forEach(li => {
      li.classList.toggle('cur', cur >= +li.dataset.s0 && cur <= +li.dataset.s1);
    });
    const curLi = document.querySelector('#steps > li.cur');
    if (curLi && anim.playing) curLi.scrollIntoView({ block: 'nearest' });
  }

  function tick(t) {
    const frames = currentFrames();
    if (anim.playing && frames) {
      const dt = anim.last ? Math.min(100, t - anim.last) : 16;
      anim.frame += dt / 16.7 * anim.speed;
      if (anim.frame >= frames.length - 1) { anim.frame = frames.length - 1; anim.playing = false; }
      updateAnimUi(); requestDraw();
    }
    anim.last = t;
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  function stepBoundaries() {
    const r = results[selected];
    return [0].concat(r.man.steps.map(s => s.frameEnd));
  }

  $('#btnPlay').addEventListener('click', () => {
    const frames = currentFrames(); if (!frames) return;
    if (!anim.playing && anim.frame >= frames.length - 1) anim.frame = 0;
    anim.playing = !anim.playing; updateAnimUi();
  });
  $('#btnNext').addEventListener('click', () => {
    if (!currentFrames()) return;
    const b = stepBoundaries().find(v => v > Math.round(anim.frame));
    if (b !== undefined) anim.frame = b;
    anim.playing = false; updateAnimUi(); requestDraw();
  });
  $('#btnPrev').addEventListener('click', () => {
    if (!currentFrames()) return;
    const bs = stepBoundaries().filter(v => v < Math.round(anim.frame));
    anim.frame = bs.length ? bs[bs.length - 1] : 0;
    anim.playing = false; updateAnimUi(); requestDraw();
  });
  $('#animRange').addEventListener('input', e => { anim.frame = +e.target.value; anim.playing = false; updateAnimUi(); requestDraw(); });
  $('#animSpeed').addEventListener('change', e => { anim.speed = +e.target.value; });
  document.addEventListener('keydown', e => {
    if (e.target.matches('input, select, textarea')) return;
    if (e.key === 'm' || e.key === 'M') { setMeasureMode(!measure.active); return; }
    if (e.key === 'Escape' && measure.active) {
      if (measure.a) { measure.a = null; requestDraw(); } else setMeasureMode(false);
      return;
    }
  });
  document.addEventListener('keydown', e => {
    if (e.target.matches('input, select, textarea') || !currentFrames()) return;
    if (e.code === 'Space') { e.preventDefault(); $('#btnPlay').click(); }
    if (e.code === 'ArrowRight') $('#btnNext').click();
    if (e.code === 'ArrowLeft') $('#btnPrev').click();
  });

  /* ============================ Barre d'outils ============================ */

  $('#btnFit').addEventListener('click', fitView);
  $('#btnHelp').addEventListener('click', () => $('#help').showModal());
  $('#btnReset').addEventListener('click', () => {
    if (running) return;
    if (!confirm("Revenir au plan d'origine du couloir ? Vos modifications (sommets, obstacles, meuble, variantes ajoutées) seront perdues.")) return;
    state = defaultState();
    changed(); fitView();
  });
  $('#btnExport').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'canape-vs-couloir.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $('#fileImport').addEventListener('change', async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const s = JSON.parse(await file.text());
      if (!s || !Array.isArray(s.polygon) || s.polygon.length < 3) throw new Error('plan manquant');
      state = mergeDefaults(s);
      changed(); fitView();
    } catch (err) {
      showVerdict('ko', `<b>Import impossible</b><br>Ce fichier n'est pas un projet Canapé vs Couloir valide (${escapeHtml(err.message)}).`);
    }
    e.target.value = '';
  });

  /* ============================ Démarrage ============================ */

  syncInputs();
  renderVariants();
  renderTables();
  renderResults();
  fitView();
})();
