/*
 * Canapé vs Couloir — planification de trajectoire
 *
 * Le meuble est un corps rigide dans le plan : sa configuration est (x, y, θ).
 * On discrétise cet espace des configurations (pas `res` en cm, pas `angStep` en degrés)
 * et on y cherche un chemin avec A* :
 *   - voisins : 8 translations d'un pas + rotation d'un pas dans chaque sens ;
 *   - coût : distance parcourue par le centre, et pour une rotation la distance parcourue
 *     par le coin le plus éloigné (rayon × angle) ;
 *   - heuristique : distance du centre à la zone d'arrivée.
 * Les collisions sont calculées à la demande et mises en cache (1 octet par état).
 * Une rotation d'un pas est vérifiée en plusieurs sous-étapes pour qu'aucun coin ne
 * « saute » par-dessus un mur.
 *
 * Le chemin trouvé (en escalier) est ensuite lissé par raccourcis vérifiés en continu,
 * puis découpé en manœuvres simples (glisser / pivoter) décrites en français.
 */
(function (root) {
  'use strict';
  const G = (typeof module !== 'undefined' && module.exports) ? require('./geometry.js') : root.CVC_GEOM;
  const DEG = Math.PI / 180;
  const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
  const FREE = 1, BLOCKED = 2, STATE_MASK = 3, CLOSED = 4, ROT_KNOWN = 8, ROT_OK = 16, OPEN = 32;

  function Search(W, shape, o) {
    this.W = W; this.shape = shape;
    this.res = o.res;
    this.range = shape.sym180 ? 180 : 360;
    this.nt = Math.max(8, Math.round(this.range / o.angStep));
    this.dth = this.range / this.nt;
    this.goal = o.goal;
    this.weight = o.weight || 2;
    this.maxExp = o.maxExp || 2e7;
    this.expanded = 0;
    this.status = 'running';
    this.bestD = Infinity; this.best = -1;

    if (G.shapeCollides(W, shape, o.start.x, o.start.y, o.start.th * DEG)) { this.status = 'startBlocked'; return; }

    // La grille est calée pour que la position de départ soit exactement un nœud.
    const b = W.bbox, res = this.res;
    this.th0 = o.start.th;
    this.x0 = o.start.x - Math.floor((o.start.x - b.minx) / res) * res;
    this.y0 = o.start.y - Math.floor((o.start.y - b.miny) / res) * res;
    this.nx = Math.floor((b.maxx - this.x0) / res) + 1;
    this.ny = Math.floor((b.maxy - this.y0) / res) + 1;
    this.N = this.nx * this.ny * this.nt;
    if (this.N > (o.maxStates || 120e6)) { this.status = 'tooBig'; return; }
    // 1 octet d'état (collision, fermé, rotation vérifiée) + 1 octet « d'où vient-on » par configuration
    this.flags = new Uint8Array(this.N);
    this.from = new Uint8Array(this.N);
    // Cache par cellule (x, y), indépendant de l'angle :
    //   1 = libre pour tout angle (murs plus loin que le rayon du meuble)
    //   2 = bloqué pour tout angle (centre hors du logement ou mur à moins du rayon inscrit)
    //   3 = dépend de l'angle → test exact
    this.cell = new Uint8Array(this.nx * this.ny);
    let rIn = 0;
    for (const p of shape.parts) rIn = Math.max(rIn, Math.min(p.hx - Math.abs(p.x), p.hy - Math.abs(p.y)));
    this.rIn = rIn;
    this.rotCost = shape.R * this.dth * DEG * (o.rotWeight || 1);
    this.rotSub = Math.max(1, Math.ceil(shape.R * this.dth * DEG / (res * 0.5)));
    // tas binaire ; chaque état n'y entre qu'une fois (A* pondéré sans réouverture)
    this.cap = 1 << 16; this.hn = 0;
    this.hf = new Float64Array(this.cap); this.hg = new Float64Array(this.cap);
    this.hs = new Int32Array(this.cap); this.hc = new Uint8Array(this.cap);

    const sx = Math.round((o.start.x - this.x0) / res), sy = Math.round((o.start.y - this.y0) / res);
    const s0 = (sx * this.ny + sy) * this.nt;
    this.start = s0;
    this.flags[s0] = FREE | OPEN;
    this.push(this.h(sx, sy), s0, 0, 0);
  }

  Search.prototype.grow = function () {
    this.cap *= 2;
    const f = new Float64Array(this.cap); f.set(this.hf); this.hf = f;
    const g = new Float64Array(this.cap); g.set(this.hg); this.hg = g;
    const s = new Int32Array(this.cap); s.set(this.hs); this.hs = s;
    const c = new Uint8Array(this.cap); c.set(this.hc); this.hc = c;
  };

  Search.prototype.push = function (f, s, g, code) {
    if (this.hn === this.cap) this.grow();
    const hf = this.hf, hs = this.hs, hg = this.hg, hc = this.hc;
    let i = this.hn++;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (hf[j] <= f) break;
      hf[i] = hf[j]; hs[i] = hs[j]; hg[i] = hg[j]; hc[i] = hc[j];
      i = j;
    }
    hf[i] = f; hs[i] = s; hg[i] = g; hc[i] = code;
  };

  /** Retire la racine du tas ; elle est recopiée dans this.ts / this.tg / this.tc. */
  Search.prototype.pop = function () {
    const hf = this.hf, hs = this.hs, hg = this.hg, hc = this.hc;
    this.ts = hs[0]; this.tg = hg[0]; this.tc = hc[0];
    const n = --this.hn;
    if (n > 0) {
      const f = hf[n], s = hs[n], g = hg[n], c0 = hc[n];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && hf[c + 1] < hf[c]) c++;
        if (hf[c] >= f) break;
        hf[i] = hf[c]; hs[i] = hs[c]; hg[i] = hg[c]; hc[i] = hc[c];
        i = c;
      }
      hf[i] = f; hs[i] = s; hg[i] = g; hc[i] = c0;
    }
  };

  Search.prototype.pose = function (s) {
    const it = s % this.nt, r = (s - it) / this.nt, iy = r % this.ny, ix = (r - iy) / this.ny;
    return { x: this.x0 + ix * this.res, y: this.y0 + iy * this.res, th: this.th0 + it * this.dth, ix, iy, it };
  };

  Search.prototype.h = function (ix, iy) {
    const d = Math.hypot(this.x0 + ix * this.res - this.goal.x, this.y0 + iy * this.res - this.goal.y) - this.goal.r;
    return d > 0 ? d * this.weight : 0;
  };

  Search.prototype.cellKind = function (c) {
    let k = this.cell[c];
    if (k === 0) {
      const ix = (c - (c % this.ny)) / this.ny, iy = c % this.ny;
      const x = this.x0 + ix * this.res, y = this.y0 + iy * this.res, W = this.W;
      let d = Infinity;
      for (const sg of W.segs) { const v = G.pointSegDist(x, y, sg[0], sg[1], sg[2], sg[3]); if (v < d) d = v; }
      let inside = G.pointInPolygon(x, y, W.poly);
      if (inside) for (const o of W.obs) if (Math.abs(x - o.cx) < o.hx && Math.abs(y - o.cy) < o.hy) { inside = false; break; }
      if (!inside || d < this.rIn) k = 2;
      else if (d > this.shape.R + 1e-6) k = 1;
      else k = 3;
      this.cell[c] = k;
    }
    return k;
  };

  Search.prototype.isFree = function (s) {
    let f = this.flags[s] & STATE_MASK;
    if (f === 0) {
      const k = this.cellKind((s - (s % this.nt)) / this.nt);
      if (k === 1) f = FREE;
      else if (k === 2) f = BLOCKED;
      else {
        const p = this.pose(s);
        f = G.shapeCollides(this.W, this.shape, p.x, p.y, p.th * DEG) ? BLOCKED : FREE;
      }
      this.flags[s] |= f;
    }
    return f === FREE;
  };

  /** Rotation de l'état s vers l'angle suivant (+1 pas) : vérifiée en sous-étapes. */
  Search.prototype.rotEdgeFree = function (s) {
    const f = this.flags[s];
    if (f & ROT_KNOWN) return (f & ROT_OK) !== 0;
    if (this.cellKind((s - (s % this.nt)) / this.nt) === 1) { this.flags[s] |= ROT_KNOWN | ROT_OK; return true; }
    const p = this.pose(s);
    let ok = true;
    for (let k = 1; k < this.rotSub; k++) {
      const th = (p.th + (k / this.rotSub) * this.dth) * DEG;
      if (G.shapeCollides(this.W, this.shape, p.x, p.y, th)) { ok = false; break; }
    }
    this.flags[s] |= ROT_KNOWN | (ok ? ROT_OK : 0);
    return ok;
  };

  // Codes « d'où vient-on » : 1..8 = translation DIRS[code-1], 9 = rotation +1 pas, 10 = rotation -1 pas.

  /** Fait avancer la recherche d'au plus `budget` expansions. */
  Search.prototype.run = function (budget) {
    if (this.status !== 'running') return this.status;
    const nt = this.nt, ny = this.ny, nx = this.nx, flags = this.flags, from = this.from, res = this.res;
    const gx = this.goal.x, gy = this.goal.y, gr = this.goal.r;
    let n = 0;
    while (n < budget) {
      if (this.hn === 0) { this.status = 'fail'; break; }
      this.pop();
      const s = this.ts;
      if (flags[s] & CLOSED) continue;
      flags[s] |= CLOSED;
      from[s] = this.tc;
      n++; this.expanded++;

      const it = s % nt, r = (s - it) / nt, iy = r % ny, ix = (r - iy) / ny;
      const d = Math.hypot(this.x0 + ix * res - gx, this.y0 + iy * res - gy);
      if (d <= gr) { this.goalState = s; this.status = 'found'; break; }
      if (d < this.bestD) { this.bestD = d; this.best = s; }

      const g = this.tg;
      for (let k = 0; k < 8; k++) {
        const jx = ix + DIRS[k][0], jy = iy + DIRS[k][1];
        if (jx < 0 || jy < 0 || jx >= nx || jy >= ny) continue;
        const t = (jx * ny + jy) * nt + it;
        if (flags[t] & (CLOSED | OPEN)) continue;
        if (!this.isFree(t)) continue;
        flags[t] |= OPEN;
        const ng = g + res * DIRS[k][2];
        this.push(ng + this.h(jx, jy), t, ng, k + 1);
      }
      const base = s - it, hh = this.h(ix, iy), ng = g + this.rotCost;
      const up = base + (it + 1 === nt ? 0 : it + 1);
      if (!(flags[up] & (CLOSED | OPEN)) && this.isFree(up) && this.rotEdgeFree(s)) { flags[up] |= OPEN; this.push(ng + hh, up, ng, 9); }
      const dn = base + (it === 0 ? nt - 1 : it - 1);
      if (!(flags[dn] & (CLOSED | OPEN)) && this.isFree(dn) && this.rotEdgeFree(dn)) { flags[dn] |= OPEN; this.push(ng + hh, dn, ng, 10); }

      if (this.expanded >= this.maxExp) { this.status = 'limit'; break; }
    }
    return this.status;
  };

  /** Suite de poses {x, y, th(°)} du départ jusqu'à l'état s, avec un angle « déroulé » (continu). */
  Search.prototype.pathTo = function (s) {
    const nt = this.nt, ny = this.ny;
    const rev = [];
    let c = s, dTh = 0, guard = 0;
    // on remonte les codes ; l'angle est déroulé en accumulant les pas de rotation
    const steps = [];
    while (guard++ < 1e7) {
      steps.push(c);
      const code = this.from[c];
      if (c === this.start || code === 0) break;
      const it = c % nt, base = c - it;
      if (code <= 8) {
        const r = (c - it) / nt, iy = r % ny, ix = (r - iy) / ny;
        c = ((ix - DIRS[code - 1][0]) * ny + (iy - DIRS[code - 1][1])) * nt + it;
      } else if (code === 9) c = base + (it === 0 ? nt - 1 : it - 1);
      else c = base + (it + 1 === nt ? 0 : it + 1);
    }
    steps.reverse();
    const out = [];
    let th = null, prevIt = null;
    for (const st of steps) {
      const p = this.pose(st);
      if (th === null) th = p.th;
      else {
        let d = p.it - prevIt;
        if (d > nt / 2) d -= nt;
        if (d < -nt / 2) d += nt;
        th += d * this.dth;
      }
      prevIt = p.it;
      out.push({ x: p.x, y: p.y, th });
    }
    return out;
  };

  /* ---------- Post-traitement ---------- */

  function collides(W, shape, p) { return G.shapeCollides(W, shape, p.x, p.y, p.th * DEG); }

  function lerp(a, b, t) { return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, th: a.th + (b.th - a.th) * t }; }

  /** Le mouvement rectiligne a→b (translation + rotation simultanées) est-il libre ? */
  function segFree(W, shape, a, b, res) {
    const d = Math.hypot(b.x - a.x, b.y - a.y), r = shape.R * Math.abs(b.th - a.th) * DEG;
    const n = Math.max(1, Math.ceil(Math.max(d, r) / (res * 0.5)));
    for (let i = 1; i <= n; i++) if (collides(W, shape, lerp(a, b, i / n))) return false;
    return true;
  }

  function shortcut(W, shape, poses, res) {
    if (poses.length < 3) return poses.slice();
    const out = [poses[0]];
    const n = poses.length - 1;
    let i = 0;
    while (i < n) {
      // recherche par saut exponentiel puis dichotomie du point le plus lointain atteignable
      let lo = i + 1, step = 1;
      while (lo + step <= n && segFree(W, shape, poses[i], poses[lo + step], res)) { lo += step; step *= 2; }
      let hi = Math.min(n, lo + step);
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (segFree(W, shape, poses[i], poses[mid], res)) lo = mid; else hi = mid;
      }
      // puis petite extension linéaire (le test n'est pas monotone)
      while (lo < n && segFree(W, shape, poses[i], poses[lo + 1], res)) lo++;
      out.push(poses[lo]);
      i = lo;
    }
    return out;
  }

  function kindOf(a, b) {
    const d = Math.hypot(b.x - a.x, b.y - a.y), r = Math.abs(b.th - a.th);
    if (d < 0.5 && r < 0.3) return 'none';
    if (r < 0.3) return 'move';
    if (d < 0.5) return 'rotate';
    return 'combo';
  }

  /** Remplace si possible chaque mouvement combiné par « pivoter puis glisser » ou l'inverse. */
  function decompose(W, shape, poses, res) {
    const out = [poses[0]];
    for (let i = 1; i < poses.length; i++) {
      const a = out[out.length - 1], b = poses[i];
      if (kindOf(a, b) === 'combo') {
        const m1 = { x: a.x, y: a.y, th: b.th }, m2 = { x: b.x, y: b.y, th: a.th };
        if (segFree(W, shape, a, m1, res) && segFree(W, shape, m1, b, res)) { out.push(m1); }
        else if (segFree(W, shape, a, m2, res) && segFree(W, shape, m2, b, res)) { out.push(m2); }
      }
      out.push(b);
    }
    return out;
  }

  function mergeSteps(W, shape, poses, res) {
    const out = [poses[0]];
    for (let i = 1; i < poses.length; i++) {
      const b = poses[i];
      const a = out[out.length - 1];
      const k = kindOf(a, b);
      if (k === 'none') continue;
      if (out.length >= 2) {
        const z = out[out.length - 2], k0 = kindOf(z, a);
        if (k0 === 'move' && k === 'move') {
          const d1 = Math.atan2(a.y - z.y, a.x - z.x), d2 = Math.atan2(b.y - a.y, b.x - a.x);
          let dd = Math.abs(d1 - d2); if (dd > Math.PI) dd = 2 * Math.PI - dd;
          if (dd < 2 * DEG && segFree(W, shape, z, b, res)) { out[out.length - 1] = b; continue; }
        }
        if (k0 === 'rotate' && k === 'rotate' && Math.sign(a.th - z.th) === Math.sign(b.th - a.th)) { out[out.length - 1] = b; continue; }
      }
      out.push(b);
    }
    return out;
  }

  /* ---------- Description en français ---------- */

  const DIR_NAMES = [
    ['vers la droite', '→'], ['en diagonale vers le bas-droite', '↘'], ['vers le bas', '↓'], ['en diagonale vers le bas-gauche', '↙'],
    ['vers la gauche', '←'], ['en diagonale vers le haut-gauche', '↖'], ['vers le haut', '↑'], ['en diagonale vers le haut-droite', '↗']
  ];

  function dirName(dx, dy) {
    let a = Math.atan2(dy, dx) / DEG; if (a < 0) a += 360;
    return DIR_NAMES[Math.round(a / 45) % 8];
  }

  function relName(dx, dy, th) {
    const a = Math.atan2(dy, dx) - th * DEG;
    const c = Math.cos(a), s = Math.abs(Math.sin(a));
    if (c > 0.94) return 'dans le sens de la longueur, extrémité A devant';
    if (c < -0.94) return 'dans le sens de la longueur, extrémité B devant';
    if (s > 0.94) return 'latéralement (en crabe)';
    return 'en biais';
  }

  const fmt = (v, d = 0) => (Math.round(v * Math.pow(10, d)) / Math.pow(10, d)).toLocaleString('fr-FR');

  function normAngle(th) { let a = th % 360; if (a < 0) a += 360; return a; }

  function describe(a, b, shape) {
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), r = b.th - a.th;
    const kind = kindOf(a, b);
    const sens = r > 0 ? 'dans le sens horaire ↻' : 'dans le sens antihoraire ↺';
    if (kind === 'move') {
      const [dn, arrow] = dirName(dx, dy);
      return { kind, icon: arrow, text: `Glisser de <b>${fmt(d)} cm</b> ${dn} <span class="muted">(${relName(dx, dy, a.th)})</span>` };
    }
    if (kind === 'rotate') {
      return { kind, icon: r > 0 ? '↻' : '↺', text: `Pivoter sur place de <b>${fmt(Math.abs(r))}°</b> ${sens}` };
    }
    const [dn, arrow] = dirName(dx, dy);
    return { kind, icon: arrow + (r > 0 ? '↻' : '↺'), text: `Avancer de <b>${fmt(d)} cm</b> ${dn} en pivotant progressivement de <b>${fmt(Math.abs(r))}°</b> ${sens}` };
  }

  /**
   * Transforme une suite de poses brute en manœuvres lisibles.
   * Renvoie { steps: [{a, b, kind, icon, text, minClear}], minClear, frames }.
   */
  function buildManeuvers(W, shape, raw, res) {
    let poses = shortcut(W, shape, raw, res);
    poses = shortcut(W, shape, poses, res);
    poses = decompose(W, shape, poses, res);
    poses = mergeSteps(W, shape, poses, res);
    const steps = [], frames = [];
    let minClear = Infinity, minStep = -1;
    frames.push({ x: poses[0].x, y: poses[0].y, th: poses[0].th, step: 0 });
    for (let i = 1; i < poses.length; i++) {
      const a = poses[i - 1], b = poses[i];
      const desc = describe(a, b, shape);
      const d = Math.hypot(b.x - a.x, b.y - a.y), r = shape.R * Math.abs(b.th - a.th) * DEG;
      const n = Math.max(2, Math.ceil(Math.max(d, r) / 1.5));
      let stepClear = Infinity;
      for (let k = 1; k <= n; k++) {
        const p = lerp(a, b, k / n);
        frames.push({ x: p.x, y: p.y, th: p.th, step: steps.length });
        if (k % 2 === 0 || k === n) stepClear = Math.min(stepClear, G.clearance(W, shape, p.x, p.y, p.th * DEG));
      }
      if (stepClear < minClear) { minClear = stepClear; minStep = steps.length; }
      steps.push(Object.assign({ a, b, minClear: stepClear, frameStart: frames.length - n - 1, frameEnd: frames.length - 1 }, desc));
    }
    if (steps.length === 0) minClear = G.clearance(W, shape, poses[0].x, poses[0].y, poses[0].th * DEG);
    return { steps, poses, frames, minClear, minStep };
  }

  const P = { Search, buildManeuvers, segFree, normAngle, fmt };
  if (typeof module !== 'undefined' && module.exports) module.exports = P;
  else root.CVC_PLAN = P;
})(this);
