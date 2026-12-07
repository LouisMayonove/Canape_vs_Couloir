/*
 * Plan du couloir (cm) — palier, couloir commun, porte d'entrée, entrée, appartement.
 * Repère : x vers la droite, y vers le bas ; origine au coin du couloir commun côté porte du voisin.
 *
 * Mesures relevées : ouverture palier 100, tronçon vertical 79 × 305, pan coupé 34 × 30,
 * couloir 87 × 447, ressaut 6 cm, passage de la porte ouverte 66 (battant 13 cm),
 * entrée 82 × 229, placard 34 × 20 (dessous à 90 cm), hauteur libre 190 (linteau).
 * Estimations (non mesurées) : position et longueur du ressaut (70 cm de la porte, 120 cm),
 * épaisseur du mur de la porte (15), longueur du battant (76), porte du voisin centrée.
 * Les dimensions du palier, de l'appartement et de la pièce du voisin ne sont pas limitantes.
 */
(function (root) {
  'use strict';
  const PLAN = {
    "version": 1,
    "variants": [
      {
        "name": "Plan actuel",
        "polygon": [
          {
            "x": 0,
            "y": 0
          },
          {
            "x": 334,
            "y": 0
          },
          {
            "x": 368,
            "y": -30
          },
          {
            "x": 368,
            "y": -218
          },
          {
            "x": 447,
            "y": -218
          },
          {
            "x": 447,
            "y": -398
          },
          {
            "x": 697,
            "y": -398
          },
          {
            "x": 697,
            "y": -118
          },
          {
            "x": 447,
            "y": -118
          },
          {
            "x": 447,
            "y": 87
          },
          {
            "x": 272,
            "y": 87
          },
          {
            "x": 272,
            "y": 81
          },
          {
            "x": 152,
            "y": 81
          },
          {
            "x": 152,
            "y": 87
          },
          {
            "x": 69,
            "y": 87
          },
          {
            "x": 69,
            "y": 102
          },
          {
            "x": 82,
            "y": 102
          },
          {
            "x": 82,
            "y": 331
          },
          {
            "x": 232,
            "y": 331
          },
          {
            "x": 232,
            "y": 581
          },
          {
            "x": -109,
            "y": 581
          },
          {
            "x": -109,
            "y": 331
          },
          {
            "x": 0,
            "y": 331
          },
          {
            "x": 0,
            "y": 102
          },
          {
            "x": 3,
            "y": 102
          },
          {
            "x": 3,
            "y": 87
          },
          {
            "x": 0,
            "y": 87
          }
        ]
      },
      {
        "name": "Voisins gentils",
        "polygon": [
          {
            "x": 0,
            "y": 0
          },
          {
            "x": 334,
            "y": 0
          },
          {
            "x": 368,
            "y": -30
          },
          {
            "x": 368,
            "y": -218
          },
          {
            "x": 447,
            "y": -218
          },
          {
            "x": 447,
            "y": -398
          },
          {
            "x": 697,
            "y": -398
          },
          {
            "x": 697,
            "y": -118
          },
          {
            "x": 447,
            "y": -118
          },
          {
            "x": 447,
            "y": 87
          },
          {
            "x": 272,
            "y": 87
          },
          {
            "x": 272,
            "y": 81
          },
          {
            "x": 152,
            "y": 81
          },
          {
            "x": 152,
            "y": 87
          },
          {
            "x": 69,
            "y": 87
          },
          {
            "x": 69,
            "y": 102
          },
          {
            "x": 82,
            "y": 102
          },
          {
            "x": 82,
            "y": 331
          },
          {
            "x": 232,
            "y": 331
          },
          {
            "x": 232,
            "y": 581
          },
          {
            "x": -109,
            "y": 581
          },
          {
            "x": -109,
            "y": 331
          },
          {
            "x": 0,
            "y": 331
          },
          {
            "x": 0,
            "y": 102
          },
          {
            "x": 3,
            "y": 102
          },
          {
            "x": 3,
            "y": 87
          },
          {
            "x": 0,
            "y": 87
          },
          {
            "x": 0,
            "y": 76.5
          },
          {
            "x": -15,
            "y": 76.5
          },
          {
            "x": -15,
            "y": 193.5
          },
          {
            "x": -265,
            "y": 193.5
          },
          {
            "x": -265,
            "y": -106.5
          },
          {
            "x": -15,
            "y": -106.5
          },
          {
            "x": -15,
            "y": 10.5
          },
          {
            "x": 0,
            "y": 10.5
          }
        ]
      }
    ],
    "variant": 0,
    "obstacles": [
      {
        "name": "Battant ouvert",
        "x": 69,
        "y": 102,
        "w": 13,
        "h": 76,
        "under": 0
      },
      {
        "name": "Placard",
        "x": 62,
        "y": 187,
        "w": 20,
        "h": 34,
        "under": 90
      }
    ],
    "furniture": {
      "shape": "rect",
      "L": 105,
      "P": 100,
      "H": 70,
      "D": 150,
      "Pr": 85,
      "mirror": false
    },
    "start": {
      "x": 572,
      "y": -258,
      "th": 0
    },
    "goal": {
      "x": 41,
      "y": 456,
      "r": 60
    },
    "params": {
      "margin": 1,
      "clearH": 190,
      "precision": "normal",
      "orient": {
        "flat": true,
        "side": true,
        "upright": true
      }
    },
    "polygon": [
      {
        "x": 0,
        "y": 0
      },
      {
        "x": 334,
        "y": 0
      },
      {
        "x": 368,
        "y": -30
      },
      {
        "x": 368,
        "y": -218
      },
      {
        "x": 447,
        "y": -218
      },
      {
        "x": 447,
        "y": -398
      },
      {
        "x": 697,
        "y": -398
      },
      {
        "x": 697,
        "y": -118
      },
      {
        "x": 447,
        "y": -118
      },
      {
        "x": 447,
        "y": 87
      },
      {
        "x": 272,
        "y": 87
      },
      {
        "x": 272,
        "y": 81
      },
      {
        "x": 152,
        "y": 81
      },
      {
        "x": 152,
        "y": 87
      },
      {
        "x": 69,
        "y": 87
      },
      {
        "x": 69,
        "y": 102
      },
      {
        "x": 82,
        "y": 102
      },
      {
        "x": 82,
        "y": 331
      },
      {
        "x": 232,
        "y": 331
      },
      {
        "x": 232,
        "y": 581
      },
      {
        "x": -109,
        "y": 581
      },
      {
        "x": -109,
        "y": 331
      },
      {
        "x": 0,
        "y": 331
      },
      {
        "x": 0,
        "y": 102
      },
      {
        "x": 3,
        "y": 102
      },
      {
        "x": 3,
        "y": 87
      },
      {
        "x": 0,
        "y": 87
      }
    ]
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = PLAN;
  else root.CVC_PLAN_COULOIR = PLAN;
})(this);
