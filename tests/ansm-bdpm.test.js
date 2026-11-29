// Tests du moteur BDPM (ANSM) avec une fausse API Grist en mémoire
const B = require('../site/ansm/js/bdpm.js');
const assert = require('assert');

function makeDoc() {
  const tables = [[1, 'Admin'], [2, 'CIS_bdpm'], [3, 'CIS_CIP_bdpm'], [4, 'CIS_CPD_bdpm'], [5, 'Ref_CPD'], [6, 'Date_Export_BDD'], [7, 'HAS_LiensPageCT_bdpm']];
  const cols = [ // id, parent, colId, type, isFormula, pos
    [1, 1, 'Table', 'Text', 0, 1], [2, 1, 'Fichier', 'Text', 0, 2], [3, 1, 'URL', 'Text', 0, 3],
    [10, 2, 'Code_CIS', 'Text', 0, 10], [11, 2, 'Denomination', 'Text', 0, 11], [12, 2, 'Date_AMM', 'Date', 0, 12],
    [13, 2, 'Titulaire', 'Text', 0, 13], [14, 2, 'Calcul', 'Any', 1, 5], // formule placée avant : ignorée
    [20, 3, 'Code_CIS', 'Text', 0, 20], [21, 3, 'Code_CIP7', 'Numeric', 0, 21], [22, 3, 'Taux', 'Numeric', 0, 22],
    [23, 3, 'Prix', 'Numeric', 0, 23], [24, 3, 'Indication', 'Text', 0, 24], [25, 3, 'Ref_CIS_bdpm', 'Ref:CIS_bdpm', 1, 25],
    [30, 4, 'Code_CIS', 'Text', 0, 30], [31, 4, 'Condition_prescription_delivrance', 'Text', 0, 31],
    [40, 5, 'Condition_prescription_delivrance', 'Text', 0, 40], [41, 5, 'Prescription_restreinte', 'Bool', 0, 41],
    [50, 6, 'Date_Export', 'DateTime:Europe/Paris', 0, 50],
    [60, 7, 'Code_dossier_HAS', 'Text', 0, 60], [61, 7, 'Lien', 'Text', 0, 61],
  ];
  const data = {
    Admin: {
      1: { Table: 'CIS_bdpm', Fichier: 'CIS_bdpm.txt', URL: 'https://x/download/file/CIS_bdpm.txt' },
      2: { Table: 'CIS_CIP_bdpm', Fichier: '', URL: 'https://x/download/file/CIS_CIP_bdpm.txt' },
      3: { Table: 'CIS_CPD_bdpm', Fichier: 'CIS_CPD_bdpm.txt', URL: '' },
      4: { Table: 'HAS_LiensPageCT_bdpm', Fichier: 'HAS_LiensPageCT_bdpm.txt', URL: '' },
      5: { Table: 'Inconnue', Fichier: 'X.txt', URL: '' },
    },
    CIS_bdpm: {
      1: { Code_CIS: '111', Denomination: 'ANCIEN', Date_AMM: 0, Titulaire: ' LABO' },
      2: { Code_CIS: '222', Denomination: 'STABLE', Date_AMM: Date.UTC(1997, 6, 7) / 1000, Titulaire: ' LABO' },
      3: { Code_CIS: '333', Denomination: 'RETIRÉ', Date_AMM: null, Titulaire: '' },
    },
    CIS_CIP_bdpm: { 1: { Code_CIS: '222', Code_CIP7: 4949729, Taux: 1, Prix: 24.34, Indication: '' } },
    CIS_CPD_bdpm: { 1: { Code_CIS: '222', Condition_prescription_delivrance: 'liste I' },
                    2: { Code_CIS: '222', Condition_prescription_delivrance: 'liste I' },
                    3: { Code_CIS: '333', Condition_prescription_delivrance: 'liste II' } },
    Ref_CPD: { 1: { Condition_prescription_delivrance: 'liste I', Prescription_restreinte: false } },
    Date_Export_BDD: { 1: { Date_Export: 1000 } },
    HAS_LiensPageCT_bdpm: { 1: { Code_dossier_HAS: 'CT-1', Lien: 'a' }, 2: { Code_dossier_HAS: 'CT-1', Lien: 'a' } },
  };
  const next = {}; Object.keys(data).forEach((t) => { next[t] = 100; });
  const actions = [];
  const colsOf = (t) => cols.filter((c) => c[1] === tables.find((x) => x[1] === t)[0]);
  const docApi = {
    async fetchTable(t) {
      if (t === '_grist_Tables') return { id: tables.map((x) => x[0]), tableId: tables.map((x) => x[1]), summarySourceTable: tables.map(() => 0) };
      if (t === '_grist_Tables_column') {
        return { id: cols.map((c) => c[0]), parentId: cols.map((c) => c[1]), colId: cols.map((c) => c[2]), label: cols.map((c) => c[2]),
          type: cols.map((c) => c[3]), isFormula: cols.map((c) => c[4]), parentPos: cols.map((c) => c[5]) };
      }
      if (!data[t]) throw new Error('Table inconnue ' + t);
      const ids = Object.keys(data[t]).map(Number);
      const o = { id: ids };
      colsOf(t).forEach((c) => { o[c[2]] = ids.map((i) => data[t][i][c[2]] ?? null); });
      return o;
    },
    async applyUserActions(acts) {
      for (const [kind, t, ids, v] of acts) {
        actions.push([kind, t, Array.isArray(ids) ? ids.length : 1]);
        if (kind === 'BulkRemoveRecord') ids.forEach((i) => delete data[t][i]);
        else if (kind === 'BulkAddRecord') ids.forEach((_, n) => { const id = next[t]++; data[t][id] = {}; for (const c in v) data[t][id][c] = v[c][n]; });
        else if (kind === 'BulkUpdateRecord') ids.forEach((id, n) => { for (const c in v) data[t][id][c] = v[c][n]; });
        else if (kind === 'UpdateRecord') Object.assign(data[t][ids], v);
        else if (kind === 'AddRecord') data[t][next[t]++] = v;
      }
    },
  };
  return { docApi, data, actions };
}

