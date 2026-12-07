# Canapé vs Couloir 🛋️

Application web (HTML/JS pur, sans dépendance ni compilation) pour savoir si un meuble
peut passer dans **notre couloir** (palier de l'ascenseur → couloir commun → porte d'entrée
→ entrée → appartement), et **quelles manœuvres faire** pour le faire entrer.

## Fonctionnement

1. **Le plan du couloir, à l'échelle** (en cm), est défini dans `js/plan.js`, avec deux
   variantes : « Plan actuel » et « Voisins gentils » (passage possible par la porte du voisin,
   au fond du couloir). Les obstacles (battant de porte ouvert, placard en hauteur) sont inclus.
   Le plan reste retouchable dans l'application (sommets, obstacles, variantes) ;
   « ↺ Plan d'origine » revient à `js/plan.js`.
2. **Le meuble** : parallélépipède (longueur × profondeur × hauteur) ou canapé d'angle en L.
   L'application essaie chaque **position de transport** autorisée : à plat, couché sur le
   dos/le flanc, debout. Une position plus haute que la hauteur libre (porte) est exclue.
3. **L'algorithme** : planification de trajectoire d'un corps rigide dans l'espace des
   configurations (x, y, angle), discrétisé au centimètre et à 1-2°, exploré par A*.
   - Collisions **exactes** entre le meuble (agrandi du jeu de sécurité) et les murs.
   - Les rotations sont vérifiées par sous-étapes pour qu'aucun coin ne traverse un mur.
   - Le chemin trouvé est lissé, puis découpé en manœuvres simples : *glisser de X cm vers…*,
     *pivoter de Y°…*, avec le jeu minimal à chaque mouvement.
   - En cas d'échec, toutes les positions accessibles ont été essayées : la réponse est
     « ne passe pas » (à la précision choisie), et le plan montre où le meuble se bloque.
4. **Animation** des manœuvres sur le plan (lecture, pas à pas, curseur).

Le projet est enregistré automatiquement dans le navigateur (localStorage) et peut être
exporté / importé en JSON.

### Limites

Le meuble est vu de dessus : les mouvements en 3D en cours de route (basculer un canapé
dans l'encadrement d'une porte) ne sont pas simulés. On choisit une position de transport au
départ et on la garde jusqu'à l'arrivée.

## Utilisation locale

Ouvrir `index.html` dans un navigateur, ou servir le dossier :

```sh
python -m http.server 8000   # puis http://localhost:8000
```

Tests de l'algorithme en ligne de commande (Node.js) :

```sh
node test/test-planner.js
```

## Déploiement sur GitHub Pages

1. Pousser le dépôt sur GitHub.
2. *Settings → Pages → Build and deployment* : **Source : Deploy from a branch**,
   branche `main`, dossier `/ (root)`.
3. L'application est en ligne à `https://<utilisateur>.github.io/<dépôt>/`.

## Structure

| Fichier | Rôle |
|---|---|
| `index.html` | Page et panneaux de saisie |
| `css/style.css` | Mise en forme |
| `js/plan.js` | Le plan du couloir (mesures, variantes, obstacles) |
| `js/geometry.js` | Géométrie : murs, collisions exactes, formes de meubles |
| `js/planner.js` | Recherche A* (x, y, θ), lissage, génération des manœuvres en français |
| `js/app.js` | Plan interactif, éditeur, lancement des simulations, animation |
| `test/test-planner.js` | Scénarios de test en Node.js |
