#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
sync-skda-v3.py — Rebuild lengkap data SEKRETARIAT DAERAH dari Excel.
- Backup
- Hapus semua data lama SKD
- Import SEMUA baris Excel sekretariat (unor_induk OR unor related)
- Struktural masuk ke unor masing-masing
- Urut_grup & no persis urutan Excel
- Relink ASN
- Hitung bezetting
- Verifikasi
"""
import openpyxl
import pg8000
import re
import json
import sys
from datetime import datetime

DB = dict(host="127.0.0.1", port=5432, user="postgres", password="Bismillah29", db="sipeka")
SKD_ID = "18f454c4-7018-4055-a28d-c9c93630f85c"
EXCEL = str(ROOT / "document/output_peta_all_baru_fix_with_id.xlsx")
BAK = "20261118"

def conn():
    c = pg8000.connect(user=DB["user"], password=DB["password"],
                       host=DB["host"], port=DB["port"], database=DB["db"])
    c.autocommit = False
    return c

def norm_unit(s):
    s = (s or '').upper().strip()
    s = re.sub(r'SEKRETARIAT DAERAH', '', s)
    s = re.sub(r'SEKRETARIS DAERAH', '', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s

def norm_jab(s):
    s = (s or '').upper().strip()
    s = re.sub(r'^JFUNGSIONAL\s+', '', s)
    s = re.sub(r'^JF\s+', '', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s

# ---------------------------------------------------------------------------
# 1. BACA EXCEL
# ---------------------------------------------------------------------------
print("=" * 70)
print("FASE 1: BACA EXCEL — SEMUA BARIS SEKRETARIAT DAERAH")
print("=" * 70)

wb = openpyxl.load_workbook(EXCEL, read_only=True, data_only=True)
ws = wb['Sheet1']

excel_rows = []
for row in ws.iter_rows(values_only=True):
    if row[0] == 'No':
        continue
    no, jabatan, kelas, jenis, abk, ket, unor_induk, unor, unor_induk_id, unor_id, jabatan_id = row
    ui = str(unor_induk).upper() if unor_induk else ''
    un = str(unor).upper() if unor else ''
    # Ambil semua baris terkait sekretariat daerah
    is_skd = ('SEKRETARIAT DAERAH' in ui) or ('SEKRETARIS DAERAH' in un) or ('SEKRETARIAT DAERAH' in un)
    if is_skd:
        excel_rows.append({
            'no': no,
            'jabatan': str(jabatan).upper().strip(),
            'kelas': kelas,
            'jenis': str(jenis).strip() if jenis else '',
            'abk': int(abk) if abk else 0,
            'unor_induk': str(unor_induk).upper().strip() if unor_induk else '',
            'unor': un,
            'unor_induk_id': str(unor_induk_id).upper() if unor_induk_id else None,
            'unor_id': str(unor_id).upper() if unor_id else None,
            'jabatan_id': str(jabatan_id).upper() if jabatan_id else None,
        })

excel_rows.sort(key=lambda r: r['no'])
print(f"  Total baris: {len(excel_rows)}")
print(f"  Range No: {excel_rows[0]['no']} - {excel_rows[-1]['no']}")

# Hitung per unor
from collections import Counter
unor_counts = Counter(r['unor'] for r in excel_rows)
print(f"\n  Per unor ({len(unor_counts)} unik):")
for unor, cnt in sorted(unor_counts.items(), key=lambda x: min(r['no'] for r in excel_rows if r['unor']==x[0])):
    print(f"    {unor:70s} {cnt:3d}")

# Urutan grup (urut kemunculan unor di Excel)
grp_order = []
seen_unor = set()
for r in excel_rows:
    if r['unor'] not in seen_unor:
        grp_order.append(r['unor'])
        seen_unor.add(r['unor'])
print(f"\n  Urut grup (urutan kemunculan Excel):")
for i, u in enumerate(grp_order, 1):
    print(f"    {i:2d}. {u}")

# ---------------------------------------------------------------------------
# 2. KONEKSI DB
# ---------------------------------------------------------------------------
c = conn()
cur = c.cursor()

# ---------------------------------------------------------------------------
# 3. BACKUP
# ---------------------------------------------------------------------------
print("\n" + "=" * 70)
print("FASE 2: BACKUP")
print("=" * 70)
for tbl in ('jabatan_satuan', 'unit', 'asn', 'simeg_map'):
    cur.execute(f"DROP TABLE IF EXISTS {tbl}_bak_{BAK}")
    cur.execute(f"CREATE TABLE {tbl}_bak_{BAK} AS SELECT * FROM {tbl}")
    cur.execute(f"SELECT count(*) FROM {tbl}_bak_{BAK}")
    print(f"  {tbl}_bak_{BAK}: {cur.fetchone()[0]} baris")

# ---------------------------------------------------------------------------
# 4. HAPUS DATA LAMA SKD
# ---------------------------------------------------------------------------
print("\n" + "=" * 70)
print("FASE 3: HAPUS DATA LAMA SEKRETARIAT DAERAH")
print("=" * 70)

# 4a. Unlink ASN
cur.execute("""
    UPDATE asn SET jabatan_satuan_id=NULL, unit_id=NULL
    WHERE jabatan_satuan_id IN (SELECT id FROM jabatan_satuan WHERE opd_id=%s)
