# Actualisation de la base des médicaments vétérinaires (ANSES) dans Grist

Le serveur de l'ANSES (`pro.anses.fr`) ne renvoie pas d'en-tête CORS : un widget Grist ne peut donc pas
télécharger le fichier directement. Ce dépôt contourne le problème :

1. **GitHub Actions** télécharge chaque nuit le fichier publié sur data.gouv.fr
   (`amm-vet-fr-v2.xls`) et le publie sur **GitHub Pages**, qui autorise les requêtes CORS.
2. Le **widget**, publié sur le même site, lit cette copie et met à jour les tables du document Grist.

## Organisation du code

| Fichier | Rôle |
|---|---|
| `site/index.html` | Page du widget : structure et styles |
| `site/js/widget.js` | Interface : téléchargement, analyse, application, journal |
| `site/js/xlsx-worker.js` | Lecture du classeur hors du fil principal (préchargeur animé, page réactive) |
| `site/js/refresher.js` | Moteur (sans DOM) : correspondances onglets/colonnes, conversions, écriture par lots |
| `tests/*.test.js` | Tests du moteur avec une fausse API Grist (`npm install && npm test`) |
| `.github/workflows/miroir-anses.yml` | Copie nocturne du fichier ANSES et publication sur GitHub Pages |

| Ressource | URL |
|---|---|
| Widget | `https://dlafon31.github.io/anses-medvet/` |
| Copie du fichier | `https://dlafon31.github.io/anses-medvet/data/amm-vet-fr.xls` |
| Métadonnées | `https://dlafon31.github.io/anses-medvet/data/meta.json` |

## Mise en place

1. Créer le dépôt `anses-medvet` (public) et y pousser ces fichiers.
2. *Settings → Pages → Build and deployment → Source* : **GitHub Actions**.
3. *Actions → Miroir du fichier ANSES → Run workflow* pour la première publication.
4. Dans Grist : widget **Personnalisé** → URL `https://dlafon31.github.io/anses-medvet/`,
   accès **complet** au document.

## Utilisation

**1. Télécharger et analyser** → contrôler le récapitulatif → **2. Appliquer les modifications**.
`Medicaments` est mise à jour par `Num_Ident` (identifiants de ligne stables) ; les autres tables
sont remplacées uniquement si leur contenu a changé. Le bouton *Importer un fichier Excel…* reste
disponible si la copie est indisponible.

## Tables de paramétrage dans le document Grist

- **Admin** (colonnes `Table`, `Onglet`) : onglet du fichier qui alimente chaque table.
- **Admin_Colonnes** (colonnes `Table`, `Colonne`, `Entete`) : en-têtes Excel qui diffèrent du
  libellé de la colonne Grist (ex. `Medicaments.Num_Ident` ← « N° d'identification »).

Garde-fou : une table n'est jamais réécrite si sa colonne clé (utilisée par les références) ou
l'une de ses colonnes de référence n'est pas trouvée dans l'onglet.
L'inventaire des onglets et en-têtes du fichier est publié dans `data/inventaire.json`.

---

# Actualisation de la base des médicaments humains (BDPM – ANSM) dans Grist

Même principe pour le document « Base des médicaments humains (ANSM) » : le site de la base de
données publique des médicaments n'autorise pas non plus les requêtes CORS. Le même workflow
copie chaque nuit les fichiers texte de la page
<https://base-donnees-publique.medicaments.gouv.fr/telechargement> et les publie sous `ansm/`.

| Fichier | Rôle |
|---|---|
| `site/ansm/index.html`, `site/ansm/js/widget.js` | Interface du widget |
| `site/ansm/js/bdpm.js` | Moteur (sans DOM) : décodage, découpage, conversions, comparaison, écriture par lots |
| `scripts/miroir_bdpm.py` | Copie des fichiers et relevé des dates (appelé par le workflow) |
| `tests/ansm-bdpm.test.js` | Tests du moteur avec une fausse API Grist |

| Ressource | URL |
|---|---|
| Widget | `https://dlafon31.github.io/anses-medvet/ansm/` |
| Copie des fichiers | `https://dlafon31.github.io/anses-medvet/ansm/data/<Fichier>` |
| Métadonnées | `https://dlafon31.github.io/anses-medvet/ansm/data/meta.json` |

`meta.json` contient la date de mise à jour de la base lue dans le bandeau `div.fr-header__tools`
(« Dernière mise à jour le jj/mm/aaaa »), la date et la taille annoncées de chaque fichier, leur
empreinte SHA-256 et les éventuelles erreurs. Si un fichier ne peut pas être téléchargé, la copie
de la veille est conservée ; l'échec de cette étape n'empêche pas la publication de la partie ANSES.

## Mise en place dans Grist

Widget **Personnalisé** → URL `https://dlafon31.github.io/anses-medvet/ansm/`, accès **complet**.

## Fonctionnement

- **Admin** (colonnes `Table`, `Fichier`, `URL`) : fichier qui alimente chaque table. Le nom est pris
  dans `Fichier`, à défaut dans la fin de l'`URL`.
- Les fichiers n'ont pas d'en-tête : les **colonnes de données** (non formules) de chaque table sont
  associées aux champs **par position**, dans l'ordre des colonnes de la table brute. Les colonnes
  formules (références, recherches) sont ignorées.
- Encodage détecté fichier par fichier (UTF-8, sinon Windows-1252) ; lignes vides ignorées.
- Conversions : dates `jj/mm/aaaa` ; nombres `24,34`, `1,466,29` (milliers séparés par des
  virgules), `65 %` → 0,65 ; le texte est conservé tel quel.
- Comparaison : mise à jour par clé quand l'une des 3 premières colonnes est unique (ex. `Code_CIS`,
  `Code_CIP7`), sinon comparaison ligne à ligne ; les lignes identiques ne sont jamais réécrites.
- **Garde-fous** : une table n'est pas modifiée si le nombre de champs du fichier ne correspond pas au
  nombre de colonnes de données, si plus de 1 % des lignes sont irrégulières, ou si le fichier contient
  moins de la moitié des lignes de la table (fichier tronqué).
- `Date_Export_BDD.Date_Export` reçoit la date de mise à jour de la base (non modifiée si une table a
  été bloquée).
- Les conditions de prescription nouvelles de `CIS_CPD_bdpm` sont ajoutées à `Ref_CPD`
  (`Prescription_restreinte` à renseigner à la main) et listées dans le journal.

Repli : **Importer des fichiers .txt…** (sélection multiple) après téléchargement manuel depuis la
page de la BDPM ; la date de mise à jour de la base est alors demandée.
