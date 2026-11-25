#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
"""
Import ulang jabatan_satuan dari Excel PERNCANAAN (per OPD + unit).
- Blok OPD: kolom A = nomor
- Unit aktif: aturan boundary (KEPALA X, SEKRETARIS, DIREKTUR, UPTD, dll)
- Upsert unit (opd, nama_unit_normalized), jabatan (kode, kelas),
  jabatan_satuan (opd, unit, jabatan) SET abk = nilai Excel
- Baris ABK=0 tetap dibuat
- Mapping simeg_unor_id via simeg_map (deterministik)

Jalankan:
  python3 import-from-excel.py [--dry-run]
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

# Aturan boundary unit aktif. Urutan penting: yang lebih spesifik duluan.
def unit_from_head(name_norm, cur_opd):
    """Kembali unit aktif berdasarkan baris kepala/struktur."""
    n = name_norm
    if n == 'SEKRETARIS' or n == 'SEKRETARIAT':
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
    # Baris kepala dinas/badan: KEPALA DINAS X / KEPALA BADAN X / KEPALA KANTOR X
    m = re.match(r'^KEPALA (DINAS|BADAN|KANTOR|RSUD|UPTD?) (?:\w+ )?', n)
    if m: return cur_opd
    return None  # tetap di unit aktif saat ini


def parse_excel(path):
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    ws = wb['PERNCANAAN']
    rows = list(ws.iter_rows(min_row=8, values_only=True))

    data = []  # list of (opd_excel, unit, jabatan_name, abk, pns, cpns, pppk, jenis)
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
        # Baris jabatan (JF / pelaksana / kepala / struktural)
        jenis = None
        if nmu.startswith('KEPALA') or nmu.startswith('DIREKTUR') or nmu.startswith('INSPEKTUR') \
           or nmu.startswith('CAMAT') or nmu.startswith('BUPATI') or nmu.startswith('WAKIL') \
           or nmu.startswith('SEKRETARIS') or nmu.startswith('STAF AHLI') or nmu.startswith('KETUA'):
            jenis = 'Struktural'
        elif nmu.startswith('JF'):
            jenis = 'Fungsional'
        else:
            jenis = 'Pelaksana'
        data.append({
            'opd': cur_opd,
            'unit': norm(cur_unit),
            'jab': nmu,
            'abk': num(r[2]),
            'pns': num(r[3]),
            'cpns': num(r[4]),
            'pppk': num(r[5]),
            'jenis': jenis,
        })
    return data


def resolve_opd(conn, excel_opd_norm):
    """Cari OPD di DB dari nama Excel (alias + normalisasi)."""
    alias = OPD_ALIAS.get(excel_opd_norm, excel_opd_norm)
    # cari di cache opd_ids
    return alias


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()

    print('== Parse Excel ==')
    data = parse_excel(EXCEL)
    print(f'  total baris: {len(data)}')
    by_opd = defaultdict(list)
    for d in data:
        by_opd[d['opd']].append(d)
    print(f'  total OPD: {len(by_opd)}')

    if args.dry_run:
        for o, rows in sorted(by_opd.items()):
            print(f'    {o[:50]:50} rows={len(rows):4} abk={sum(r["abk"] for r in rows):5}')
        return

    conn = psycopg2.connect(**DB)
    cur = conn.cursor()

    # Ambil semua unit + jabatan yang sudah ada
    cur.execute("SELECT id, opd_id, upper(replace(replace(nama,' ',''),'','')) FROM unit")
    units_by_norm = {}
    for u_id, opd_id, u_norm in cur.fetchall():
        units_by_norm.setdefault((opd_id, u_norm), u_id)

    cur.execute("SELECT id, upper(replace(replace(nama,' ',''),'','')) FROM jabatan")
    jab_by_norm = {}
    for j_id, j_norm in cur.fetchall():
        jab_by_norm.setdefault(j_norm, j_id)

    cur.execute("SELECT id, nama FROM opd")
    opd_ids = {norm(n): i for i, n in cur.fetchall()}

    # Ambil mapping UNOR dari simeg_map (unorid -> unit_id sipeka)
    cur.execute("SELECT upper(m.simeg_id), m.sipeka_id FROM simeg_map m WHERE m.kind='unor'")
    unor_to_unit = {uid: sid for uid, sid in cur.fetchall()}

    ins_unit = ins_jab = ins_js = upd_js = 0
    skipped_opd = 0
    total_abk = 0
    for d in data:
        opd_norm = d['opd']
        # alias
        alias = OPD_ALIAS.get(opd_norm, opd_norm)
        opd_id = opd_ids.get(norm(alias))
        if not opd_id:
            # cari mirip (substring)
            for k, v in opd_ids.items():
                if k in alias or alias in k:
                    opd_id = v
                    break
        if not opd_id:
            skipped_opd += 1
            continue

        # unit
        unit_norm = norm(d['unit'])
        unit_id = units_by_norm.get((opd_id, unit_norm))
        if not unit_id:
            # buat unit baru
            unit_name = d['unit']
            cur.execute(
                """INSERT INTO unit(opd_id, kode, nama, level)
                   VALUES(%s, %s, %s, 1) RETURNING id""",
                [opd_id, unit_norm, unit_name]
            )
            unit_id = cur.fetchone()[0]
            units_by_norm[(opd_id, unit_norm)] = unit_id
            ins_unit += 1

        # jabatan
        jab_norm = d['jab']
        jab_id = jab_by_norm.get(jab_norm)
        if not jab_id:
            # Cari jabatan yang nama & jenis sama (kode unik = nama_jenis)
            cur.execute(
                """SELECT id FROM jabatan WHERE upper(replace(replace(nama,' ',''),'',''))=%s AND jenis=%s LIMIT 1""",
                [jab_norm.replace(' ', ''), d['jenis']]
            )
            row = cur.fetchone()
            if row:
                jab_id = row[0]
            else:
                # Buat baru dengan kode unik (tambah timestamp bila perlu)
                kode_base = f'{jab_norm}_{d["jenis"] or "X"}'
                jab_kode = kode_base
                n = 2
                while True:
                    cur.execute("SELECT 1 FROM jabatan WHERE kode=%s LIMIT 1", [jab_kode])
                    if not cur.fetchone():
                        break
                    jab_kode = f'{kode_base}_{n}'
                    n += 1
                cur.execute(
                    """INSERT INTO jabatan(kode, nama, kelas, jenis)
                       VALUES(%s, %s, %s, %s) RETURNING id""",
                    [jab_kode, d['jab'], None, d['jenis']]
                )
                jab_id = cur.fetchone()[0]
            jab_by_norm[jab_norm] = jab_id
            ins_jab += 1

        # simeg_unor_id via simeg_map: cari UNOR yang sipeka_id=unit_id
        unor_id = None
        # cari di map: unit_id -> unor (reverse dari unor_to_unit)
        for uid, sid in unor_to_unit.items():
            if sid == unit_id:
                unor_id = uid
                break

        # upsert jabatan_satuan
        cur.execute(
            """SELECT id, abk FROM jabatan_satuan
               WHERE opd_id=%s AND COALESCE(grup_unit_id,unit_id)=%s AND jabatan_id=%s""",
            [opd_id, unit_id, jab_id]
        )
        row = cur.fetchone()
        if row:
            if row[1] != d['abk']:
                cur.execute("UPDATE jabatan_satuan SET abk=%s WHERE id=%s", [d['abk'], row[0]])
                upd_js += 1
        else:
            cur.execute(
                """INSERT INTO jabatan_satuan(jabatan_id, unit_id, opd_id, abk, simeg_unor_id)
                   VALUES(%s,%s,%s,%s,%s)""",
                [jab_id, unit_id, opd_id, d['abk'], unor_id]
            )
            ins_js += 1
        total_abk += d['abk']

    conn.commit()
    print(f'== Hasil ==')
    print(f'  unit baru: {ins_unit}')
    print(f'  jabatan baru: {ins_jab}')
    print(f'  js insert: {ins_js}')
    print(f'  js update abk: {upd_js}')
    print(f'  total ABK: {total_abk}')
    print(f'  OPD di-skip: {skipped_opd}')
    conn.close()


if __name__ == '__main__':
    main()