""", [SKD_ID])
print(f"  ASN di-unlink: {cur.rowcount}")

# 4b. Hapus jabatan_satuan
cur.execute("DELETE FROM jabatan_satuan WHERE opd_id=%s", [SKD_ID])
print(f"  jabatan_satuan dihapus: {cur.rowcount}")

# 4c. Hapus simeg_map terkait SKD
cur.execute("""
    DELETE FROM simeg_map
    WHERE kind='unorinduk' AND sipeka_id=%s
    OR sipeka_id IN (SELECT id FROM unit WHERE opd_id=%s)
""", [SKD_ID, SKD_ID])
print(f"  simeg_map dihapus: {cur.rowcount}")

# 4d. Hapus unit level>0 SKD (pertahankan root)
cur.execute("DELETE FROM unit WHERE opd_id=%s AND level>0", [SKD_ID])
print(f"  unit sub dihapus: {cur.rowcount}")

# Root unit
cur.execute("SELECT id FROM unit WHERE opd_id=%s AND level=0", [SKD_ID])
r = cur.fetchone()
if not r:
    cur.execute("INSERT INTO unit (opd_id, nama, level) VALUES (%s, 'SEKRETARIAT DAERAH', 0) RETURNING id", [SKD_ID])
    r = cur.fetchone()
root_unit = str(r[0])
print(f"  Root unit: {root_unit}")

# ---------------------------------------------------------------------------
# 5. BUAT UNIT
# ---------------------------------------------------------------------------
print("\n" + "=" * 70)
print("FASE 4: BUAT UNIT DARI EXCEL")
print("=" * 70)

unit_by_norm = {}  # norm_unit -> unit_id
cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s AND level=0", [SKD_ID])
for uid, unama in cur.fetchall():
    unit_by_norm[norm_unit(unama)] = str(uid)

created_units = 0
# Buat unit untuk semua unor unik (termasuk SEKRETARIS DAERAH yang jadi parent)
for unor in grp_order:
    u_norm = norm_unit(unor)
    if u_norm in unit_by_norm:
        continue
    cur.execute("""
        INSERT INTO unit (opd_id, parent_id, nama, level)
        VALUES (%s, %s, %s, 1) RETURNING id
    """, [SKD_ID, root_unit, u_norm])
    new_uid = str(cur.fetchone()[0])
    unit_by_norm[u_norm] = new_uid
    created_units += 1

print(f"  Unit dibuat: {created_units}")
print(f"  Total unit: {len(unit_by_norm)}")

# simeg_map kind='unor'
unor_id_map = {}  # norm_unit -> unor_id dari Excel
for r_ in excel_rows:
    u_norm = norm_unit(r_['unor'])
    if r_['unor_id'] and u_norm not in unor_id_map:
        unor_id_map[u_norm] = r_['unor_id']

mapped = 0
for u_norm, uid in unit_by_norm.items():
    if u_norm in unor_id_map:
        cur.execute("""
            INSERT INTO simeg_map (kind, simeg_id, sipeka_id, nama, sumber)
            VALUES ('unor', %s, %s, %s, 'manual')
            ON CONFLICT (kind, simeg_id) DO UPDATE SET
              sipeka_id = EXCLUDED.sipeka_id, sumber='manual', review=false
        """, [unor_id_map[u_norm], uid, u_norm])
        mapped += 1

# simeg_map kind='unorinduk'
cur.execute("""
    INSERT INTO simeg_map (kind, simeg_id, sipeka_id, nama, sumber)
    VALUES ('unorinduk', '8AE483A57E4C7D26017E56A0DF3F3D3A', %s, 'SEKRETARIAT DAERAH', 'manual')
    ON CONFLICT (kind, simeg_id) DO UPDATE SET
      sipeka_id = EXCLUDED.sipeka_id, sumber='manual', review=false
