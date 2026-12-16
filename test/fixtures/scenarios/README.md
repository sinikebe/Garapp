# Garage de test

Le fichier [garage.json](garage.json) est une sauvegarde fictive importable dans
un profil de test vide. Les [résultats attendus](expected.json) sont calculés à
la main et contrôlés par `node --test test/scenarios.test.mjs`.

| Véhicule | Vérification |
|---|---|
| cycle | 20 700 − 700 = 20 000 km au 1er décembre. L’appoint et le dernier plein donnent 42 L sur 700 km. Les distances sont de 100 km en novembre, 400 en décembre et 300 en janvier. |
| prior | Le départ calculé à 5 000 km contredit les 5 100 km déjà relevés. |
| between | Le départ calculé à 7 000 km dépasse les 6 800 km relevés pendant le trajet. |
| period | Des dates personnalisées identiques à celles des pleins ne suffisent pas. |
| chain | Seul le plein précédent reçoit 32 500 km. Les trois trajets de 200, 300 et 500 km couvrent 1 000 km pour 60 L. |

Les variantes de `chain` testent aussi le premier compteur sur la fiche véhicule
le jour du plein ou la veille, une date d’étape décalée, un relevé intermédiaire,
un compteur de remise à zéro et des cumuls de bord incohérents. Le premier compteur manquant reste inconnu
même si la distance du trajet peut être estimée pour la consommation.

Pour chaque évolution, ajouter des cas fictifs avec des identifiants stables et
des résultats vérifiables indépendamment du code. Étendre les assertions et
conserver les situations déjà couvertes. Pour la revue, varier aussi l’ordre,
les dates, les statuts et les choix de sources sur des copies en mémoire.
Les anciennes sauvegardes de [compatibilité](../backups/) restent inchangées.

Pour contrôler une livraison, exécuter `node tools/check-release-backups.mjs <SHA>`
avec les identifiants complets des versions de confiance à comparer. Le script
extrait leurs modules Git dans un dossier temporaire avec `tar`, les exécute
localement et vérifie les échanges JSON et Drive dans les deux sens, sans compte
Google. Utiliser uniquement des révisions de Garapp déjà vérifiées.
