#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
FASE 3-4: Buat unit baru + import jabatan_satuan dari Excel untuk SEKRETARIAT DAERAH
"""
import json
import openpyxl
import pg8000

DB = dict(host="127.0.0.1", port=5432, user="postgres", password="Bismillah29", db="sipeka")
SKD_ID = "18f454c4-7018-4055-a28d-c9c93630f85c"
EXCEL = str(ROOT / "document/output_peta_all_baru_fix_with_id.xlsx")

def conn():
    c = pg8000.connect(user=DB["user"], password=DB["password"],
                       host=DB["host"], port=DB["port"], database=DB["db"])
    c.autocommit = False
    return c

def main():
    c = conn()
    cur = c.cursor()

    # ---------- Baca Excel ----------
    print("== Baca Excel ==")
    wb = openpyxl.load_workbook(EXCEL, read_only=True, data_only=True)
    ws = wb['Sheet1']
    unor_set = {}
    rows = []
    for row in ws.iter_rows(values_only=True):
        if row[0] == 'No':
            continue
        no, jabatan, kelas, jenis, abk, ket, unor_induk, unor, unor_induk_id, unor_id, jabatan_id = row
        if unor_induk and 'SEKRETARIAT DAERAH' in str(unor_induk).upper():
            ukey = (str(unor).upper(), str(unor_id).upper())
            if ukey not in unor_set:
                unor_set[ukey] = {'nama': str(unor).upper(), 'unor_id': str(unor_id).upper(), 'jab_count': 0}
            unor_set[ukey]['jab_count'] += 1
            rows.append({
                'no': no, 'jabatan': str(jabatan).upper(),
                'kelas': kelas, 'jenis': jenis,
                'abk': int(abk) if abk else 0,
                'unor_induk': str(unor_induk).upper(),
                'unor': str(unor).upper(),
                'unor_induk_id': str(unor_induk_id).upper() if unor_induk_id else None,
                'unor_id': str(unor_id).upper() if unor_id else None,
                'jabatan_id': str(jabatan_id).upper() if jabatan_id else None,
            })
    print(f"  baris Excel SKD: {len(rows)}, unique Unor: {len(unor_set)}")
    for (nama, uid), d in sorted(unor_set.items()):
        print(f"  {d['jab_count']:3d}  {nama:55s}  {uid}")

    # ---------- FASE 3a: Buat unit baru ----------
    print("\n== FASE 3a: Buat unit baru ==")
    # Root unit SKD (unit yang nama-nya sama dengan opd)
    cur.execute("SELECT id FROM unit WHERE opd_id=%s AND upper(nama)='SEKRETARIAT DAERAH'", [SKD_ID])
    r = cur.fetchone()
    if not r:
        cur.execute("INSERT INTO unit (opd_id, nama, level) VALUES (%s, 'SEKRETARIAT DAERAH', 0) RETURNING id", [SKD_ID])
        r = cur.fetchone()
    root_unit_id = r[0]
    print(f"  Root unit SKD: {root_unit_id}")

    # Cache unit yang sudah ada
    cur.execute("SELECT id, opd_id, upper(nama) FROM unit")
    unit_by_key = {}
    for uid, uopd, unama in cur.fetchall():
        unit_by_key[(str(uopd), unama)] = uid

    # Buat unit untuk setiap Unor unik dari Excel
    unit_created = 0
    for (nama, uid), d in unor_set.items():
        key = (SKD_ID, nama)
        if key in unit_by_key:
            continue
        cur.execute("INSERT INTO unit (opd_id, parent_id, nama, level) VALUES (%s, %s, %s, 1) RETURNING id",
                    [SKD_ID, root_unit_id, nama])
        new_uid = cur.fetchone()[0]
        unit_by_key[key] = new_uid
        unit_created += 1
    print(f"  Unit baru dibuat: {unit_created}")

    # FASE 3b: simeg_map kind='unor' untuk setiap unit
    print("\n== FASE 3b: simeg_map (unor) ==")
    unor_mapped = 0
    for (nama, uid), d in unor_set.items():
        key = (SKD_ID, nama)
        if key not in unit_by_key:
            continue
        unit_id = unit_by_key[key]
        cur.execute("""
            INSERT INTO simeg_map (kind, simeg_id, sipeka_id, nama, sumber)
            VALUES ('unor', %s, %s, %s, 'manual')
            ON CONFLICT (kind, simeg_id) DO UPDATE SET
              sipeka_id = EXCLUDED.sipeka_id, sumber = 'manual', review = false
            RETURNING 1
        """, [uid, unit_id, nama])
        r2 = cur.fetchone()
        if r2:
            unor_mapped += 1
    print(f"  simeg_map unor: {unor_mapped}")

    # simeg_map kind='unorinduk' (OPD level)
    print("\n== FASE 3c: simeg_map (unorinduk) ==")
    # UnorInduk = SEKRETARIAT DAERAH, id = 8ae483a57e4c7d26017e56a0df3f3d3a
    cur.execute("""
        INSERT INTO simeg_map (kind, simeg_id, sipeka_id, nama, sumber)
        VALUES ('unorinduk', '8AE483A57E4C7D26017E56A0DF3F3D3A', %s, 'SEKRETARIAT DAERAH', 'manual')
        ON CONFLICT (kind, simeg_id) DO UPDATE SET
          sipeka_id = EXCLUDED.sipeka_id, sumber = 'manual', review = false
    """, [SKD_ID])
    print("  simeg_map unorinduk: 1")

    # ---------- FASE 4: Buat jabatan_satuan ----------
    print("\n== FASE 4: Buat jabatan_satuan ==")
    # Cache jabatan
    cur.execute("SELECT id, upper(nama) FROM jabatan")
    jab_by_name = {}
    for jid, jnama in cur.fetchall():
        jab_by_name[jnama] = jid

    # Hitung urut_grup dan no
    urut_counter = {}
    no_counter = {}
    total_abk = 0
    js_created = 0

    for i, r in enumerate(rows):
        # Cari unit_id
        ukey = (SKD_ID, r['unor'])
        if ukey not in unit_by_key:
            continue
        unit_id = unit_by_key[ukey]

        # Cari jabatan_id
        jid = jab_by_name.get(r['jabatan'])
        if jid is None:
            # Buat jabatan baru jika tidak ada
            cur.execute("INSERT INTO jabatan (kode, nama, kelas, jenis) VALUES (%s, %s, %s, %s) RETURNING id",
                        [r['jabatan'], r['jabatan'], r['kelas'], r['jenis']])
            jid = cur.fetchone()[0]

        # Hitung urut_grup (per unit)
        grp_key = unit_id
        if grp_key not in urut_counter:
            urut_counter[grp_key] = len(urut_counter) + 1
        urut = urut_counter[grp_key]
        no_counter[grp_key] = no_counter.get(grp_key, 0) + 1
        no_val = no_counter[grp_key]

        total_abk += r['abk']

        cur.execute("""
            INSERT INTO jabatan_satuan (jabatan_id, unit_id, opd_id, abk, no,
                grup_unit_id, simeg_unor_id, simeg_unorinduk_id, simeg_jabatan_id,
                is_auto, slot_source, slot_status, urut_grup)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, false, 'peta', 'active', %s)
        """, [
            jid, unit_id, SKD_ID, r['abk'], no_val,
            unit_id, r['unor_id'], r['unor_induk_id'], r['jabatan_id'],
            urut
        ])
        js_created += 1

    print(f"  jabatan_satuan baru: {js_created}, total ABK: {total_abk}")

    c.commit()
    print("\n== FASE 3-4 SELESAI (committed) ==")

if __name__ == "__main__":
    main()