""", [SKD_ID])
print(f"  simeg_map unor: {mapped}, unorinduk: 1")

# ---------------------------------------------------------------------------
# 6. BUAT JABATAN_SATUAN (persis urutan Excel)
# ---------------------------------------------------------------------------
print("\n" + "=" * 70)
print("FASE 5: BUAT JABATAN_SATUAN")
print("=" * 70)

# Cache jabatan
jab_by_norm = {}
cur.execute("SELECT id, upper(nama) FROM jabatan")
for jid, jnama in cur.fetchall():
    jab_by_norm[norm_jab(jnama)] = str(jid)

grp_no = {u: i+1 for i, u in enumerate(grp_order)}  # grup_no per unor
no_counter = {}  # per unit -> nomor urut
created_js = 0
total_abk = 0

for r_ in excel_rows:
    u_norm = norm_unit(r_['unor'])
    unit_id = unit_by_norm.get(u_norm)
    if not unit_id:
        # Buat unit baru jika belum ada
        cur.execute("""
            INSERT INTO unit (opd_id, parent_id, nama, level)
            VALUES (%s, %s, %s, 1) RETURNING id
        """, [SKD_ID, root_unit, u_norm])
        unit_id = str(cur.fetchone()[0])
        unit_by_norm[u_norm] = unit_id

    # Cari jabatan
    j_norm = norm_jab(r_['jabatan'])
    j_id = jab_by_norm.get(j_norm)
    if not j_id:
        cur.execute("""
            INSERT INTO jabatan (kode, nama, kelas, jenis)
            VALUES (%s, %s, %s, %s) RETURNING id
        """, [j_norm, j_norm, r_['kelas'], r_['jenis']])
        j_id = str(cur.fetchone()[0])
        jab_by_norm[j_norm] = j_id

    # Hitung no per unit
    if unit_id not in no_counter:
        no_counter[unit_id] = 0
    no_counter[unit_id] += 1
    no_val = no_counter[unit_id]

    urut_grup = grp_no.get(u_norm, 9999)

    cur.execute("""
        INSERT INTO jabatan_satuan (
            jabatan_id, unit_id, opd_id, abk, no,
            grup_unit_id, simeg_unor_id, simeg_unorinduk_id, simeg_jabatan_id,
            is_auto, slot_source, slot_status, urut_grup
        )
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, false, 'peta', 'active', %s)
    """, [
        j_id, unit_id, SKD_ID, r_['abk'], no_val,
        unit_id, r_['unor_id'], r_['unor_induk_id'], r_['jabatan_id'],
        urut_grup,
    ])
    created_js += 1
    total_abk += r_['abk']

print(f"  Baris dibuat: {created_js}")
print(f"  Total ABK: {total_abk}")

# ---------------------------------------------------------------------------
# 7. RELINK ASN
# ---------------------------------------------------------------------------
print("\n" + "=" * 70)
print("FASE 6: RELINK ASN")
print("=" * 70)

# Cache jabatan_satuan per (unit, jabatan)
cur.execute("""
    SELECT id, unit_id, jabatan_id FROM jabatan_satuan WHERE opd_id=%s
""", [SKD_ID])
js_map = {}
for jsid, uid, jid in cur.fetchall():
    js_map[(str(uid), str(jid))] = str(jsid)

# Cache unit & jabatan
cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID])
unit_by_norm = {}
for uid, unama in cur.fetchall():
    unit_by_norm[norm_unit(unama)] = str(uid)

cur.execute("SELECT id, upper(nama) FROM jabatan")
jab_by_norm = {}
for jid, jnama in cur.fetchall():
    jab_by_norm[norm_jab(jnama)] = str(jid)

# Ambil ASN SKD yang belum ter-link
cur.execute("""
    SELECT nip,
           COALESCE(raw_data->>'unornama','') AS unor,
           COALESCE(raw_data->>'jabatannama','') AS jab
    FROM asn
    WHERE (raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
       OR  raw_data->>'unornama' ILIKE '%%SEKRETARIS DAERAH%%'
       OR  raw_data->>'unorinduknama' ILIKE '%%SEKRETARIS DAERAH%%')
      AND jabatan_satuan_id IS NULL
