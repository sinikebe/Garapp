# Format de sauvegarde Garapp — version 2

[Accueil du projet](../README.md) · [Guide d'utilisation](user-guide.md)

Une sauvegarde est un fichier JSON UTF-8 autonome. Son import et son export restent
locaux au navigateur. L’option Google Drive transfère ces mêmes JSON complets après
connexion et activation explicites. Le dépôt et les pages publiées ne doivent contenir aucune
donnée personnelle importée. Les exemples fournis sont entièrement fictifs.

Le [fichier d’exemple](examples/garage-v2.json) est validé par les tests du projet.
Il présente des montants précis, des champs inconnus, des événements, des notes,
des données complémentaires et un petit document intégré.

## Contrat de conservation

- `version` vaut `2`. Les sauvegardes `version: 1` sont mises à niveau à la lecture.
  Les sauvegardes d’une version future sont refusées sans remplacer le garage.
- Les identifiants sont des chaînes de 1 à 128 caractères alphanumériques, `_` ou `-`.
  Un UUID d’origine peut être réutilisé. Ils sont uniques dans chaque collection.
- Chaque propriété JSON supplémentaire est conservée, même si l’interface ne lui
  attribue pas de fonction particulière. Elle apparaît dans « Autres informations
  conservées » et peut être modifiée dans « Autres données (JSON) ».
- Une propriété inconnue ne doit pas remplacer un champ réservé. Les réservations
  sont locales à chaque objet : `description` sur une ligne est un texte, par exemple.
- Les libellés ne sont pas des identifiants : plusieurs lignes ou composants peuvent
  avoir le même nom. Les occurrences et leurs liens doivent être conservés.
- Les informations manquantes restent manquantes. `null` est distinct du nombre
  zéro et du montant `"0"`. Aucune date, catégorie, durée de vie ou somme ne doit être inventée.
- Les textes `notes`, `description` et `content` sont conservés tels quels et affichés
  comme du texte. Du Markdown ou du HTML source peut être archivé dans `content` ;
  il n’est pas exécuté. Les résultats, définitions de formules ou propriétés de la
  source peuvent être rangés dans une propriété complémentaire `sourceProperties`.
- Pour les valeurs dont la représentation exacte importe, utiliser des chaînes
  plutôt que des nombres JSON : décimales, références longues, codes et identifiants.

### Contrôles réguliers et alertes

L’extension facultative `vehicle.maintenanceChecks` est une collection de contrôles,
sans changement du numéro de format. Chaque entrée contient `id`, `name`,
`firstDate` (date civile), `enabled` (booléen,
vrai par défaut) et `notes`. Les propriétés supplémentaires sont conservées et les
contrôles se fusionnent indépendamment par identifiant. Une seule fréquence doit
être renseignée : `intervalDays` (1 à 36 500), `intervalMonths` (1 à 1 200) ou
`intervalKm` (1 à 1 000 000) ; les autres sont absentes ou nulles. Les contrôles
historiques en jours gardent leur cadence. `presetKey` conserve éventuellement le
lien vers une recommandation fournie avec l’application. `maintenanceDefaultsVersion`
sur le véhicule indique que les rappels standard ont été préparés, pour ne pas les
réinsérer après personnalisation ou pause. Ces champs ne constituent pas un historique
de contrôles effectués.

Une fiche de journal peut porter `maintenanceCheckId`. Seules les fiches actives de
type `controle`, réalisées, datées et non futures valident ce contrôle. Le lien est
conservé même si la définition est absente d’une copie importée ; il ne crée pas
de définition ou de date. Mettre un rappel en pause ne retire ni sa définition ni
ses fiches. Les préférences et la mémoire d’envoi des notifications du navigateur
restent locales à l’appareil et n’entrent pas dans le fichier de sauvegarde.

## Racine

| Champ | Type | Rôle |
| --- | --- | --- |
| `version` | entier `2` | Version du format |
| `activeId` | identifiant ou `null` | Véhicule sélectionné ; doit exister si renseigné |
| `vehicles` | tableau | Véhicules, au plus 100 |
| `documents` | tableau facultatif | Documents généraux du garage |
| Autres propriétés | JSON | Archives, notes globales, provenance, éléments non classés |

`vehicles`, `components` et `records` sont obligatoires, même lorsqu'ils sont vides.
La lecture complète les valeurs par défaut du modèle : documents et lignes deviennent
des tableaux vides lorsqu'ils sont absents. Certaines extensions facultatives, notamment
`insurances` et `trashedRecords`, restent absentes lorsqu'elles ne figuraient pas dans
le fichier. Aucun contrat ni événement n'est créé par la lecture d'une sauvegarde.

## Véhicule

| Champ | Type | Rôle |
| --- | --- | --- |
| `id`, `name` | chaînes | Identifiant et nom non vide |
| `year` | entier 1900–2100 ou `null` | Année facultative |
| `engine` | chaîne, vide possible | Motorisation facultative |
| `odometer` | entier 0–5 000 000 ou `null` | Kilométrage courant |
| `odometerDate` | date ou `null` | Date du relevé courant |
| `example` | booléen facultatif | `true` uniquement pour un exemple fictif |
| `coverDocumentId` | identifiant facultatif ou `null` | Photo ou modèle affiché sur l’accueil ; référence un document intégré de ce véhicule. Absent ou `null` : aucun visuel |
| `componentLayout` | objet facultatif | Disposition schématique des composants connus ; ne crée aucun équipement |
| `components` | tableau | Composants suivis, au plus 10 000 |
| `records` | tableau | Historique actif |
| `trashedRecords` | tableau facultatif | Fiches dans la corbeille ; absence équivalente à une corbeille vide |
| `insurances` | tableau facultatif | Contrats d’assurance mensuels, au plus 100 par véhicule |
| `notes`, `content` | chaînes facultatives | Notes et corps de fiche |
| `documents` | tableau facultatif | Documents rattachés au véhicule |

Les anciens relevés sont des fiches `type: "reading"`. Un relevé historique
supérieur au kilométrage courant est conservé : l’import ne corrige pas une source
contradictoire. Les calculs d’entretien restent inconnus si les données sont incohérentes.
Un lien de fiche technique peut être conservé dans une propriété supplémentaire
`links`, par exemple `[{ "label": "Fiche technique", "url": "https://example.com/vehicle" }]`.

### Corbeille

Chaque entrée de `trashedRecords` contient `record` (une fiche complète au même
format que `records`), `deletedAt` (horodatage UTC `AAAA-MM-JJThh:mm:ss.sssZ`) et
éventuellement `position` (entier 0–20 000, ancienne position dans `records`). Les
champs supplémentaires de l’entrée et de la fiche sont conservés. La limite de
20 000 fiches par véhicule comprend les fiches actives et celles de la corbeille.
Les identifiants des fiches doivent être uniques entre les deux collections et
tous leurs liens de composants restent validés.

La corbeille est une extension facultative du format 2. Elle accompagne les
exports JSON, les fichiers liés et les versions Drive ; les lignes et documents
de ses fiches sont inclus dans l’inventaire de la sauvegarde. Les comparaisons
d’import distinguent les fiches actives de celles de la corbeille. Ces dernières
ne participent ni aux dépenses, ni aux graphiques, ni au suivi des composants.
La restauration conserve la fiche complète, son identifiant et ses relations.
Aucune date d’expiration n’entraîne sa suppression.

## Assurance mensuelle

`insurances` est une extension facultative du format 2. Son absence reste conservée
dans les anciens garages. Chaque contrat comporte les champs suivants :

| Champ | Type | Rôle |
| --- | --- | --- |
| `id` | identifiant | Unique dans les contrats du véhicule |
| `provider`, `reference` | chaînes facultatives | Assureur / intitulé et référence du contrat |
| `firstDate` | date 1900–2199 | Date exacte de la première échéance |
| `debitDay` | entier 1–31 | Jour des échéances suivantes, ramené au dernier jour des mois courts |
| `endDate` | date ou `null` | Dernière date d’échéance autorisée, incluse ; après `firstDate` ou égale |
| `tariffs` | tableau non vide, au plus 1 000 entrées | Historique des tarifs `{ "from": "AAAA-MM", "amount": "49.90" }` |
| `skippedPeriods` | tableau facultatif de mois uniques | Mois exclus après suppression définitive d’une fiche |
| `notes`, `content`, `documents` | formats habituels | Notes, contenu et documents intégrés du contrat |
| Autres propriétés | JSON | Conservées, y compris dans chaque tarif |

Chaque montant récurrent est une chaîne décimale positive ou nulle. Au moins un
tarif doit couvrir le mois de `firstDate`. Le tarif applicable est celui dont
`from` est le plus récent sans dépasser le mois concerné ; à mois égal, la dernière
entrée du tableau gagne. Les anciennes entrées restent conservées. Une modification
« ce prélèvement et les suivants » remplace également les changements déjà prévus
après ce mois, en ajoutant des tarifs de remplacement aux mois correspondants.

Les prélèvements échus deviennent des fiches habituelles `type: "insurance"`.
Leur objet `insurance` contient `contractId` (contrat du même véhicule), `period`
(`AAAA-MM`), et éventuellement les booléens `generated`, `overridden`, `autoStatus`.
Les champs supplémentaires de cet objet sont conservés. Un couple contrat/mois
ne peut apparaître qu’une fois, entre fiches actives et corbeille. Une fiche
d’assurance sans objet `insurance` reste un événement indépendant valide.

La date réelle peut différer du mois de cotisation ; les dépenses utilisent la
date réelle, l’échéancier utilise le mois de cotisation. Une correction ponctuelle
conserve le tarif récurrent et peut indiquer un remboursement négatif. Les notes,
documents, lignes et données complémentaires du prélèvement sont conservés lors
d’un changement de montant. Les fiches antérieures et celles de la corbeille ne
sont pas réécrites par un nouveau tarif ultérieur.

La génération s’effectue dans l’application après validation, jamais dans le
lecteur de sauvegarde. Elle utilise des identifiants déterministes et rattrape
les mois échus sans créer de doublon. Les échéances futures sont calculées à la
demande. Une correction explicite d’un mois futur crée une fiche `planned` ; avec
`generated: true` et `autoStatus` différent de `false`, elle devient `done` à sa
date si elle reste dans le calendrier du contrat. Un statut explicitement modifié
dans l’éditeur de fiche désactive cette conversion avec `autoStatus: false`.

Les fiches de la corbeille bloquent la génération de leur mois. Une suppression
définitive ajoute le mois à `skippedPeriods` avant de retirer la fiche et ses
documents. Les contrats et leurs documents participent aux exports complets,
aux versions Drive et à l’inventaire des documents avant import. L’assurance est
incluse dans les dépenses « Tous les événements » et ne sert pas de preuve de
présence ou de remplacement d’un composant.

## Composant suivi

| Champ | Type | Rôle |
| --- | --- | --- |
| `id`, `name` | chaînes | Identifiant et nom non vide |
| `group` | chaîne, vide possible | Ensemble, ou non classé |
| `intervalKm` | entier 1–1 000 000 ou `null` | Repère de distance, facultatif |
| `intervalMonths` | entier 1–1 200 ou `null` | Repère calendaire, facultatif |
| `description`, `notes`, `content` | chaînes facultatives | Informations conservées séparément |
| `documents` | tableau facultatif | Documents du composant |
| `spatial` | objet facultatif | Représentation générique et emplacement, sans modèle de voiture |

Un composant représente ce qui est suivi dans le véhicule. Ses achats, interventions
et prix historiques sont portés par les lignes des fiches, pas par un prix courant
unique. Une entrée source qui ne représente pas une pièce peut rester une ligne de
prestation, ou un élément complémentaire du garage. Un modèle vide peut être conservé
sans être présenté comme une pièce réelle, dans une propriété complémentaire `templates`.

### Disposition du véhicule

`vehicle.componentLayout` accepte `wheelCount` (entier de 2 à 12), `doorCount`
(entier de 1 à 8, portières latérales hors hayon) et `enginePosition` (`front`,
`center` ou `rear`). Les autres propriétés et leurs valeurs imbriquées sont
conservées. Les choix concernent la représentation des groupes de composants,
sans modifier leurs identifiants, leurs associations ou leurs repères d’entretien.

Sans réglage explicite, le schéma utilise quatre emplacements de roue, quatre
portières latérales et un compartiment moteur avant. Une position avant, centrale
ou arrière explicitement connue pour un moteur peut fournir la disposition du
compartiment moteur en l’absence de réglage. Ces valeurs d’affichage ne sont pas
ajoutées à la sauvegarde à sa lecture et ne confirment aucun équipement.

### Représentation des composants

`spatial` contient les propriétés facultatives suivantes. Les propriétés
supplémentaires, y compris leurs valeurs imbriquées, restent conservées.

| Champ | Valeurs | Rôle |
| --- | --- | --- |
| `kind` | `unknown`, `engine`, `battery`, `belt`, `braking`, `drum`, `disc`, `pads`, `tire`, `wheel`, `oilFilter`, `airFilter`, `cabinFilter`, `fuelFilter`, `oil`, `coolant`, `shock`, `exhaust`, `clutch`, `gearbox`, `steering`, `wiper`, `sparkPlug`, `door`, `hood`, `tailgate`, `bumper`, `mirror`, `headlight`, `rearLight`, `radiator`, `fuelTank` | Forme générique ; `braking` ne précise pas un disque ou un tambour |
| `zone` | `unknown`, `front`, `rear`, `cabin`, `engineBay`, `underbody` | Position explicitement renseignée ; `unknown` laisse l’affichage utiliser les emplacements schématiques du type, ou « À placer » si aucun n’est connu |
| `side` | `unknown`, `left`, `right`, `center` | Côté explicitement renseigné |
| `presenceOrigin` | `manual`, `record` | `record` : présence issue des fiches, confirmée uniquement par une source active non prévue et non future |

Sans objet `spatial`, une mention explicite dans le nom peut fournir une forme ou
une position à l’affichage. Une valeur `unknown` reste inchangée dans les données ;
un type reconnu peut recevoir un emplacement schématique sans confirmer sa position
réelle. Aucune disposition propre à une marque ou un modèle n’est supposée.
Un composant non reconnu conserve son nom et une forme générique. La propriété
supplémentaire `origin`, si présente sur le composant, reste une donnée source
ordinaire ; elle n’est pas utilisée comme indicateur de présence.

Les intitulés et libellés positifs d’anciennes fiches peuvent aussi produire des
composants dérivés pour l’affichage. Cette projection n’altère pas le JSON. Les
notes et corps de fiches ne sont pas analysés. Les négations, hypothèses, devis et
mentions de prévision ne créent pas d’équipement. Enregistrer un composant repéré
crée sa fiche et des liens d’observation vers les sources, sans supposer un
remplacement. Les composants déjà ajoutés manuellement restent représentés même
si aucune intervention ne les documente.

## Fiche d’historique

| Champ | Type | Rôle |
| --- | --- | --- |
| `id`, `title` | chaînes | Identifiant et intitulé non vide |
| `type` | chaîne facultative | Catégorie, par défaut `unclassified` |
| `status` | `done`, `planned`, `incomplete` | Enregistré, prévu ou à compléter ; défaut `done` |
| `date` | `AAAA-MM-JJ` ou `null` | Date réelle valide, facultative |
| `odometer` | entier 0–5 000 000 ou `null` | Kilométrage historique, facultatif |
| `partsAmount`, `laborAmount` | montant ou `null` | Ventilation globale utilisée si aucune ligne détaillée |
| `totalAmount` | montant ou `null` | Total du justificatif ; fait autorité s’il est renseigné |
| `componentIds` | tableau d’identifiants | Composants remplacés ou renouvelés, sans doublon |
| `observedComponentIds` | tableau facultatif d’identifiants | Composants observés ou contrôlés, sans réinitialiser le suivi de remplacement |
| `lines` | tableau facultatif | Lignes détaillées, au plus 10 000 par fiche |
| `notes`, `content` | chaînes facultatives | Commentaires et corps de fiche |
| `documents` | tableau facultatif | Justificatifs, factures, photos, etc. |
| `fuel` | objet facultatif | Quantité et indication de plein complet pour un événement carburant |
| `tripComputer` | objet facultatif | Mesures de bord, période et choix des sources |
| `insurance` | objet facultatif | Contrat et mois d’un prélèvement d’assurance récurrent |

Les identifiants de `observedComponentIds` doivent désigner des composants du même
véhicule et ne pas être dupliqués dans le tableau. Les observations sont conservées
dans les sauvegardes, y compris pour les fiches de la corbeille. L’historique d’un
composant réunit observations, remplacements et lignes associées ; seuls les
remplacements explicites réinitialisent ses repères. Les propositions visibles
dans l’éditeur d’intervention peuvent créer un composant et son lien dans la même
transaction d’enregistrement.

### Relevé de bord

Une fiche carburant ou kilométrique peut conserver un objet `tripComputer`.
La date et le compteur de la fiche correspondent à la fin de la période.
L’absence de cet objet conserve les calculs historiques. En cas de fusion,
la période, les mesures et leurs sources forment un seul choix.

| Champ | Valeurs |
|---|---|
| `period` | `tank` depuis le plein complet précédent, `day` journée, `week` sept jours, `custom` dates personnalisées |
| `startDate` | Date ISO obligatoire pour `custom`, sinon `null` |
| `startOdometer` | Compteur de départ facultatif en km entiers ou `null` |
| `consumption`, `distance`, `consumed`, `speed`, `coasting` | Chaînes décimales non négatives respectivement en L/100 km, km, L, km/h et km sans consommation. Une valeur inconnue reste `null` |
| `distanceSource`, `consumedSource`, `consumptionSource` | `reference` pour le calcul automatique, `dashboard` pour la mesure de bord. `consumptionSource` accepte aussi `station` pour conserver le rapport des litres ajoutés à la distance mesurée au compteur ou, à défaut, à celle du tableau de bord |
| `preferInterpolation` | Booléen facultatif. Seul un choix explicite de la distance interpolée ajoute `true`. Il ne s’applique que si un compteur manque et que l’interpolation est possible |

Les contrôles, écarts, valeurs déduites et cumuls sont recalculés à la lecture.
Les préférences ne réécrivent ni les compteurs d’origine ni les achats.

### Événement carburant

Le véhicule peut porter `fuelTankCapacity`, chaîne décimale positive (au plus
10 000 L), `null` ou absente : c’est sa capacité **théorique** facultative. Cette
propriété additive ne change pas la version 2 du format. Les anciennes sauvegardes
restent inchangées à la lecture ; une valeur absente n’est pas ajoutée.
La capacité retenue pour l’estimation est recalculée comme le maximum entre cette
valeur et le plus gros ajout actif daté, hors fiches prévues ou futures. Ni ce
maximum ni les valeurs du stock ou les estimations ne sont enregistrés. Modifier
ou retirer un achat peut donc réduire la référence et recalcule l’historique,
sans remplacer la capacité théorique saisie.

Une fiche `type: "fuel"` utilise la date, le compteur, le total du justificatif,
les documents et les autres champs habituels. Son objet facultatif `fuel` contient :

| Champ | Type | Rôle |
| --- | --- | --- |
| `litres` | chaîne décimale positive ou `null` | Quantité ajoutée, au plus 10 000 L ; toutes les décimales sont conservées |
| `fullTank` | booléen ou `null` | `true` : réservoir rempli ; `false` : ajout partiel ; `null` : inconnu |
| Autres propriétés | JSON | Informations de station, provenance ou autres données complémentaires |

Un objet absent ou des champs absents ne supposent aucune quantité ni plein
complet. Une fiche carburant ancienne reste lisible sans cet objet. Les données
carburant sont également validées et conservées dans les fiches de la corbeille.
`totalAmount` reste le montant payé faisant autorité ; les litres ne sont pas
additionnés aux montants. Le carburant entre dans le périmètre de dépenses
« Tous les événements », séparément des interventions.

La consommation est calculée entre deux pleins complets : les litres ajoutés
après le premier plein, ajouts partiels inclus, jusqu’au plein final sont divisés
par les kilomètres entre les deux pleins, puis multipliés par 100. Une quantité
manquante empêche le calcul à la station. Une mesure de bord couvrant le cycle
peut fournir la consommation si sa distance est connue. Le plein suivant peut servir de
nouveau départ. Un événement carburant sans date empêche de situer les ajouts et
laisse la consommation inconnue. Aucun résultat ne doit être déduit d’une simple
quantité partielle ou d’une capacité de réservoir supposée.

Le **coût carburant estimé au km** valorise les litres consommés au prix moyen
pondéré du stock avant consommation, puis le mélange avec l’achat suivant. Au
premier plein complet, le stock préexistant reçoit le prix au litre de ce premier
achat ; sans prix connu sur ce plein, le stock reste inconnu. Aucun prix futur
n’est utilisé rétroactivement. Pour les ajouts partiels d’un cycle complet, les
litres consommés sont répartis entre les ajouts proportionnellement aux distances
admissibles (compteurs ou interpolation), puis chaque achat modifie le mélange.
Une répartition impossible (stock négatif ou supérieur à la capacité), un prix
nécessaire inconnu ou une distance intermédiaire inexploitable rend ce coût
indisponible, sans supprimer la consommation calculable. Un stock de prix inconnu
reste inconnu jusqu’à son épuisement ; un remplacement complet peut rétablir le
prix pour les cycles suivants. Le prix du plein final ne valorise pas les litres
consommés avant cet achat.

Les coûts estimés sont rattachés au mois du plein final. Leur moyenne est la somme
des coûts estimés divisée par les distances des seuls cycles valorisables ; les
cycles exclus sont comptés séparément. Le filtre de période conserve tout
l’historique antérieur pour reconstruire le stock. Ces valeurs restent des
estimations : elles supposent que chaque achat a été enregistré, un réservoir
homogène, et une consommation constante par kilomètre entre les pleins complets.

Si les deux pleins portent leur compteur, la distance du cycle est leur différence.
Sinon, la distance de bord qui couvre ce cycle est prioritaire. Seul un relevé
`tank` au plein complet final, avec un compteur saisi, permet de déduire par
soustraction le compteur manquant du plein complet précédent. Si la chronologie
est cohérente, le journal et les graphiques peuvent utiliser cette estimation.
Elle ne sert jamais à déduire un second compteur ni à vérifier la
mesure de bord dont elle provient. Si la distance reste inconnue, Garapp peut
interpoler entre des relevés datés valides, sans extrapolation temporelle.
Ces estimations restent des résultats de lecture, sans ajout de compteur au
JSON. Les agrégats qui dépendent d’une distance estimée sont signalés par **≈**.

Le prix moyen mensuel au litre est la somme des montants complets connus divisée par
la somme des litres des mêmes achats. Les montants inconnus ou négatifs et les achats
sans litres sont exclus de cette moyenne ; un montant nul connu reste utilisable.
Ce prix ne dépend ni des compteurs ni du caractère complet d'un plein. Comme les
autres statistiques, il est recalculé et n'ajoute aucun champ à la sauvegarde.

Les achats mensuels suivent leur date. Les cycles sont rattachés au mois du plein
final et les distances observées au mois du relevé final. Il ne s’agit pas d’une
répartition estimée par jour ; un intervalle peut commencer dans un autre mois.
Des relevés aux limites de mois sont nécessaires pour un bilan calendaire complet.

Catégories reconnues : `revision`, `entretien`, `reparation`, `controle`, `acquisition`,
`registration`, `plan`, `reading`, `fuel`, `insurance`, `other`, `unclassified`. Une autre chaîne de catégorie
est conservée et accessible dans les filtres et le formulaire d’édition.

Les types `acquisition`, `registration`, `plan`, `reading`, `fuel` et `insurance` sont exclus du périmètre
« Interventions » des dépenses. Le périmètre « Tous les événements » les inclut.
Les fiches `planned` sont exclues des dépenses et ne démarrent aucun suivi d’entretien.
Les fiches non datées sont accessibles avec la période « Sans date » ou « Tout l’historique ».

## Ligne détaillée

| Champ | Type | Rôle |
| --- | --- | --- |
| `id`, `label` | chaînes | Identifiant de ligne et libellé non vide |
| `kind` | catégorie ci-dessous | Nature financière, défaut `unclassified` |
| `amount` | montant ou `null` | Total TTC de la ligne, avec sa précision d’origine |
| `componentIds` | tableau facultatif d’identifiants uniques | Composants couverts par cette ligne, tous présents dans le véhicule |
| `componentId` | identifiant ou `null` | Ancien lien simple ; les lignes éditées y conservent le premier composant de `componentIds` |
| `effect` | action ci-dessous | Effet sur le suivi, défaut `none` |
| `description`, `notes`, `content` | chaînes facultatives | Description, commentaires, corps de fiche source |
| `documents` | tableau facultatif | Documents propres à cette ligne |

`kind` : `part`, `labor`, `service`, `bundle`, `fee`, `other`, `unclassified`.

`effect` : `none`, `replace`, `inspect`, `service`. `replace` exige au moins un composant.
L’action s’applique à tous les composants de la ligne. Un contrôle peut être associé
à plusieurs pièces sans réinitialiser leur dernier remplacement.
Le champ `componentIds` de la fiche sert uniquement aux autres remplacements ; répéter
le même lien sur une ligne n’entraîne pas de double compte financier.

Une ancienne ligne avec seulement `componentId` reste valide et garde sa forme à
la lecture. Si les deux champs figurent dans une sauvegarde, leurs liens sont réunis
sans doublon afin de ne perdre aucune association. L’éditeur enregistre ensuite la
liste complète dans `componentIds` et synchronise l’ancien lien simple avec son premier
élément, ou `null` si la liste est vide. Les champs et documents complémentaires de
la ligne restent conservés. Les anciennes versions de l’interface n’affichent que
le lien simple ; utiliser une version à jour pour modifier les lignes groupées.

Les quantités, prix unitaires, références, informations d’assurance et ventilations
supplémentaires peuvent être conservés comme champs additionnels. `amount` reste le
total de la ligne : aucune multiplication implicite par une quantité n’est effectuée.
Les forfaits ne sont pas ventilés artificiellement entre pièces et main-d’œuvre,
ni entre leurs composants. Une ligne couvrant plusieurs composants est comptée une seule fois.

## Montants et totaux

Un montant est une **chaîne décimale en euros**, avec un point, ou `null` : `"12.345"`,
`"0"`, `"-5.50"`, `null`. Au plus 12 chiffres avant et 18 après le point. Pas de notation
scientifique ni de symbole monétaire. Les montants négatifs représentent notamment
les remises et remboursements.

Les additions utilisent des décimales exactes. Les écrans de synthèse arrondissent
le résultat aux centimes, à la moitié en s’éloignant de zéro. Le détail de chaque ligne
conserve et affiche le montant source exact.

Ordre de calcul du total d’une fiche :

1. `totalAmount`, s’il est renseigné ;
2. somme des lignes si toutes ont un montant connu ;
3. somme de `partsAmount` et `laborAmount` si aucune ligne n’existe et si les deux montants sont connus ;
4. sinon : total inconnu, accompagné du sous-total des montants connus.

Les lignes et la ventilation globale ne sont jamais additionnées ensemble.
Un total documentaire peut différer du détail, notamment à cause d’un arrondi de facture.

## Document autonome

Le même objet peut figurer dans `documents` du garage, d’un véhicule, d’un composant,
d’une fiche ou d’une ligne.

| Champ | Type | Rôle |
| --- | --- | --- |
| `id` | chaîne | Identifiant unique dans la collection de documents de son propriétaire |
| `name` | chaîne | Nom de fichier original non vide |
| `mimeType` | chaîne | Par exemple `application/pdf` ou `image/jpeg` |
| `dataUrl` | chaîne | `data:<mimeType>;base64,<contenu complet>` |
| `size` | entier facultatif | Taille binaire décodée ; vérifiée si présente, calculée sinon |
| `description` | chaîne facultative | Légende ou description du document |
| Autres propriétés | JSON | Provenance et métadonnées conservées |

Le document original doit être téléchargé par le producteur de la sauvegarde et
son contenu encodé en base64. **Un lien de téléchargement temporaire ne remplace
pas le fichier.** Garapp ne télécharge pas les documents depuis leurs liens externes.
La synchronisation Drive transporte les documents déjà intégrés au JSON.
Les liens utiles peuvent être conservés en supplément pour la traçabilité.

Un document ne peut dépasser 64 Mio. Le fichier JSON importé est limité à 512 Mio,
base64 inclus. Les fichiers binaires restent intégrés au JSON exporté et sont
stockés dans IndexedDB. Les clés restent propres au chemin publié, donc `main`
et `dev` ont des garages distincts. Une erreur de quota laisse la copie ouverte
exportable et affiche l’échec ; elle n’est pas annoncée comme un enregistrement réussi.

## Comparaison et fusion de sauvegardes

La comparaison et la fusion ne changent pas le format portable : le résultat reste
un garage valide de version 2. La comparaison ne présente que les différences ; les
champs identiques et la sélection locale du véhicule ne demandent aucun choix.

- Les collections connues sont rapprochées par identifiant stable, dans leur contexte
  parent : véhicules, composants, fiches, lignes, documents et contrats d'assurance.
  Les noms ne sont pas utilisés pour dédupliquer des éléments distincts.
- Un élément ou champ présent dans une seule copie est conservé par défaut. L'absence
  dans l'autre copie n'est pas assimilée à une suppression ; une exclusion reste un
  choix explicite soumis à la validation des relations.
- Les champs communs différents exigent un choix explicite entre les deux valeurs.
  Les objets complémentaires sont comparés par propriété ; les tableaux sans règle
  d'identification connue sont choisis comme un tout, sans concaténation implicite.
- Les fiches actives et celles de la corbeille sont rapprochées ensemble par identifiant.
  Leur classement est résolu explicitement si nécessaire. Une fiche ne peut pas
  figurer simultanément dans les deux collections.
- L'exclusion explicite d'une échéance d'assurance ajoute son mois aux `skippedPeriods`
  du contrat conservé, sauf si une autre fiche active ou à la corbeille couvre déjà
  ce contrat et ce mois. Cela évite sa recréation lors du rattrapage des échéances.
  Choisir explicitement `status: "planned"` pour une échéance générée fixe
  `insurance.autoStatus: false` ; un choix explicite contraire de `autoStatus: true`
  est refusé avant application.
- Un document modifié est choisi comme un tout, métadonnées et données incluses,
  pour ne pas produire un assemblage incohérent. Les octets ne sont ni recompressés
  ni réencodés pendant la fusion. Les montants conservent leurs chaînes exactes.
- Le résultat est validé avec les mêmes règles que tout import : identifiants uniques,
  références existantes, documents valides et conservation des champs supplémentaires.
  Un conflit non résolu ou un lien invalide empêche l'application de la fusion.

Pour un fichier JSON, les deux sources sont archivées localement avant l'enregistrement
du résultat. Le lien au fichier précédent est détaché et le fichier reçu n'est pas
lié automatiquement après fusion. Sur Drive, les sources restent des révisions
immuables ; le résultat est une nouvelle révision reliée à la version sélectionnée
et à l'archive de la copie locale. Les autres branches concurrentes restent distinctes
et doivent être comparées séparément. Une comparaison devenue obsolète doit être
reprise avant confirmation. Aucun de ces mécanismes ne déduit une suppression ou une fusion automatique à partir d'un ancêtre
commun supposé.

## Contrôle avant livraison d’une sauvegarde

- Comparer les nombres d’entrées, de lignes et de documents avec la source.
- Vérifier chaque relation par identifiant, y compris les noms répétés.
- Comparer les montants exacts et distinguer une valeur absente de zéro.
- Conserver tous les commentaires, corps de fiches et informations non classées.
- Vérifier le contenu binaire des documents, pas seulement leur nom ou leur URL.
- Valider le JSON avec `parseGarage`, puis vérifier qu’un second passage conserve
  le résultat intégral : `parseGarage(JSON.stringify(parseGarage(json)))`.

Le téléchargement d'une copie précédente est demandé avant le remplacement du garage
dans l'interface ; le navigateur ne confirme pas sa conservation sur disque. Une copie
de récupération locale doit également être enregistrée avant le remplacement. Le
garage affiché ne change qu'après confirmation de la nouvelle écriture locale. Les copies
ont un nom unique horodaté et les copies précédant un import portent `avant-import`.
La liaison facultative à un fichier et le suivi des exports restent propres au navigateur
et au chemin publié : ils n’ajoutent aucun champ au JSON portable. Le fichier lié est
vérifié avant écriture et relu après écriture ; un changement externe détecté suspend
sa mise à jour. Une fusion guidée peut réunir plusieurs copies selon les règles
décrites plus haut ; les fichiers sources ne sont jamais écrasés par cette opération.
Les archives locales de récupération sont distinctes du JSON portable. Avant la
première écriture d'un garage dont la lecture a ajouté des valeurs par défaut ou
migré la version, le contenu antérieur est archivé. IndexedDB enregistre cette
archive et le remplacement dans la même transaction ; le repli localStorage exige
la réussite de l'archive avant toute écriture du garage. Un échec bloque le remplacement.
Le panneau de récupération exporte le JSON conservé sans le faire passer par le
lecteur courant. Aucun nettoyage automatique de ces archives n'est effectué.
Lorsqu'un garage enregistré est illisible ou d'une version non prise en charge,
l'interface permet également d'exporter la copie primaire telle qu'elle est stockée,
sans la remplacer par un garage vide ni la normaliser.

La CI vérifie des exports historiques fictifs figés : version 1, première version 2
et version 2 avec les extensions actuelles. Elle contrôle les documents binaires,
les montants exacts, les champs complémentaires et la stabilité des aller-retours.
Un nouveau format exige de nouveaux cas ; les anciennes fixtures doivent rester
inchangées pour continuer à détecter les régressions.

Les sauvegardes personnelles restent privées et ne doivent pas être ajoutées aux
exemples ou au dépôt public.
