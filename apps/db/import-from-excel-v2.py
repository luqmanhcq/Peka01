#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
"""
Import jabatan_satuan dari Excel PERNCANAAN (per OPD + unit + jabatan).
- Parse sheet PERNCANAAN: blok OPD (kolom A=nomor), unit aktif (KEPALA X, SEKRETARIS, dll)
- Map ke DB: OPD via alias, Unit via nama (fuzzy), Jabatan via nama+jenis
- Upsert jabatan_satuan SET abk = nilai Excel (bukan +=)
- Baris ABK=0 tetap dibuat (untuk daftar lengkap)
"""
import argparse, re, json, sys, openpyxl, psycopg2
from collections import defaultdict

EXCEL = str(ROOT / 'document/3. Dokumen Perencanaan Kebutuhan ASN Tahun 2026.xlsx')
DB = dict(host='127.0.0.1', port=5432, user='postgres', password='Bismillah29', dbname='sipeka')

def norm(s):
    s = str(s or '').upper()
    s = re.sub(r'[^A-Z0-9 ]', ' ', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s

def num(v):
    try: return int(float(v))
    except: return 0

# Alias OPD (nama Excel -> nama DB)
OPD_ALIAS = {
    'DINAS KEPENDUDUKAN DAN PENCATATAN SIPIL': 'DINAS KEPENDUDUKAN DAN CATATAN SIPIL',
    # Blok-blok Setda di Excel → OPD Setda di DB
    'ASISTEN ADMINISTRASI UMUM': 'SEKRETARIAT DAERAH',
    'ASISTEN PEMERINTAHAN DAN KESEJAHTERAAN RAKYAT': 'SEKRETARIAT DAERAH',
    'ASISTEN PEREKONOMIAN DAN PEMBANGUNAN': 'SEKRETARIAT DAERAH',
    'BAGIAN ADMINISTRASI PEMBANGUNAN': 'SEKRETARIAT DAERAH',
    'BAGIAN HUKUM': 'SEKRETARIAT DAERAH',
    'BAGIAN KESEJAHTERAAN RAKYAT': 'SEKRETARIAT DAERAH',
    'BAGIAN ORGANISASI': 'SEKRETARIAT DAERAH',
    'BAGIAN PENGADAAN BARANG DAN JASA': 'SEKRETARIAT DAERAH',
    'BAGIAN PEREKONOMIAN': 'SEKRETARIAT DAERAH',
    'BAGIAN PERENCANAAN DAN KEUANGAN': 'SEKRETARIAT DAERAH',
    'BAGIAN TATA PEMERINTAHAN': 'SEKRETARIAT DAERAH',
    'BAGIAN UMUM': 'SEKRETARIAT DAERAH',
    'SEKRETARIS DAERAH': 'SEKRETARIAT DAERAH',
    # Kepala daerah → OPD KABUPATEN LAMONGAN
    'BUPATI LAMONGAN': 'KABUPATEN LAMONGAN',
    'WAKIL BUPATI LAMONGAN': 'KABUPATEN LAMONGAN',
    'STAF AHLI BIDANG EKONOMI PEMBANGUNAN DAN KEUANGAN': 'KABUPATEN LAMONGAN',
    'STAF AHLI BIDANG KEMASYARAKATAN DAN SUMBER DAYA MANUSIA': 'KABUPATEN LAMONGAN',
    'STAF AHLI BIDANG PEMERINTAHAN HUKUM DAN POLITIK': 'KABUPATEN LAMONGAN',
    # Alias lain
    'BADAN PENGELOLAAN KEUANGAN DAN ASET DAERAH': 'BADAN PENGELOLAAN KEUANGAN DAN ASET DAERAH_',
    'DINAS BINA MARGA CIPTA KARYA DAN TATA RUANG': 'DINAS BINA MARGA, CIPTA KARYA DAN TATA RUANG',
    'DINAS KEBUDAYAAN PEMUDA DAN OLAHRAGA DAN PARIWISATA': 'DINAS KEBUDAYAAN, PEMUDA DAN OLAHRAGA DAN PARIWISATA',
    'DINAS KOPERASI PERINDUSTRIAN DAN PERDAGANGAN': 'DINAS KOPERASI, PERINDUSTRIAN DAN PERDAGANGAN',
    'DINAS PEMBERDAYAAN PEREMPUAN PERLINDUNGAN ANAK DAN KELUARGA BERENCANA': 'DINAS PEMBERDAYAAN PEREMPUAN, PERLINDUNGAN ANAK DAN KELUARGA BERENCANA',
    'BADAN PERENCANAAN PEMBANGUNAN RISET DAN INOVASI DAERAH': 'BADAN PERENCANAAN PEMBANGUNAN, RISET DAN INOVASI DAERAH',
    'RSUD DR SOEGIRI': 'RSUD DR. SOEGIRI',
}

def unit_from_head(name_norm, cur_opd):
    """Kembalikan unit aktif berdasarkan baris kepala/struktur."""
    n = name_norm
    if n in ('SEKRETARIS', 'SEKRETARIAT'):
        return 'SEKRETARIAT'
    if n.startswith('SEKRETARIS DAERAH'):
        return 'SEKRETARIAT'
    m = re.match(r'^KEPALA SUB BAGIAN (.+)$', n)
    if m: return 'SUB BAGIAN ' + m.group(1)
    m = re.match(r'^KEPALA SUBBAGIAN (.+)$', n)
    if m: return 'SUB BAGIAN ' + m.group(1)
    m = re.match(r'^KEPALA SEKSI (.+)$', n)
    if m: return 'SEKSI ' + m.group(1)
    m = re.match(r'^KEPALA SUB BIDANG (.+)$', n)
    if m: return 'SUB BIDANG ' + m.group(1)
    m = re.match(r'^KEPALA BIDANG (.+)$', n)
    if m: return 'BIDANG ' + m.group(1).replace('BIDANG ', '', 1)
    m = re.match(r'^KEPALA BAGIAN (.+)$', n)
    if m: return 'BAGIAN ' + m.group(1)
    m = re.match(r'^(KEPALA UPTD? )(.+)$', n)
    if m: return 'UPT ' + m.group(2) if m.group(1).endswith('UPTD ') else m.group(2)
    m = re.match(r'^DIREKTUR (.+)$', n)
    if m: return m.group(1)
    m = re.match(r'^INSPEKTUR (.+)$', n)
    if m: return m.group(1)
    m = re.match(r'^CAMAT (.+)$', n)
    if m: return m.group(1)
    m = re.match(r'^BUPATI (.+)$', n)
    if m: return cur_opd
    m = re.match(r'^WAKIL BUPATI', n)
    if m: return cur_opd
    m = re.match(r'^STAF AHLI (.+)$', n)
    if m: return m.group(1)
    # KEPALA DINAS/BADAN/KANTOR/RSUD/UPTD → root OPD
    m = re.match(r'^KEPALA (DINAS|BADAN|KANTOR|RSUD|UPTD?) (?:\\w+ )?', n)
    if m: return cur_opd
    return None  # tetap di unit aktif saat ini


def parse_excel(path):
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    ws = wb['PERNCANAAN']
    rows = list(ws.iter_rows(min_row=8, values_only=True))

    # (opd_norm, unit_norm, jab_norm) -> abk
    data = defaultdict(int)
    cur_opd = None
    cur_unit = None
    for r in rows:
        no, nama = r[0], r[1]
        if nama is None:
            continue
        nm = str(nama).strip()
        nmu = norm(nm)
        if isinstance(no, (int, float)) and no:
            cur_opd = nmu
            cur_unit = nmu  # unit awal = nama OPD
            continue
        if cur_opd is None:
            continue
        head_unit = unit_from_head(nmu, cur_opd)
        if head_unit:
            cur_unit = head_unit
        abk = num(r[2])
        data[(cur_opd, norm(cur_unit), nmu)] += abk
    return data


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()

    print('== Parse Excel ==')
    data = parse_excel(EXCEL)
    print(f'  total kombinasi: {len(data)}')
    by_opd = defaultdict(list)
    for (opd, unit, jab), abk in data.items():
        by_opd[opd].append((unit, jab, abk))
    print(f'  total OPD: {len(by_opd)}')

    if args.dry_run:
        for o, rows in sorted(by_opd.items()):
            print(f'    {o[:50]:50} rows={len(rows):4} abk={sum(r[2] for r in rows):5}')
        return

    conn = psycopg2.connect(**DB)
    cur = conn.cursor()

    # Load OPD DB
    cur.execute("SELECT id, nama FROM opd")
    opd_ids = {norm(n): i for i, n in cur.fetchall()}

    # Load unit DB: (opd_id, unit_norm) -> unit_id
    cur.execute("SELECT id, opd_id, upper(replace(replace(nama,' ',''),'','')) FROM unit")
    units_by_norm = {}
    for u_id, opd_id, u_norm in cur.fetchall():
        units_by_norm.setdefault((opd_id, u_norm), u_id)

    # Load jabatan DB: (jab_norm, jenis) -> jabatan_id
    cur.execute("SELECT id, upper(replace(replace(nama,' ',''),'','')), jenis FROM jabatan")
    jab_by_norm = {}
    for j_id, j_norm, jenis in cur.fetchall():
        jab_by_norm.setdefault((j_norm, jenis), j_id)

    # Load UNOR map: unit_id -> unor_id
    cur.execute("SELECT upper(m.simeg_id), m.sipeka_id FROM simeg_map m WHERE m.kind='unor'")
    unor_to_unit = {uid: sid for uid, sid in cur.fetchall()}

    # Proses upsert
    ins_js = upd_js = skipped = 0
    total_abk = 0
    for (opd_norm, unit_norm, jab_norm), abk in data.items():
        # Resolve OPD
        alias = OPD_ALIAS.get(opd_norm, opd_norm)
        opd_id = opd_ids.get(norm(alias))
        if not opd_id:
            # cari substring
            for k, v in opd_ids.items():
                if k in alias or alias in k:
                    opd_id = v
                    break
        if not opd_id:
            skipped += 1
            continue

        # Resolve unit
        unit_id = units_by_norm.get((opd_id, unit_norm))
        if not unit_id:
            # cari fuzzy
            for (o, u), uid in units_by_norm.items():
                if o == opd_id and (unit_norm in u or u in unit_norm):
                    unit_id = uid
                    break
        if not unit_id:
            # buat unit baru (seharusnya tidak terjadi)
            cur.execute(
                """INSERT INTO unit(opd_id, kode, nama, level) VALUES(%s,%s,%s,1) RETURNING id""",
                [opd_id, unit_norm, unit_norm]
            )
            unit_id = cur.fetchone()[0]
            units_by_norm[(opd_id, unit_norm)] = unit_id

        # Resolve jabatan: cari (jab_norm, jenis) - jenis ditentukan dari nama
        # Tebak jenis: KEPALA/SEKRETARIS/DIREKTUR = Struktural, JF = Fungsional, else Pelaksana
        if jab_norm.startswith('KEPALA') or jab_norm.startswith('DIREKTUR') or jab_norm.startswith('INSPEKTUR') \
           or jab_norm.startswith('CAMAT') or jab_norm.startswith('BUPATI') or jab_norm.startswith('WAKIL') \
           or jab_norm.startswith('SEKRETARIS') or jab_norm.startswith('STAF AHLI') or jab_norm.startswith('KETUA'):
            jenis = 'Struktural'
        elif jab_norm.startswith('JF'):
            jenis = 'Fungsional'
        else:
            jenis = 'Pelaksana'

        jab_id = jab_by_norm.get((jab_norm.replace(' ', ''), jenis))
        if not jab_id:
            # cari tanpa jenis
            for (j_n, j_t), jid in jab_by_norm.items():
                if j_n == jab_norm.replace(' ', ''):
                    jab_id = jid
                    break
        if not jab_id:
            # buat jabatan baru
            jab_id = None
            # (tidak buat otomatis - skip)
            continue

        # UNOR untuk unit ini
        unor_id = unor_to_unit.get(unit_id)

        # Upsert jabatan_satuan
        cur.execute(
            """SELECT id, abk FROM jabatan_satuan
               WHERE opd_id=%s AND COALESCE(grup_unit_id,unit_id)=%s AND jabatan_id=%s""",
            [opd_id, unit_id, jab_id]
        )
        row = cur.fetchone()
        if row:
            if row[1] != abk:
                cur.execute("UPDATE jabatan_satuan SET abk=%s WHERE id=%s", [abk, row[0]])
                upd_js += 1
        else:
            cur.execute(
                """INSERT INTO jabatan_satuan(jabatan_id, unit_id, opd_id, abk, simeg_unor_id)
                   VALUES(%s,%s,%s,%s,%s)""",
                [jab_id, unit_id, opd_id, abk, unor_id]
            )
            ins_js += 1
        total_abk += abk

    conn.commit()
    print(f'== Hasil ==')
    print(f'  js insert: {ins_js}')
    print(f'  js update abk: {upd_js}')
    print(f'  total ABK: {total_abk}')
    print(f'  skipped (OPD tidak ketemu): {skipped}')
    conn.close()


if __name__ == '__main__':
    main()