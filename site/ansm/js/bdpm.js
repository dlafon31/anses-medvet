/* ==========================================================================
 * Moteur d'actualisation : fichiers texte de la BDPM (ANSM)  ->  tables Grist
 *
 * Fichiers sans ligne d'en-tête, colonnes séparées par des tabulations.
 * Les colonnes de données (non formules) de chaque table Grist sont associées
 * aux champs du fichier PAR POSITION, dans l'ordre d'affichage de la table brute.
 *
 * Aucune dépendance au DOM (testable hors navigateur).
 * ========================================================================== */
const Bdpm = (() => {
  'use strict';

  // ---------- Utilitaires ----------
  const norm = (s) => String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

  const isBlank = (v) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

  // Nom de fichier : « CIS_bdpm.txt », depuis un nom ou une URL
  const fileKey = (s) => {
    const t = String(s ?? '').trim().split(/[?#]/)[0];
    return t.slice(t.lastIndexOf('/') + 1).toLowerCase();
  };

  // ---------- Décodage ----------
  // Les fichiers de la BDPM ne sont pas tous dans le même encodage :
  // la plupart sont en Windows-1252, certains (CIS_CIP_bdpm) en UTF-8.
  function decodeBytes(bytes) {
    let b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) b = b.subarray(3);
    try {
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'UTF-8' };
    } catch (e) {
      return { text: new TextDecoder('windows-1252').decode(b), encoding: 'Windows-1252' };
    }
  }

  // Découpe en lignes et en champs. Ignore les lignes vides (y compris les « \r » isolés
  // présents dans CIS_CPD_bdpm.txt). Les champs ne sont pas rognés : le contenu
  // d'origine est conservé (ex. espace initial devant le titulaire).
  function parseTsv(text) {
    const rows = [];
    let blank = 0;
    for (const line of text.split("\n")) {
      const l = line.replace(/\r+$/, '');
      if (!l.trim()) { if (line.length) blank++; continue; }
      rows.push(l.split('\t'));
    }
    return { rows, blank };
  }

  // ---------- Conversions ----------
  // « 24,34 » ; « 1,466,29 » (séparateur de milliers = virgule) ; « 05319 » ; « 65 % » -> 0,65
  function toNumber(v) {
    if (isBlank(v)) return null;
    let t = String(v).replace(/[\s  ]/g, '');
    let pct = false;
    if (t.endsWith('%')) { pct = true; t = t.slice(0, -1); }
    const last = t.lastIndexOf(',');
    if (last >= 0) t = t.slice(0, last).replace(/[,.]/g, '') + '.' + t.slice(last + 1);
    if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return undefined;
    const n = Number(t);
    return pct ? Number((n / 100).toPrecision(12)) : n;
  }

  // Renvoie [Y, M(0-11), D, h, m, s], null si vide, undefined si illisible
  function dateParts(v) {
    if (isBlank(v)) return null;
    const s = String(v).trim();
    let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) return [+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)];
    m = s.match(/^(\d{4})-?(\d{2})-?(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
    if (m) return [+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)];
    return undefined;
  }

  function tzOffsetMs(tz, utcMs) {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const p = Object.fromEntries(dtf.formatToParts(new Date(utcMs)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - utcMs;
  }

  function localPartsToEpoch(parts, tz) {
    const guess = Date.UTC(...parts);
    if (!tz) return guess / 1000;
    const off = tzOffsetMs(tz, guess);
    let t = guess - off;
    const off2 = tzOffsetMs(tz, t);
    if (off2 !== off) t = guess - off2;
    return t / 1000;
  }

  // Conversion d'un champ texte vers le type de la colonne Grist
  function convert(v, col, stats) {
    const type = col.type || 'Any';
    if (type === 'Text' || type.startsWith('Choice') || type === 'Any') return v ?? '';
    if (type === 'Numeric' || type === 'Int') {
      const n = toNumber(v);
      if (n === undefined) { stats.badNums++; return String(v); }
      return type === 'Int' && n !== null ? Math.round(n) : n;
    }
    if (type === 'Bool') {
      if (isBlank(v)) return false;
      return ['1', 'true', 'vrai', 'oui', 'yes', 'x'].includes(String(v).trim().toLowerCase());
    }
    if (type === 'Date' || type.startsWith('DateTime')) {
      const p = dateParts(v);
      if (p === null) return null;
      if (p === undefined) { stats.badDates++; return String(v); }
      if (type === 'Date') return Date.UTC(p[0], p[1], p[2]) / 1000;
      return localPartsToEpoch(p, type.split(':')[1] || null);
    }
    // Ref, RefList, Attachments… : ne devraient pas être alimentées par un fichier
    return isBlank(v) ? null : v;
  }

  // Clé de correspondance (916560 == "916560")
  function keyOf(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return String(v);
    const s = String(v).trim();
    return s === '' ? null : s;
  }

  const nul = (v) => v === '' || v === null || v === undefined;
  const canon = (v) => (nul(v) ? null : typeof v === 'number' ? Number(v.toPrecision(12)) : v);
  const same = (a, b) => {
    const x = canon(a); const y = canon(b);
    return x === y || (typeof x === 'object' && JSON.stringify(x) === JSON.stringify(y));
  };
  const sig = (row) => JSON.stringify(row.map(canon));

  // ---------- Lecture du document Grist ----------
  async function readSchema(docApi) {
    const T = await docApi.fetchTable('_grist_Tables');
    const C = await docApi.fetchTable('_grist_Tables_column');
    const byRef = new Map();
    T.id.forEach((ref, i) => {
      if (T.summarySourceTable && T.summarySourceTable[i]) return;
      byRef.set(ref, { tableId: T.tableId[i], columns: [] });
    });
    const order = C.id.map((_, i) => i)
      .sort((a, b) => ((C.parentPos ? C.parentPos[a] - C.parentPos[b] : 0) || C.id[a] - C.id[b]));
    for (const i of order) {
      const t = byRef.get(C.parentId[i]);
      if (!t) continue;
      const colId = C.colId[i];
      if (colId === 'manualSort' || colId.startsWith('gristHelper_')) continue;
      t.columns.push({
        colId, label: C.label ? C.label[i] : colId, type: C.type[i],
        // Colonne de données = non formule. Une colonne « vide » (formule vide) n'est pas comptée,
        // pour qu'une colonne ajoutée par erreur ne décale pas l'association par position.
        isData: !C.isFormula[i],
      });
    }
    const tables = {};
    for (const t of byRef.values()) tables[t.tableId] = t;
    return tables;
  }

  // Table Admin : colonnes Table, Fichier, URL (Description facultative)
  async function readAdmin(docApi, tables, log = () => {}) {
    const a = await docApi.fetchTable('Admin');
    if (!a || !a.Table) throw new Error('Table Admin introuvable ou sans colonne « Table »');
    const byNorm = new Map(Object.keys(tables).map((t) => [norm(t), t]));
    const out = [];
    a.id.forEach((id, i) => {
      const t = a.Table[i];
      const fichier = (a.Fichier && a.Fichier[i]) || '';
      const url = (a.URL && a.URL[i]) || '';
      if (isBlank(t)) return;
      const tableId = byNorm.get(norm(t));
      if (!tableId) { log(`Admin : table « ${String(t).trim()} » introuvable dans le document (ligne ignorée)`, 'warn'); return; }
      const file = fileKey(fichier) || fileKey(url);
      if (!file) { log(`Admin : aucun fichier indiqué pour ${tableId} (ligne ignorée)`, 'warn'); return; }
      out.push({ tableId, file, fileName: String(fichier).trim() || file, url: String(url).trim(),
        description: (a.Description && a.Description[i]) || '' });
    });
    return out;
  }

  // ---------- Préparation d'une table ----------
  // Associe les champs du fichier aux colonnes de données et contrôle la structure.
  function planTable(table, parsed, existingCount, opts = {}) {
    const dataCols = table.columns.filter((c) => c.isData);
    const n = dataCols.length;
    const counts = new Map();
    parsed.rows.forEach((r) => counts.set(r.length, (counts.get(r.length) || 0) + 1));
    const modal = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    const width = modal ? modal[0] : 0;
    const errors = []; const warnings = [];
    let irregular = 0;
    const rows = parsed.rows.map((r) => {
      if (r.length > n) {
        if (r.slice(n).some((v) => !isBlank(v))) irregular++;
        return r.slice(0, n);
      }
      if (r.length < n) { irregular++; return r.concat(new Array(n - r.length).fill('')); }
      return r;
    });
    if (!parsed.rows.length) errors.push('fichier vide');
    // Largeur attendue : n champs, ou n+1 quand les lignes finissent par une tabulation
    else if (width !== n && width !== n + 1) {
      errors.push(`le fichier compte ${width} champ(s) par ligne, la table ${n} colonne(s) de données `
        + `(${dataCols.map((c) => c.colId).join(', ')}) : structure modifiée, association par position impossible`);
    }
    if (irregular) {
      const msg = `${irregular} ligne(s) au nombre de champs inattendu`;
      if (irregular > Math.max(5, parsed.rows.length * 0.01)) errors.push(msg); else warnings.push(msg);
    }
    if (!opts.force && existingCount >= 100 && parsed.rows.length < existingCount * 0.5) {
      errors.push(`le fichier ne contient que ${parsed.rows.length} ligne(s) contre ${existingCount} dans la table `
        + '(fichier tronqué ?)');
    }
    return { dataCols, rows, width, errors, warnings };
  }

  // Choix d'une colonne clé : l'une des 3 premières colonnes, non vide et unique
  // dans le fichier ET dans la table. Sinon : comparaison ligne à ligne (multiensemble).
  function pickKey(colIds, newRows, existing) {
    for (let j = 0; j < Math.min(3, colIds.length); j++) {
      const keys = newRows.map((r) => keyOf(r[j]));
      if (keys.some((k) => k === null) || new Set(keys).size !== keys.length) continue;
      const ex = (existing[colIds[j]] || []).map(keyOf);
      if (ex.some((k) => k === null) || new Set(ex).size !== ex.length) continue;
      return j;
    }
    return -1;
  }

  // ---------- Écriture par lots ----------
  const MAX_BYTES = 2_500_000;
  const MAX_ROWS = 5000;

  async function bulkWrite(docApi, kind, tableId, ids, colIds, rows, onChunk) {
    let start = 0;
    while (start < rows.length) {
      let end = start; let bytes = 0;
      while (end < rows.length && end - start < MAX_ROWS) {
        bytes += JSON.stringify(rows[end]).length;
        if (bytes > MAX_BYTES && end > start) break;
        end++;
      }
      const cols = {};
      colIds.forEach((c, j) => { cols[c] = rows.slice(start, end).map((r) => r[j]); });
      const chunkIds = kind === 'BulkAddRecord' ? new Array(end - start).fill(null) : ids.slice(start, end);
      await docApi.applyUserActions([[kind, tableId, chunkIds, cols]]);
      start = end;
      if (onChunk) onChunk(start, rows.length);
    }
  }

  async function bulkRemove(docApi, tableId, ids, onChunk) {
    for (let i = 0; i < ids.length; i += 10000) {
      await docApi.applyUserActions([['BulkRemoveRecord', tableId, ids.slice(i, i + 10000)]]);
      if (onChunk) onChunk(Math.min(i + 10000, ids.length), ids.length);
    }
  }

  // ---------- Actualisation ----------
  /**
   * @param files Map(nom de fichier en minuscules -> { bytes } ou { text })
   * @param exportDate date de mise à jour de la base (« 03/11/2026 » ou epoch en s), facultative
   */
  async function refresh({ docApi, files, dryRun = true, exportDate = null, force = false,
    log = () => {}, progress = () => {} }) {
    const tables = await readSchema(docApi);
    const admin = await readAdmin(docApi, tables, log);
    const report = { dryRun, tables: [], missingFiles: [], extraFiles: [], exportDate: null, refCpd: [] };
    const used = new Set();
    let step = 0;

    for (const entry of admin) {
      step++;
      const { tableId, file } = entry;
      const r = { tableId, file: entry.fileName, encoding: '', rowsFile: 0, added: 0, updated: 0, removed: 0,
        mode: '', badNums: 0, badDates: 0, warnings: [], errors: [], skipped: false };
      report.tables.push(r);
      progress({ step, total: admin.length, tableId, phase: 'analyse' });
      const src = files.get(file);
      if (!src) {
        r.mode = 'fichier absent'; r.skipped = true; r.errors.push('fichier non disponible');
        report.missingFiles.push(entry.fileName);
        log(`— ${tableId} : fichier ${entry.fileName} non disponible, table non modifiée`, 'warn');
        continue;
      }
      used.add(file);
      const { text, encoding } = src.text !== undefined ? { text: src.text, encoding: src.encoding || '' } : decodeBytes(src.bytes);
      r.encoding = encoding;
      const parsed = parseTsv(text);
      const existing = await docApi.fetchTable(tableId);
      const exIds = existing.id || [];
      const plan = planTable(tables[tableId], parsed, exIds.length, { force });
      r.rowsFile = plan.rows.length; r.warnings = plan.warnings; r.errors = plan.errors;
      log(`— ${tableId} ← ${entry.fileName} (${encoding}) : ${plan.rows.length.toLocaleString('fr-FR')} ligne(s)`
        + (parsed.blank ? `, ${parsed.blank} ligne(s) vide(s) ignorée(s)` : ''));
      plan.warnings.forEach((w) => log(`  ${w}`, 'warn'));
      if (plan.errors.length) {
        plan.errors.forEach((e) => log(`  ARRÊT : ${e}. Table non modifiée.`, 'error'));
        r.mode = 'bloquée'; r.skipped = true; r.blocked = true;
        continue;
      }
      const colIds = plan.dataCols.map((c) => c.colId);
      const stats = { badNums: 0, badDates: 0 };
      const newRows = plan.rows.map((row) => plan.dataCols.map((col, j) => convert(row[j], col, stats)));
      r.badNums = stats.badNums; r.badDates = stats.badDates;
      if (stats.badNums) log(`  ${stats.badNums} nombre(s) illisible(s) (conservés comme texte)`, 'warn');
      if (stats.badDates) log(`  ${stats.badDates} date(s) illisible(s) (conservées comme texte)`, 'warn');

      const toAdd = []; const updIds = []; const updRows = []; let toRemove = [];
      const k = pickKey(colIds, newRows, existing);
      if (k >= 0) {
        // Mise à jour par clé : les identifiants de ligne restent stables
        const keyCol = colIds[k];
        r.mode = `mise à jour par clé (${keyCol})`;
        const exByKey = new Map();
        exIds.forEach((id, i) => exByKey.set(keyOf(existing[keyCol][i]), i));
        const seen = new Set();
        newRows.forEach((row) => {
          const key = keyOf(row[k]); seen.add(key);
          if (!exByKey.has(key)) { toAdd.push(row); return; }
          const i = exByKey.get(key);
          if (colIds.some((c, j) => !same(existing[c] ? existing[c][i] : null, row[j]))) { updIds.push(exIds[i]); updRows.push(row); }
        });
        toRemove = [...exByKey.entries()].filter(([key]) => !seen.has(key)).map(([, i]) => exIds[i]);
      } else {
        // Comparaison ligne à ligne : les lignes identiques sont conservées
        r.mode = 'comparaison ligne à ligne';
        const pool = new Map();
        exIds.forEach((id, i) => {
          const s = sig(colIds.map((c) => (existing[c] ? existing[c][i] : null)));
          if (!pool.has(s)) pool.set(s, []);
          pool.get(s).push(id);
        });
        newRows.forEach((row) => {
          const ids = pool.get(sig(row));
          if (ids && ids.length) ids.pop(); else toAdd.push(row);
        });
        toRemove = [].concat(...pool.values());
      }
      r.added = toAdd.length; r.updated = updRows.length; r.removed = toRemove.length;
      if (!r.added && !r.updated && !r.removed) { r.mode += ' · inchangée'; log('  Contenu identique, aucune écriture.'); }
      else log(`  ${r.added} ajout(s), ${r.updated} modification(s), ${r.removed} suppression(s) — ${r.mode}`);

      if (!dryRun) {
        const pr = (phase) => (d, t) => progress({ step, total: admin.length, tableId, phase, done: d, of: t });
        if (updRows.length) await bulkWrite(docApi, 'BulkUpdateRecord', tableId, updIds, colIds, updRows, pr('modifications'));
        if (toRemove.length) await bulkRemove(docApi, tableId, toRemove, pr('suppressions'));
        if (toAdd.length) await bulkWrite(docApi, 'BulkAddRecord', tableId, null, colIds, toAdd, pr('ajouts'));
      }

      // Conditions de prescription nouvelles : ajoutées à Ref_CPD (à qualifier à la main)
      if (tableId === 'CIS_CPD_bdpm' && tables.Ref_CPD && colIds.includes('Condition_prescription_delivrance')
          && tables.Ref_CPD.columns.some((c) => c.colId === 'Condition_prescription_delivrance' && c.isData)) {
        const j = colIds.indexOf('Condition_prescription_delivrance');
        const ref = await docApi.fetchTable('Ref_CPD');
        const known = new Set((ref.Condition_prescription_delivrance || []).map(keyOf));
        const fresh = [...new Set(newRows.map((row) => keyOf(row[j])).filter((v) => v !== null && !known.has(v)))];
        report.refCpd = fresh;
        if (fresh.length) {
          log(`  ${fresh.length} condition(s) de prescription nouvelle(s) ${dryRun ? 'à ajouter' : 'ajoutée(s)'} à Ref_CPD `
            + `(Prescription_restreinte à renseigner) : ${fresh.join(' | ')}`, 'warn');
          if (!dryRun) await docApi.applyUserActions([['BulkAddRecord', 'Ref_CPD', fresh.map(() => null), { Condition_prescription_delivrance: fresh }]]);
        }
      }
    }

    report.extraFiles = [...files.keys()].filter((f) => !used.has(f));
    if (report.missingFiles.length) log(`Fichiers déclarés dans Admin mais non disponibles : ${report.missingFiles.join(', ')}`, 'warn');

    // Date de mise à jour de la base -> Date_Export_BDD.Date_Export
    if (exportDate !== null && exportDate !== '' && tables.Date_Export_BDD) {
      const col = tables.Date_Export_BDD.columns.find((c) => c.colId === 'Date_Export');
      if (col) {
        const v = typeof exportDate === 'number' ? exportDate : convert(exportDate, col, { badNums: 0, badDates: 0 });
        if (typeof v === 'number') {
          const t = await docApi.fetchTable('Date_Export_BDD');
          const blocked = report.tables.some((x) => x.blocked);
          const cur = t.id && t.id.length ? t.Date_Export[0] : null;
          report.exportDate = { value: v, previous: cur, changed: !same(cur, v), written: false };
          if (blocked) log('Date_Export_BDD non mise à jour : au moins une table a été bloquée.', 'warn');
          else if (report.exportDate.changed) {
            log(`Date_Export_BDD : ${dryRun ? 'sera mise' : 'mise'} à jour (${exportDate}).`);
            if (!dryRun) {
              if (t.id && t.id.length) await docApi.applyUserActions([['UpdateRecord', 'Date_Export_BDD', t.id[0], { Date_Export: v }]]);
              else await docApi.applyUserActions([['AddRecord', 'Date_Export_BDD', null, { Date_Export: v }]]);
              report.exportDate.written = true;
            }
          }
        } else log(`Date de mise à jour illisible : ${exportDate}`, 'warn');
      }
    }
    progress({ step: admin.length, total: admin.length, phase: 'terminé' });
    return report;
  }

  return { refresh, readSchema, readAdmin, decodeBytes, parseTsv, planTable, pickKey, convert, toNumber, dateParts, fileKey, norm };
})();
if (typeof module !== 'undefined') module.exports = Bdpm;
