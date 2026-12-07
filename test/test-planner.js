// Test en ligne de commande : node test/test-planner.js
// Vérifie l'algorithme sur le plan du couloir (js/plan.js), dans ses deux variantes.
const G = require('../js/geometry.js');
const P = require('../js/planner.js');
const PLAN = require('../js/plan.js');

function solve(name, polygon, shape, opts = {}) {
  const W = G.buildWorld(polygon, opts.obstacles || []);
  const t0 = Date.now();
  const s = new P.Search(W, shape, { res: 1, angStep: 2, start: PLAN.start, goal: PLAN.goal });
  while (s.run(50000) === 'running');
  let out = `${name} : ${s.status} (${s.expanded} états, ${Date.now() - t0} ms)`;
  if (s.status === 'found') {
    const m = P.buildManeuvers(W, shape, s.pathTo(s.goalState), 1);
    // vérification indépendante : aucune image de l'animation n'est en collision
    const bad = m.frames.filter(f => G.shapeCollides(W, shape, f.x, f.y, f.th * G.DEG)).length;
    out += ` → ${m.steps.length} manœuvres, jeu min ${m.minClear.toFixed(1)} cm, images en collision : ${bad}`;
    if (bad) process.exitCode = 1;
  }
  console.log(out);
  return s.status;
}

const expect = (name, got, want) => { if (got !== want) { console.error(`  ✘ ${name} : attendu ${want}, obtenu ${got}`); process.exitCode = 1; } };
const low = PLAN.obstacles.filter(o => !(o.under > 0)); // meuble porté sous le placard
for (const v of PLAN.variants) {
  console.log(`--- ${v.name} (${G.selfIntersections(v.polygon).length} auto-intersection)`);
  expect('petit meuble 80 × 50', solve('Meuble 80 × 50 à plat', v.polygon, G.makeRectShape(80, 50, 1), { obstacles: low }), 'found');
  expect('moitié de canapé', solve('Moitié de canapé 105 × 70 (sur le dos)', v.polygon, G.makeRectShape(105, 70, 1), { obstacles: PLAN.obstacles }), 'fail');
}