const cp1252 = (s) => Uint8Array.from([...s].map((ch) => ({ 'é': 0xE9, 'è': 0xE8, '’': 0x92, 'É': 0xC9 }[ch] ?? ch.charCodeAt(0))));
const utf8 = (s) => new TextEncoder().encode(s);

(async () => {
  let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

  // Unitaires
  ok(B.toNumber('24,34') === 24.34, 'virgule décimale');
  ok(B.toNumber('1,466,29') === 1466.29, 'milliers séparés par des virgules');
  ok(B.toNumber('65%') === 0.65 && B.toNumber('15 %') === 0.15 && B.toNumber('100%') === 1, 'pourcentages');
  ok(B.toNumber('05319') === 5319, 'zéro initial');
  ok(B.toNumber('') === null && B.toNumber('abc') === undefined, 'vide / illisible');
  ok(JSON.stringify(B.dateParts('07/07/1997')) === '[1997,6,7,0,0,0]', 'date jj/mm/aaaa');
  ok(JSON.stringify(B.dateParts('20261007')) === '[2026,9,7,0,0,0]', 'date aaaammjj');
  ok(B.decodeBytes(cp1252('pommade cutanée')).text === 'pommade cutanée', 'Windows-1252');
  ok(B.decodeBytes(cp1252('l’enfant')).text === 'l’enfant', 'apostrophe typographique Windows-1252');
  ok(B.decodeBytes(utf8('comprimé(s)')).encoding === 'UTF-8', 'UTF-8');
  const p = B.parseTsv('a\tb\r\n\r\r\nc\td\r\n');
  ok(p.rows.length === 2 && p.rows[1][1] === 'd' && p.blank === 1, 'lignes « \\r » isolées ignorées');
  ok(B.fileKey('https://x/download/file/CIS_bdpm.txt') === 'cis_bdpm.txt', 'nom de fichier depuis URL');

  // Actualisation complète
  const { docApi, data, actions } = makeDoc();
  const files = new Map([
    ['cis_bdpm.txt', { bytes: cp1252('222\tSTABLE\t07/07/1997\t LABO\r\n111\tNOUVEAU NOM\t12/03/1998\t LABO\r\n444\tAJOUTÉ\t\t AUTRE\r\n') }],
    ['cis_cip_bdpm.txt', { bytes: utf8('222\t4949729\t100%\t24,34\t\n222\t4949770\t65 %\t1,466,29\t\n') }],
    ['cis_cpd_bdpm.txt', { bytes: cp1252('222\tliste I\r\n\r\r\n222\tliste I\r\n444\tréservé à l’usage hospitalier\r\n') }],
    ['has_lienspagect_bdpm.txt', { bytes: utf8('CT-1\ta\r\nCT-1\ta\r\n') }],
    ['cis_mitm.txt', { bytes: utf8('x') }],
  ]);
  const logs = [];
  const dry = await B.refresh({ docApi, files, dryRun: true, exportDate: '03/11/2026', log: (m, c) => logs.push([c, m]) });
  ok(actions.length === 0, 'simulation : aucune écriture');
  const t = (rep, id) => rep.tables.find((x) => x.tableId === id);
  ok(t(dry, 'CIS_bdpm').mode.startsWith('mise à jour par clé (Code_CIS)'), 'clé Code_CIS');
  ok(t(dry, 'CIS_bdpm').added === 1 && t(dry, 'CIS_bdpm').updated === 1 && t(dry, 'CIS_bdpm').removed === 1, 'CIS_bdpm : 1/1/1');
  ok(t(dry, 'CIS_CIP_bdpm').mode.includes('Code_CIP7') && t(dry, 'CIS_CIP_bdpm').added === 1 && t(dry, 'CIS_CIP_bdpm').updated === 0, 'CIP : clé CIP7, ligne inchangée');
  ok(t(dry, 'CIS_CPD_bdpm').mode.startsWith('comparaison') && t(dry, 'CIS_CPD_bdpm').added === 1 && t(dry, 'CIS_CPD_bdpm').removed === 1, 'CPD : multiensemble');
  ok(t(dry, 'HAS_LiensPageCT_bdpm').mode.endsWith('inchangée'), 'doublons identiques : inchangée');
  ok(dry.refCpd.length === 1 && dry.refCpd[0] === 'réservé à l’usage hospitalier', 'nouvelle condition détectée');
  ok(dry.extraFiles.includes('cis_mitm.txt'), 'fichier non déclaré signalé');
  ok(dry.exportDate.changed && dry.exportDate.value === Date.UTC(2026, 10, 2, 23) / 1000, 'date d\'export (minuit à Paris)');
  ok(logs.some(([c, m]) => c === 'warn' && m.includes('Inconnue')), 'table Admin inconnue signalée');

  await B.refresh({ docApi, files, dryRun: false, exportDate: '03/11/2026' });
  ok(data.CIS_bdpm[1].Denomination === 'NOUVEAU NOM' && !data.CIS_bdpm[3] && data.CIS_bdpm[2].Titulaire === ' LABO', 'écriture CIS_bdpm, id stables, espace conservé');
  ok(Object.values(data.CIS_bdpm).some((r) => r.Denomination === 'AJOUTÉ' && r.Date_AMM === null), 'ajout avec date vide');
  ok(Object.values(data.CIS_CIP_bdpm).some((r) => r.Prix === 1466.29 && r.Taux === 0.65), 'prix et taux convertis');
  ok(Object.values(data.Ref_CPD).length === 2, 'Ref_CPD complétée');
  ok(data.Date_Export_BDD[1].Date_Export === Date.UTC(2026, 10, 2, 23) / 1000, 'Date_Export écrite');
  ok(data.CIS_CPD_bdpm[1] && data.CIS_CPD_bdpm[2] && !data.CIS_CPD_bdpm[3], 'lignes identiques conservées');

  // Idempotence
  actions.length = 0;
  const again = await B.refresh({ docApi, files, dryRun: false, exportDate: '03/11/2026' });
  ok(actions.length === 0 && again.tables.filter((x) => !x.errors.length).every((x) => x.mode.endsWith('inchangée')), 'seconde passe : rien à écrire');

  // Garde-fous
  const g = makeDoc();
  const bad = new Map([
    ['cis_bdpm.txt', { bytes: utf8('222\tSTABLE\t07/07/1997\n') }], // 3 champs au lieu de 4
    ['cis_cip_bdpm.txt', { bytes: utf8('') }],
  ]);
  const rb = await B.refresh({ docApi: g.docApi, files: bad, dryRun: false, exportDate: '03/11/2026' });
  ok(t(rb, 'CIS_bdpm').blocked && t(rb, 'CIS_bdpm').errors[0].includes('structure'), 'structure modifiée : bloquée');
  ok(t(rb, 'CIS_CIP_bdpm').blocked, 'fichier vide : bloqué');
  ok(rb.missingFiles.includes('CIS_CPD_bdpm.txt'), 'fichier manquant signalé');
  ok(g.data.CIS_bdpm[1].Denomination === 'ANCIEN' && g.data.Date_Export_BDD[1].Date_Export === 1000, 'rien écrit, date non modifiée');

  const big = makeDoc();
  for (let i = 0; i < 200; i++) big.data.HAS_LiensPageCT_bdpm[1000 + i] = { Code_dossier_HAS: 'CT-' + i, Lien: 'l' };
  const rt = await B.refresh({ docApi: big.docApi, files: new Map([['has_lienspagect_bdpm.txt', { bytes: utf8('CT-1\ta\n') }]]), dryRun: true });
  ok(t(rt, 'HAS_LiensPageCT_bdpm').blocked && t(rt, 'HAS_LiensPageCT_bdpm').errors[0].includes('tronqué'), 'fichier tronqué : bloqué');

  console.log(`ansm-bdpm : ${n} vérifications OK`);
})().catch((e) => { console.error(e); process.exit(1); });
