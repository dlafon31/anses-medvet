#!/usr/bin/env python3
"""Copie des fichiers texte de la base de données publique des médicaments (BDPM, ANSM).

Lit la page de téléchargement, relève la date de mise à jour de la base (bandeau
« fr-header__tools ») et la date de chaque fichier, télécharge les fichiers .txt et
écrit le tout dans site/ansm/data/ avec un fichier meta.json.

Si un fichier (ou la page) ne peut pas être téléchargé, la copie publiée précédemment
sur GitHub Pages est reprise, pour ne jamais publier un site sans données.

Usage : python3 scripts/miroir_bdpm.py [dossier_sortie] [url_copie_precedente]
"""
import hashlib
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

PAGE = 'https://base-donnees-publique.medicaments.gouv.fr/telechargement'
BASE = 'https://base-donnees-publique.medicaments.gouv.fr'
DEFAULT_FILES = [
    'CIS_bdpm.txt', 'CIS_CIP_bdpm.txt', 'CIS_COMPO_bdpm.txt', 'CIS_HAS_SMR_bdpm.txt',
    'CIS_HAS_ASMR_bdpm.txt', 'HAS_LiensPageCT_bdpm.txt', 'CIS_GENER_bdpm.txt',
    'CIS_CPD_bdpm.txt', 'CIS_CIP_Dispo_Spec.txt', 'CIS_MITM.txt',
]
OUT = sys.argv[1] if len(sys.argv) > 1 else 'site/ansm/data'
PREVIOUS = (sys.argv[2] if len(sys.argv) > 2 else os.environ.get('PREVIOUS_URL', '')).rstrip('/')
UA = {'User-Agent': 'Mozilla/5.0 (compatible; miroir-bdpm; +https://github.com/dlafon31/anses-medvet)'}


def get(url, tries=3, timeout=120):
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
                return r.read()
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            last = e
            time.sleep(10 * (i + 1))
    raise RuntimeError(f'{url} : {last}')


def parse_page(page):
    """Date de mise à jour de la base et liste des fichiers (nom, date, taille annoncée)."""
    text = html.unescape(page)
    page_date = None
    m = re.search(r'class="[^"]*fr-header__tools[^"]*".*?Derni\S+\s+mise\s+\S+\s+jour\s+le\s*(\d{2}/\d{2}/\d{4})', text, re.S)
    if not m:  # repli : n'importe où dans la page
        m = re.search(r'Derni\S+\s+mise\s+\S+\s+jour\s+le\s*(\d{2}/\d{2}/\d{4})', text)
    if m:
        page_date = m.group(1)
    files = {}
    for a in re.finditer(r'<a[^>]+href="(?:https?://[^"/]+)?/download/file/([^"/?#]+\.txt)"[^>]*>(.*?)</a>', text, re.S):
        name, label = a.group(1), re.sub(r'<[^>]+>', ' ', a.group(2))
        label = re.sub(r'\s+', ' ', label).strip()
        d = re.search(r'(\d{2}/\d{2}/\d{4})', label)
        s = re.search(r'(\d[\d\s]*)\s*Ko', label)
        files[name] = {'label': re.sub(r'\s*\(.*$', '', label), 'date': d.group(1) if d else None,
                       'size_label': (s.group(1).replace(' ', '') + ' Ko') if s else None}
    return page_date, files


def main():
    os.makedirs(OUT, exist_ok=True)
    previous = {}
    if PREVIOUS:
        try:
            previous = json.loads(get(PREVIOUS + '/meta.json', tries=1))
        except Exception as e:  # première publication : pas de copie précédente
            print(f'Pas de copie précédente lisible ({e})')

    errors = []
    try:
        page_date, listed = parse_page(get(PAGE).decode('utf-8', 'replace'))
        if not listed:
            raise RuntimeError('aucun lien de fichier trouvé sur la page')
        if not page_date:
            errors.append('date de mise à jour introuvable dans la page')
    except Exception as e:
        errors.append(f'page de téléchargement : {e}')
        page_date = previous.get('page_date')
        listed = {k: {kk: v.get(kk) for kk in ('label', 'date', 'size_label')} for k, v in previous.get('files', {}).items()} \
            or {f: {'label': None, 'date': None, 'size_label': None} for f in DEFAULT_FILES}

    meta_files = {}
    for name, info in listed.items():
        entry = dict(info, url=f'{BASE}/download/file/{name}', ok=False)
        try:
            data = get(entry['url'])
            if not data.strip() or b'\t' not in data[:20000]:
                raise RuntimeError('contenu inattendu (vide ou sans tabulation)')
            if data.lstrip()[:1] == b'<':
                raise RuntimeError('page HTML reçue à la place du fichier')
            entry.update(source='bdpm')
        except Exception as e:
            entry['error'] = str(e)
            errors.append(f'{name} : {e}')
            prev = previous.get('files', {}).get(name)
            if not (PREVIOUS and prev and prev.get('ok')):
                meta_files[name] = entry
                print(f'ÉCHEC {name} : {e}')
                continue
            try:
                data = get(f'{PREVIOUS}/{name}', tries=2)
                entry.update({k: prev.get(k) for k in ('label', 'date', 'size_label')}, source='copie précédente')
            except Exception as e2:
                errors.append(f'{name} (copie précédente) : {e2}')
                meta_files[name] = entry
                continue
        with open(os.path.join(OUT, name), 'wb') as f:
            f.write(data)
        entry.update(ok=True, bytes=len(data), sha256=hashlib.sha256(data).hexdigest(),
                     lines=data.count(b'\n'))
        meta_files[name] = entry
        print(f"{name:28} {entry.get('date') or '?':10} {len(data):>10} o  {entry['lines']:>6} lignes  ({entry['source']})")

    meta = {
        'source_page': PAGE,
        'fetched_at': datetime.now(timezone.utc).isoformat(),
        'page_date': page_date,
        'files': meta_files,
        'errors': errors,
    }
    with open(os.path.join(OUT, 'meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    print(f'Mise à jour de la base : {page_date} ; {sum(v["ok"] for v in meta_files.values())}/{len(meta_files)} fichier(s)')
    for e in errors:
        print(f'::warning::BDPM — {e}')
    if not any(v['ok'] for v in meta_files.values()):
        sys.exit('Aucun fichier BDPM disponible')


if __name__ == '__main__':
    main()
