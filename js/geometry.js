/*
 * Canapé vs Couloir — géométrie
 * Unités : centimètres. Repère du plan : x vers la droite, y vers le BAS (comme l'écran).
 * Un angle positif fait tourner dans le sens horaire à l'écran.
 *
 * L'espace libre est un polygone simple (le contour intérieur du logement : palier,
 * couloir, pièces), plus d'éventuels obstacles rectangulaires à l'intérieur.
 * Comme le polygone est simple (sans trou), un rectangle est entièrement à l'intérieur
 * si et seulement si aucun mur ne coupe le rectangle et que son centre est dedans :
 * le test de collision est donc exact, sans échantillonnage.
 */
(function (root) {
  'use strict';
  const G = {};
  const DEG = Math.PI / 180;
  G.DEG = DEG;

  /* ---------- Polygones ---------- */

  G.bbox = function (pts) {
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of pts) {
      if (p.x < minx) minx = p.x; if (p.x > maxx) maxx = p.x;
      if (p.y < miny) miny = p.y; if (p.y > maxy) maxy = p.y;
    }
    return { minx, miny, maxx, maxy };
  };

  G.signedArea = function (pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      a += p.x * q.y - q.x * p.y;
    }
    return a / 2;
  };

  G.pointInPolygon = function (x, y, pts) {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a.y > y) !== (b.y > y)) {
        const xi = a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y);
        if (x < xi) c = !c;
      }
    }
    return c;
  };

  function orient(ax, ay, bx, by, cx, cy) {
    const v = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    return v > 1e-9 ? 1 : v < -1e-9 ? -1 : 0;
  }

  function onSeg(ax, ay, bx, by, px, py) {
    return Math.min(ax, bx) - 1e-9 <= px && px <= Math.max(ax, bx) + 1e-9 &&
           Math.min(ay, by) - 1e-9 <= py && py <= Math.max(ay, by) + 1e-9;
  }

  G.segmentsIntersect = function (ax, ay, bx, by, cx, cy, dx, dy) {
    const o1 = orient(ax, ay, bx, by, cx, cy), o2 = orient(ax, ay, bx, by, dx, dy);
    const o3 = orient(cx, cy, dx, dy, ax, ay), o4 = orient(cx, cy, dx, dy, bx, by);
    if (o1 !== o2 && o3 !== o4) return true;
    if (o1 === 0 && onSeg(ax, ay, bx, by, cx, cy)) return true;
    if (o2 === 0 && onSeg(ax, ay, bx, by, dx, dy)) return true;
    if (o3 === 0 && onSeg(cx, cy, dx, dy, ax, ay)) return true;
    if (o4 === 0 && onSeg(cx, cy, dx, dy, bx, by)) return true;
    return false;
  };

  /** Renvoie la liste des paires d'arêtes non adjacentes qui se croisent. */
  G.selfIntersections = function (pts) {
    const n = pts.length, out = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      for (let j = i + 1; j < n; j++) {
        if (j === i + 1 || (i === 0 && j === n - 1)) continue; // adjacentes
        const c = pts[j], d = pts[(j + 1) % n];
        if (G.segmentsIntersect(a.x, a.y, b.x, b.y, c.x, c.y, d.x, d.y)) out.push([i, j]);
      }
    }
    return out;
  };

  function pointSegDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + t * dx - px, qy = ay + t * dy - py;
    return Math.sqrt(qx * qx + qy * qy);
  }
  G.pointSegDist = pointSegDist;

  G.segSegDist = function (ax, ay, bx, by, cx, cy, dx, dy) {
    if (G.segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
    return Math.min(
      pointSegDist(ax, ay, cx, cy, dx, dy), pointSegDist(bx, by, cx, cy, dx, dy),
      pointSegDist(cx, cy, ax, ay, bx, by), pointSegDist(dx, dy, ax, ay, bx, by));
  };

  /* ---------- Monde (murs + obstacles) ---------- */

  G.buildWorld = function (polygon, obstacles) {
    const n = polygon.length;
    const W = {
      poly: polygon, n,
      ex1: new Float64Array(n), ey1: new Float64Array(n), ex2: new Float64Array(n), ey2: new Float64Array(n),
      eminx: new Float64Array(n), emaxx: new Float64Array(n), eminy: new Float64Array(n), emaxy: new Float64Array(n),
      obs: (obstacles || []).filter(o => o.w > 0 && o.h > 0)
        .map(o => ({ cx: o.x + o.w / 2, cy: o.y + o.h / 2, hx: o.w / 2, hy: o.h / 2 })),
      bbox: G.bbox(polygon)
    };
    for (let i = 0; i < n; i++) {
      const p = polygon[i], q = polygon[(i + 1) % n];
      W.ex1[i] = p.x; W.ey1[i] = p.y; W.ex2[i] = q.x; W.ey2[i] = q.y;
      W.eminx[i] = Math.min(p.x, q.x); W.emaxx[i] = Math.max(p.x, q.x);
      W.eminy[i] = Math.min(p.y, q.y); W.emaxy[i] = Math.max(p.y, q.y);
    }
    // Segments utilisés pour mesurer le jeu (murs + bords des obstacles)
    const segs = [];
    for (let i = 0; i < n; i++) segs.push([W.ex1[i], W.ey1[i], W.ex2[i], W.ey2[i]]);
    for (const o of W.obs) {
      const x0 = o.cx - o.hx, x1 = o.cx + o.hx, y0 = o.cy - o.hy, y1 = o.cy + o.hy;
      segs.push([x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]);
    }
    W.segs = segs;
    return W;
  };

  /** Le segment (dans le repère local de la boîte) traverse-t-il l'intérieur strict de la boîte ? */
  function segHitsBox(x1, y1, x2, y2, hx, hy) {
    let t0 = 0, t1 = 1;
    const dx = x2 - x1, dy = y2 - y1;
    if (dx === 0) {
      if (x1 <= -hx || x1 >= hx) return false;
    } else {
      let ta = (-hx - x1) / dx, tb = (hx - x1) / dx;
      if (ta > tb) { const t = ta; ta = tb; tb = t; }
      if (ta > t0) t0 = ta;
      if (tb < t1) t1 = tb;
      if (t0 >= t1) return false;
    }
    if (dy === 0) {
      if (y1 <= -hy || y1 >= hy) return false;
    } else {
      let ta = (-hy - y1) / dy, tb = (hy - y1) / dy;
      if (ta > tb) { const t = ta; ta = tb; tb = t; }
      if (ta > t0) t0 = ta;
      if (tb < t1) t1 = tb;
      if (t0 >= t1) return false;
    }
    return true;
  }

  function insideWorld(W, x, y) {
    let c = false;
    const ex1 = W.ex1, ey1 = W.ey1, ex2 = W.ex2, ey2 = W.ey2;
    for (let i = 0; i < W.n; i++) {
      const ay = ey1[i], by = ey2[i];
      if ((ay > y) !== (by > y)) {
        const xi = ex1[i] + (y - ay) * (ex2[i] - ex1[i]) / (by - ay);
        if (x < xi) c = !c;
      }
    }
    return c;
  }

  /** Collision d'un rectangle orienté (centre cx,cy ; axe x = (c,s) ; demi-côtés hx,hy). */
  function boxCollides(W, cx, cy, c, s, hx, hy) {
    const ac = Math.abs(c), as = Math.abs(s);
    const ex = ac * hx + as * hy, ey = as * hx + ac * hy;
    const minx = cx - ex, maxx = cx + ex, miny = cy - ey, maxy = cy + ey;
    const ex1 = W.ex1, ey1 = W.ey1, ex2 = W.ex2, ey2 = W.ey2;
    for (let i = 0; i < W.n; i++) {
      if (W.emaxx[i] <= minx || W.eminx[i] >= maxx || W.emaxy[i] <= miny || W.eminy[i] >= maxy) continue;
      const ax = ex1[i] - cx, ay = ey1[i] - cy, bx = ex2[i] - cx, by = ey2[i] - cy;
      if (segHitsBox(ax * c + ay * s, -ax * s + ay * c, bx * c + by * s, -bx * s + by * c, hx, hy)) return true;
    }
    if (!insideWorld(W, cx, cy)) return true;
    for (const o of W.obs) {
      const dx = o.cx - cx, dy = o.cy - cy;
      if (Math.abs(dx) >= ex + o.hx || Math.abs(dy) >= ey + o.hy) continue;
      if (Math.abs(dx * c + dy * s) >= hx + o.hx * ac + o.hy * as) continue;
      if (Math.abs(-dx * s + dy * c) >= hy + o.hx * as + o.hy * ac) continue;
      return true;
    }
    return false;
  }

  /** Le meuble (forme `shape`, marge incluse) à la pose (x, y, th en radians) touche-t-il quelque chose ? */
  G.shapeCollides = function (W, shape, x, y, th) {
    const c = Math.cos(th), s = Math.sin(th);
    const parts = shape.parts;
    for (let k = 0; k < parts.length; k++) {
      const p = parts[k];
      if (boxCollides(W, x + p.x * c - p.y * s, y + p.x * s + p.y * c, c, s, p.hx, p.hy)) return true;
    }
    return false;
  };

  /** Jeu réel (sans marge) entre le contour du meuble et les murs / obstacles, en cm. 0 = contact. */
  G.clearance = function (W, shape, x, y, th) {
    const c = Math.cos(th), s = Math.sin(th);
    const pts = shape.outline.map(p => [x + p.x * c - p.y * s, y + p.x * s + p.y * c]);
    let best = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      for (const sg of W.segs) {
        const d = G.segSegDist(a[0], a[1], b[0], b[1], sg[0], sg[1], sg[2], sg[3]);
        if (d < best) best = d;
      }
    }
    return best;
  };

  /** Coordonnées monde du contour du meuble. */
  G.shapeOutlineWorld = function (shape, x, y, th) {
    const c = Math.cos(th), s = Math.sin(th);
    return shape.outline.map(p => ({ x: x + p.x * c - p.y * s, y: y + p.x * s + p.y * c }));
  };

  /** Le point (x,y) du monde est-il sur le meuble (sans marge) ? */
  G.shapeContains = function (shape, pose, px, py) {
    const th = pose.th * DEG, c = Math.cos(th), s = Math.sin(th);
    const dx = px - pose.x, dy = py - pose.y;
    const lx = dx * c + dy * s, ly = -dx * s + dy * c;
    return shape.rawParts.some(p => Math.abs(lx - p.x) <= p.hx && Math.abs(ly - p.y) <= p.hy);
  };

  /* ---------- Formes de meubles ---------- */

  function finishShape(shape, rawParts, margin) {
    shape.rawParts = rawParts;
    shape.parts = rawParts.map(p => ({ x: p.x, y: p.y, hx: p.hx + margin, hy: p.hy + margin }));
    let R = 0;
    for (const p of shape.parts) R = Math.max(R, Math.hypot(Math.abs(p.x) + p.hx, Math.abs(p.y) + p.hy));
    shape.R = R;
    const bb = G.bbox(shape.outline);
    shape.maxX = bb.maxx; shape.minX = bb.minx;
    return shape;
  }

  /** Meuble rectangulaire : `len` le long de l'axe local x (extrémité A en +x), `dep` en y. */
  G.makeRectShape = function (len, dep, margin) {
    const hx = len / 2, hy = dep / 2;
    const shape = {
      kind: 'rect', sym180: true, len, dep,
      outline: [{ x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: -hx, y: hy }],
      markA: { x: hx - Math.min(18, len / 4), y: 0 },
      markB: { x: -hx + Math.min(18, len / 4), y: 0 }
    };
    return finishShape(shape, [{ x: 0, y: 0, hx, hy }], margin);
  };

  /**
   * Canapé d'angle (en L), vu de dessus :
   *   L  = longueur totale, P = profondeur de l'assise principale,
   *   D  = profondeur totale côté retour (méridienne), Pr = largeur du retour.
   * Le retour est du côté A (+x) ; `mirror` le place côté B... en miroir vertical.
   */
  G.makeLShape = function (L, P, D, Pr, margin, mirror) {
    D = Math.max(D, P); Pr = Math.min(Pr, L);
    const hx = L / 2, hy = D / 2, sy = mirror ? -1 : 1;
    const main = { x: 0, y: sy * (-hy + P / 2), hx: hx, hy: P / 2 };
    const parts = [main];
    if (D > P) parts.push({ x: hx - Pr / 2, y: sy * (-hy + P + (D - P) / 2), hx: Pr / 2, hy: (D - P) / 2 });
    let outline = [
      { x: -hx, y: -hy }, { x: hx, y: -hy }, { x: hx, y: hy }, { x: hx - Pr, y: hy },
      { x: hx - Pr, y: -hy + P }, { x: -hx, y: -hy + P }
    ];
    if (mirror) outline = outline.map(p => ({ x: p.x, y: -p.y })).reverse();
    const shape = {
      kind: 'L', sym180: false, len: L, dep: D, outline,
      markA: { x: hx - Math.min(18, Pr / 2), y: sy * (-hy + P / 2) },
      markB: { x: -hx + Math.min(18, L / 4), y: sy * (-hy + P / 2) }
    };
    return finishShape(shape, parts, margin);
  };

  /* ---------- Modèle de couloir paramétrique ---------- */

  /**
   * Palier → porte d'entrée → couloir 1 (horizontal) → virage à 90° → couloir 2 (vers le bas)
   * → porte de la pièce → pièce.
   */
  G.makeLCorridor = function (t) {
    const w = Math.max(1, t.wall);
    const a = Math.max(20, t.w1), L1 = Math.max(t.l1, t.w2), b = Math.max(20, Math.min(t.w2, L1));
    const L2 = Math.max(20, t.l2);
    const e1 = Math.min(Math.max(10, t.entryDoor), a), e2 = Math.min(Math.max(10, t.roomDoor), b);
    const lW = Math.max(40, t.landingW), lH = Math.max(e1, t.landingH);
    const rW = Math.max(e2, t.roomW), rH = Math.max(40, t.roomH);
    const d1 = (a - e1) / 2, cx = L1 - b / 2, yd = a + L2, yr = yd + w;
    const raw = [
      [0, 0], [L1, 0], [L1, yd], [cx + e2 / 2, yd], [cx + e2 / 2, yr], [cx + rW / 2, yr], [cx + rW / 2, yr + rH],
      [cx - rW / 2, yr + rH], [cx - rW / 2, yr], [cx - e2 / 2, yr], [cx - e2 / 2, yd], [L1 - b, yd], [L1 - b, a],
      [0, a], [0, d1 + e1], [-w, d1 + e1], [-w, a / 2 + lH / 2], [-w - lW, a / 2 + lH / 2], [-w - lW, a / 2 - lH / 2],
      [-w, a / 2 - lH / 2], [-w, d1], [0, d1]
    ];
    const polygon = [];
    for (const [x, y] of raw) {
      const p = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
      const last = polygon[polygon.length - 1];
      if (!last || last.x !== p.x || last.y !== p.y) polygon.push(p);
    }
    // supprime les sommets alignés (portes aussi larges que le couloir, etc.)
    const clean = [];
    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[(i - 1 + polygon.length) % polygon.length], q = polygon[i], r = polygon[(i + 1) % polygon.length];
      if (orient(p.x, p.y, q.x, q.y, r.x, r.y) !== 0) clean.push(q);
    }
    return {
      polygon: clean,
      start: { x: Math.round(-w - lW / 2), y: Math.round(a / 2), th: 0 },
      goal: { x: Math.round(cx), y: Math.round(yr + rH / 2), r: 40 }
    };
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = G;
  else root.CVC_GEOM = G;
})(this);