""")
asn_to_link = cur.fetchall()
print(f"  ASN yang harus di-link: {len(asn_to_link)}")

linked = 0
failed = []
for nip, unor, jab in asn_to_link:
    u_norm = norm_unit(unor)
    unit_id = unit_by_norm.get(u_norm)
    if not unit_id:
        failed.append((nip, f"unit: {unor}"))
        continue
    j_norm = norm_jab(jab)
    j_id = jab_by_norm.get(j_norm)
    if not j_id:
        failed.append((nip, f"jabatan: {jab}"))
        continue
    jsid = js_map.get((unit_id, j_id))
    if not jsid:
        failed.append((nip, f"js: {unor}/{jab}"))
        continue
    cur.execute("UPDATE asn SET jabatan_satuan_id=%s, unit_id=%s WHERE nip=%s", [jsid, unit_id, nip])
    linked += 1

print(f"  ASN di-link: {linked}")
if failed:
    print(f"  Gagal: {len(failed)}")
    for f in failed[:10]:
        print(f"    {f}")

# ---------------------------------------------------------------------------
# 8. HITUNG BEZETTING
# ---------------------------------------------------------------------------
print("\n" + "=" * 70)
print("FASE 7: HITUNG BEZETTING")
print("=" * 70)

cur.execute("""
    UPDATE jabatan_satuan js SET
      bezetting_pns  = (SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND asn.jenis='PNS'),
      bezetting_cpns = (SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND asn.jenis='CPNS'),
      bezetting_pppk = (SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND asn.jenis='PPPK')
    WHERE js.opd_id=%s
""", [SKD_ID])
print(f"  Bezetting dihitung: {cur.rowcount} baris")

# Cap struktural = 1
cur.execute("""
    UPDATE jabatan_satuan js
    SET
      bezetting_pns  = LEAST(js.bezetting_pns, 1),
      bezetting_cpns = 0,
      bezetting_pppk = 0
    WHERE js.opd_id=%s
      AND js.jabatan_id IN (SELECT id FROM jabatan WHERE jenis='Struktural')
""", [SKD_ID])
print(f"  Struktural di-cap: {cur.rowcount} baris")

# ---------------------------------------------------------------------------
# 9. VERIFIKASI
# ---------------------------------------------------------------------------
print("\n" + "=" * 70)
print("FASE 8: VERIFIKASI")
print("=" * 70)

cur.execute("SELECT count(*) FROM jabatan_satuan WHERE opd_id=%s", [SKD_ID])
js_count = cur.fetchone()[0]

cur.execute("SELECT COALESCE(sum(abk),0) FROM jabatan_satuan WHERE opd_id=%s", [SKD_ID])
abk_sum = cur.fetchone()[0]

cur.execute("""
    SELECT count(*) FROM asn
    WHERE (raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
       OR  raw_data->>'unornama' ILIKE '%%SEKRETARIS DAERAH%%'
       OR  raw_data->>'unorinduknama' ILIKE '%%SEKRETARIS DAERAH%%')
      AND jabatan_satuan_id IS NOT NULL
""")
asn_linked = cur.fetchone()[0]

cur.execute("""
    SELECT count(*) FROM asn
    WHERE (raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
       OR  raw_data->>'unornama' ILIKE '%%SEKRETARIS DAERAH%%'
       OR  raw_data->>'unorinduknama' ILIKE '%%SEKRETARIS DAERAH%%')
      AND jabatan_satuan_id IS NULL
""")
asn_unlinked = cur.fetchone()[0]

cur.execute("SELECT count(*) FROM unit WHERE opd_id=%s AND level=1", [SKD_ID])
unit_count = cur.fetchone()[0]

cur.execute("""
    SELECT count(*) FROM simeg_map
    WHERE sipeka_id IN (SELECT id FROM unit WHERE opd_id=%s AND level=1)
""", [SKD_ID])
map_count = cur.fetchone()[0]

print(f"  jabatan_satuan : {js_count} (target: {created_js})")
print(f"  ABK total      : {abk_sum} (target: {total_abk})")
print(f"  ASN linked     : {asn_linked}")
print(f"  ASN unlinked   : {asn_unlinked}")
print(f"  Unit level 1   : {unit_count}")
print(f"  simeg_map unor : {map_count}")

if js_count == created_js and abk_sum == total_abk:
    print("\n  ✅ SEMUA COCOK")
else:
    print("\n  ⚠️  ADA PERBEDAAN — periksa detail")

# Detail per grup
print(f"\n  Per grup (urut_grup):")
cur.execute("""
    SELECT u.nama, u.level,
           count(js.id) AS js_count,
           COALESCE(sum(js.abk),0)::int AS abk
    FROM unit u
    LEFT JOIN jabatan_satuan js ON js.unit_id=u.id AND js.opd_id=%s
    WHERE u.opd_id=%s
    GROUP BY u.id, u.nama, u.level
    ORDER BY u.level, u.nama
""", [SKD_ID, SKD_ID])
for nama, level, js_count_u, abk in cur.fetchall():
    print(f"    L{level} {nama:65s} JS={js_count_u:3d}  ABK={abk:4d}")

# ---------------------------------------------------------------------------
# 10. COMMIT
# ---------------------------------------------------------------------------
c.commit()
print("\n" + "=" * 70)
print(f"SELESAI — {datetime.now().strftime('%Y-%m-%d %H:%M:%S')} (committed)")
print("=" * 70)
