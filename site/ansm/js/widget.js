/* ==========================================================================
 * Widget Grist — actualisation de la base de données publique des médicaments (ANSM)
 * Interface : téléchargement de la copie des fichiers, analyse, application.
 * Dépend de grist-plugin-api.js et de bdpm.js.
 * ========================================================================== */
(() => {
  'use strict';
  // Copie publiée chaque nuit par GitHub Actions : le serveur de la BDPM n'autorise pas les requêtes CORS
  const SOURCE_PAGE = 'https://base-donnees-publique.medicaments.gouv.fr/telechargement';
  const DEFAULT_URL = new URL('data/', location.href).href;
  const $ = (id) => document.getElementById(id);
  let files = null; let exportDate = null; let sourceLabel = ''; let busy = false; let meta = null;

  const fmtDate = (d) => (d ? new Date(d).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }) : '—');
  const fmtDay = (s) => (s ? new Date(s * 1000).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'long' }) : '—');
  const fmtSize = (b) => (b ? (b / 1048576).toFixed(1).replace('.', ',') + ' Mo' : '');
  const baseUrl = () => { const u = $('url').value.trim() || DEFAULT_URL; return u.endsWith('/') ? u : u + '/'; };

  function log(msg, cls) {
    const line = document.createElement('div');
    if (cls) line.className = cls;
    line.textContent = `[${new Date().toLocaleTimeString('fr-FR')}] ${msg}`;
    $('log').appendChild(line); $('log').scrollTop = $('log').scrollHeight;
  }
  function banner(msg, kind) {
    const b = $('banner');
    if (!msg) { b.className = 'banner hidden'; return; }
    b.className = 'banner ' + kind; b.innerHTML = msg;
  }
  function setProgress(ratio, text) {
    $('bar').style.width = Math.round(Math.max(0, Math.min(1, ratio)) * 100) + '%';
    if (text !== undefined) { $('phase').textContent = text; if (text) $('loaderText').textContent = text; }
  }

  // ---------- Préchargeur ----------
  let loaderTimer = null; let loaderStart = 0;
  function showLoader(title) {
    $('loaderTitle').textContent = title; $('loaderText').textContent = 'Préparation…';
    loaderStart = Date.now(); $('loaderTime').textContent = '0 s';
    clearInterval(loaderTimer);
    loaderTimer = setInterval(() => {
      const s = Math.floor((Date.now() - loaderStart) / 1000);
      $('loaderTime').textContent = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
    }, 1000);
    $('loadingSpinner').style.display = 'flex';
  }
  function hideLoader() { clearInterval(loaderTimer); $('loadingSpinner').style.display = 'none'; }
  function setBusy(b, title) {
    busy = b;
    $('btnAnalyse').disabled = b; $('file').disabled = b;
    $('btnApply').disabled = b || !files;
    if (b) showLoader(title || 'Traitement en cours'); else hideLoader();
  }

  // ---------- Paramètres ----------
  grist.ready({ requiredAccess: 'full', allowSelectBy: false });
  grist.onOptions((opts) => { if (opts && opts.sourceUrl) $('url').value = opts.sourceUrl; refreshInfo(); });
  $('url').value = DEFAULT_URL;
  refreshInfo();
  $('url').addEventListener('change', async () => {
    try { await grist.setOption('sourceUrl', $('url').value.trim() || DEFAULT_URL); } catch (e) { /* lecture seule */ }
    refreshInfo();
  });

  // ---------- Informations ----------
  async function loadMeta() {
    const r = await fetch(baseUrl() + 'meta.json', { cache: 'no-store' });
    if (!r.ok) throw new Error(`meta.json : HTTP ${r.status}`);
    return r.json();
  }
  async function refreshInfo() {
    try {
      meta = await loadMeta();
      $('remote').textContent = meta.page_date ? `${meta.page_date} (site de la BDPM)` : 'non trouvée sur la page';
      $('fetched').textContent = fmtDate(meta.fetched_at) + (meta.errors && meta.errors.length ? ` · ${meta.errors.length} fichier(s) en erreur` : '');
    } catch (e) { meta = null; $('remote').textContent = 'copie indisponible'; $('fetched').textContent = '—'; }
    try {
      const t = await grist.docApi.fetchTable('Date_Export_BDD');
      $('local').textContent = fmtDay((t.Date_Export || []).find((x) => typeof x === 'number'));
    } catch (e) { $('local').textContent = '—'; }
  }

  // ---------- Téléchargement ----------
  async function download(url) {
    const resp = await fetch(url, { cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} sur ${url}`);
    return new Uint8Array(await resp.arrayBuffer());
  }

  async function adminFiles() {
    const a = await grist.docApi.fetchTable('Admin');
    const names = (a.id || []).map((_, i) => {
      const f = String((a.Fichier && a.Fichier[i]) || '').trim() || String((a.URL && a.URL[i]) || '').trim();
      return f.split(/[?#]/)[0].split('/').pop();
    }).filter(Boolean);
    return [...new Set(names)];
  }

  async function loadFromMirror() {
    meta = await loadMeta();
    const names = await adminFiles();
    const out = new Map(); let total = 0;
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      const info = meta.files && Object.entries(meta.files).find(([k]) => k.toLowerCase() === name.toLowerCase());
      if (!info || !info[1].ok) { log(`${name} : absent de la copie${info && info[1].error ? ' (' + info[1].error + ')' : ''}`, 'warn'); continue; }
      setProgress(i / names.length, `Téléchargement de ${name} (${i + 1}/${names.length})…`);
      const bytes = await download(baseUrl() + encodeURIComponent(info[0]));
      total += bytes.length;
      out.set(Bdpm.fileKey(name), { bytes });
      log(`${name} : ${fmtSize(bytes.length)}${info[1].date ? ', publié le ' + info[1].date : ''}`);
    }
    log(`Fichiers téléchargés : ${out.size}/${names.length} (${fmtSize(total)})`);
    return { files: out, date: meta.page_date || null, label: `copie du ${fmtDate(meta.fetched_at)}` };
  }

  // ---------- Récapitulatif ----------
  function renderReport(rep) {
    const tb = $('result'); tb.innerHTML = '';
    const dates = (meta && meta.files) || {};
    for (const t of rep.tables) {
      const alerts = [].concat(t.errors, t.warnings);
      if (t.badNums) alerts.push(`${t.badNums} nombres illisibles`);
      if (t.badDates) alerts.push(`${t.badDates} dates illisibles`);
      if (t.tableId === 'CIS_CPD_bdpm' && rep.refCpd.length) alerts.push(`${rep.refCpd.length} condition(s) nouvelle(s) pour Ref_CPD`);
      const changed = t.added || t.updated || t.removed;
      const d = Object.entries(dates).find(([k]) => k.toLowerCase() === String(t.file).toLowerCase());
      const tr = document.createElement('tr');
      tr.innerHTML = `<td><b></b></td><td></td><td><span class="tag ${t.blocked || t.errors.length ? 'err' : changed ? 'chg' : 'ok'}"></span></td>
        <td class="n">${t.rowsFile.toLocaleString('fr-FR')}</td><td class="n">${t.added.toLocaleString('fr-FR')}</td>
        <td class="n">${t.updated.toLocaleString('fr-FR')}</td><td class="n">${t.removed.toLocaleString('fr-FR')}</td><td class="warn"></td>`;
      tr.querySelector('b').textContent = t.tableId;
      tr.children[1].textContent = t.file + (d && d[1].date ? ` (${d[1].date})` : '') + (t.encoding ? ` · ${t.encoding}` : '');
      tr.querySelector('.tag').textContent = t.mode;
      tr.lastElementChild.textContent = alerts.join(' · ');
      tb.appendChild(tr);
    }
    if (rep.extraFiles.length) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="8" class="k"></td>';
      tr.firstElementChild.textContent = `Fichiers importés sans table dans Admin (ignorés) : ${rep.extraFiles.join(', ')}`;
      tb.appendChild(tr);
    }
    $('resultCard').classList.remove('hidden');
  }

  async function run(dryRun) {
    const rep = await Bdpm.refresh({
      docApi: grist.docApi, files, dryRun, exportDate, log,
      progress: (p) => {
        const base = (p.step - 1) / p.total;
        const inner = p.of ? (p.done / p.of) / p.total : 0;
        setProgress(p.phase === 'terminé' ? 1 : base + inner,
          p.phase === 'terminé' ? '' : `${p.tableId} — ${p.phase}${p.of ? ` ${p.done.toLocaleString('fr-FR')} / ${p.of.toLocaleString('fr-FR')}` : ''} (${p.step}/${p.total})`);
      },
    });
    renderReport(rep);
    return rep;
  }

  async function analyse(loader, title) {
    if (busy) return;
    setBusy(true, title); banner(''); files = null;
    try {
      const src = await loader();
      files = src.files; exportDate = src.date; sourceLabel = src.label;
      if (!files.size) throw new Error('aucun fichier disponible');
      log(`Analyse des différences (aucune écriture) — ${sourceLabel}…`);
      const rep = await run(true);
      const nChanges = rep.tables.reduce((s, t) => s + t.added + t.updated + t.removed, 0)
        + rep.refCpd.length + (rep.exportDate && rep.exportDate.changed && !rep.tables.some((t) => t.blocked) ? 1 : 0);
      const blocked = rep.tables.filter((t) => t.blocked).map((t) => t.tableId);
      setProgress(1, nChanges ? `Analyse terminée : ${nChanges.toLocaleString('fr-FR')} opération(s) à appliquer.` : 'Analyse terminée : le document est déjà à jour.');
      const warnBlocked = blocked.length ? `<br><b>Tables bloquées (non modifiées) :</b> ${blocked.join(', ')} — voir le journal.` : '';
      banner((nChanges ? 'Vérifiez le récapitulatif ci-dessous puis cliquez sur <b>2. Appliquer les modifications</b>.' : 'Le document est déjà à jour, rien à appliquer.') + warnBlocked,
        blocked.length ? 'error' : 'info');
      if (!nChanges) files = null;
    } catch (e) {
      files = null;
      log('Erreur : ' + (e.message || e), 'error');
      const cors = e instanceof TypeError;
      banner(`Le téléchargement automatique a échoué (${cors ? 'copie inaccessible ou réseau indisponible' : (e.message || e)}).<br>
        Téléchargez les fichiers depuis <a href="${SOURCE_PAGE}" target="_blank" rel="noopener">la page de téléchargement de la BDPM</a>,
        puis utilisez <b>Importer des fichiers .txt…</b> (sélection multiple possible).`, 'error');
      setProgress(0, '');
    } finally { setBusy(false); }
  }

  $('btnAnalyse').addEventListener('click', () => analyse(loadFromMirror, 'Téléchargement et analyse'));

  $('file').addEventListener('change', (ev) => {
    const list = [...ev.target.files]; ev.target.value = '';
    if (!list.length) return;
    // Import manuel : la date de mise à jour de la base est demandée (pré-remplie avec celle de la copie)
    const d = window.prompt('Date de mise à jour de la base (jj/mm/aaaa), affichée en haut à droite de la page de téléchargement.\n'
      + 'Laissez vide pour ne pas modifier Date_Export_BDD.', (meta && meta.page_date) || '');
    if (d === null) return;
    analyse(async () => {
      const out = new Map();
      for (const f of list) out.set(Bdpm.fileKey(f.name), { bytes: new Uint8Array(await f.arrayBuffer()) });
      log(`Fichiers importés : ${list.map((f) => f.name).join(', ')}`);
      return { files: out, date: d.trim() || null, label: `${list.length} fichier(s) importé(s)` };
    }, 'Analyse des fichiers importés');
  });

  $('btnApply').addEventListener('click', async () => {
    if (busy || !files) return;
    setBusy(true, 'Application des modifications'); banner('');
    const t0 = Date.now();
    try {
      log(`Application des modifications (${sourceLabel})…`);
      await run(false);
      const s = Math.round((Date.now() - t0) / 1000);
      log(`Actualisation terminée en ${s} s.`, 'okc');
      banner(`Actualisation terminée en ${s} s.`, 'info');
      setProgress(1, 'Terminé.');
    } catch (e) {
      log('Erreur pendant l\'écriture : ' + (e.message || e), 'error');
      banner('Erreur pendant l\'écriture : ' + (e.message || e) + '<br>Les lots déjà envoyés sont enregistrés ; relancez l\'actualisation pour terminer (elle reprend là où les données diffèrent), ou restaurez une version via l\'historique du document.', 'error');
    } finally { files = null; setBusy(false); refreshInfo(); }
  });
})();
