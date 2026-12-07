// Test en ligne de commande : node test/test-planner.js
const G = require('../js/geometry.js');
const P = require('../js/planner.js');

function solve(name, polygon, shape, start, goal, opts = {}) {
  const W = G.buildWorld(polygon, opts.obstacles || []);
  const t0 = Date.now();
  const s = new P.Search(W, shape, Object.assign({ res: 1, angStep: 2, weight: 2, start, goal }, opts));
  while (s.run(50000) === 'running');
  let out = `${name}: ${s.status} (${s.expanded} états, ${Date.now() - t0} ms)`;
  if (s.status === 'found') {
    const m = P.buildManeuvers(W, shape, s.pathTo(s.goalState), 2);
    out += ` → ${m.steps.length} manœuvres, jeu min ${m.minClear.toFixed(1)} cm`;
    for (const st of m.steps) out += '\n   ' + st.icon + ' ' + st.text.replace(/<[^>]+>/g, '');
    // vérification indépendante : toutes les images de l'animation sont sans collision
    const bad = m.frames.filter(f => G.shapeCollides(W, shape, f.x, f.y, f.th * G.DEG)).length;
    out += `\n   images en collision : ${bad}`;
  }
  console.log(out);
  return s.status;
}

const t = { entryDoor: 88, wall: 10, w1: 95, l1: 320, w2: 90, l2: 260, roomDoor: 83, landingW: 260, landingH: 320, roomW: 320, roomH: 320 };
const C = G.makeLCorridor(t);
console.log('auto-intersections :', G.selfIntersections(C.polygon).length);
const m = 1;
solve('Canapé 200x85x80 à plat', C.polygon, G.makeRectShape(200, 85, m), C.start, C.goal);
solve('Canapé sur le flanc (200x80)', C.polygon, G.makeRectShape(200, 80, m), C.start, C.goal);
solve('Canapé debout (85x80)', C.polygon, G.makeRectShape(85, 80, m), C.start, C.goal);
solve('Commode 120x50', C.polygon, G.makeRectShape(120, 50, m), C.start, C.goal);
solve('Table 160x70', C.polygon, G.makeRectShape(160, 70, m), C.start, C.goal);

// couloir droit : vérifie qu'on trouve bien une rotation simple
const room = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }, { x: 0, y: 300 }];
solve('Pièce vide, rotation 90°', room, G.makeRectShape(150, 60, 1), { x: 100, y: 150, th: 0 }, { x: 300, y: 150, r: 10 });
solve('Canapé d\'angle', C.polygon, G.makeLShape(200, 85, 150, 80, 1, false), C.start, C.goal, { angStep: 3 });
