#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
FASE FINAL: Import ulang dari Excel + relink ASN + hitung bezetting
"""
import json
import openpyxl
import pg8000
import re

DB = dict(host="127.0.0.1", port=5432, user="postgres", password="Bismillah29", db="sipeka")
SKD_ID = "18f454c4-7018-4055-a28d-c9c93630f85c"
EXCEL = str(ROOT / "document/output_peta_all_baru_fix_with_id.xlsx")

def conn():
    c = pg8000.connect(user=DB["user"], password=DB["password"],
                       host=DB["host"], port=DB["port"], database=DB["db"])
    c.autocommit = False
    return c

def norm_unit(s):
    s = s.upper().strip()
    s = re.sub(r'\s+SEKRETARIAT DAERAH$', '', s)
    s = re.sub(r'\s+SEKRETARIAT$', '', s)
    s = re.sub(r'SEKRETARIAT DAERAH', '', s)
    s = re.sub(r'SEKRETARIAT', '', s)
    return s.strip()

def norm_jab(s):
    s = s.upper().strip()
    s = re.sub(r'^JFUNGSIONAL\s+', '', s)
    s = re.sub(r'^JF\s+', '', s)
    return s

def main():
    c = conn()
    cur = c.cursor()

    # ---------- 1. Baca semua baris Excel untuk SKD ----------
    print("== 1. Baca Excel ==")
    wb = openpyxl.load_workbook(EXCEL, read_only=True, data_only=True)
    ws = wb['Sheet1']
    excel_rows = []
    for row in ws.iter_rows(values_only=True):
        if row[0] == 'No':
            continue
        no, jabatan, kelas, jenis, abk, ket, unor_induk, unor, unor_induk_id, unor_id, jabatan_id = row
        if unor_induk and 'SEKRETARIAT DAERAH' in str(unor_induk).upper():
            excel_rows.append({
                'no': no, 'jabatan': str(jabatan).upper(),
                'kelas': kelas, 'jenis': jenis,
                'abk': int(abk) if abk else 0,
                'unor': str(unor).upper(),
                'unor_id': str(unor_id).upper() if unor_id else None,
                'jabatan_id': str(jabatan_id).upper() if jabatan_id else None,
            })
    print(f"  Total baris: {len(excel_rows)}")

    # ---------- 2. Hapus jabatan_satuan lama untuk SKD ----------
    print("\n== 2. Hapus jabatan_satuan lama ==")
    cur.execute("""
        UPDATE asn SET jabatan_satuan_id=NULL WHERE jabatan_satuan_id IN
        (SELECT id FROM jabatan_satuan WHERE opd_id=%s)
    """, [SKD_ID])
    cur.execute("DELETE FROM jabatan_satuan WHERE opd_id=%s", [SKD_ID])
    print(f"  Dihapus: {cur.rowcount}")

    # ---------- 3. Buat unit yang belum ada ----------
    print("\n== 3. Buat unit ==")
    cur.execute("SELECT id FROM unit WHERE opd_id=%s AND level=0", [SKD_ID])
    root_unit = cur.fetchone()[0]

    # Cache unit
    cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID])
    unit_by_norm = {norm_unit(n): uid for uid, n in cur.fetchall()}

    created_units = 0
    for u in set(r['unor'] for r in excel_rows):
        u_norm = norm_unit(u)
        if u_norm not in unit_by_norm:
            cur.execute("""
                INSERT INTO unit (opd_id, parent_id, nama, level)
                VALUES (%s, %s, %s, 1) RETURNING id
            """, [SKD_ID, root_unit, u_norm])
            new_id = cur.fetchone()[0]
            unit_by_norm[u_norm] = new_id
            created_units += 1
    print(f"  Unit baru: {created_units}")

    # ---------- 4. Buat simeg_map untuk unit ----------
    print("\n== 4. Buat simeg_map (unor) ==")
    unor_map = {}
    for r in excel_rows:
        u_norm = norm_unit(r['unor'])
        if r['unor_id'] and u_norm in unit_by_norm:
            unor_map[u_norm] = r['unor_id']

    mapped = 0
    for u_norm, u_id in unor_map.items():
        cur.execute("""
            INSERT INTO simeg_map (kind, simeg_id, sipeka_id, nama, sumber)
            VALUES ('unor', %s, %s, %s, 'manual')
            ON CONFLICT (kind, simeg_id) DO UPDATE SET
              sipeka_id = EXCLUDED.sipeka_id, sumber = 'manual', review = false
        """, [u_id, unit_by_norm[u_norm], u_norm])
        mapped += 1
    print(f"  simeg_map: {mapped}")

    # ---------- 5. Buat jabatan_satuan dari Excel ----------
    print("\n== 5. Buat jabatan_satuan ==")
    # Cache jabatan
    cur.execute("SELECT id, upper(nama) FROM jabatan")
    jab_by_norm = {norm_jab(jn): jid for jid, jn in cur.fetchall()}

    created_js = 0
    total_abk = 0
    for r in excel_rows:
        u_norm = norm_unit(r['unor'])
        unit_id = unit_by_norm.get(u_norm)
        if not unit_id:
            continue

        # Cari jabatan
        j_norm = norm_jab(r['jabatan'])
        j_id = jab_by_norm.get(j_norm)
        if not j_id:
            # Buat jabatan baru
            cur.execute("""
                INSERT INTO jabatan (kode, nama, kelas, jenis)
                VALUES (%s, %s, %s, %s) RETURNING id
            """, [j_norm, j_norm, r['kelas'], r['jenis']])
            j_id = cur.fetchone()[0]

        # No
        no_val = r['no']

        cur.execute("""
            INSERT INTO jabatan_satuan (jabatan_id, unit_id, opd_id, abk, no,
                grup_unit_id, simeg_unor_id, simeg_jabatan_id,
                is_auto, slot_source, slot_status, urut_grup)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, false, 'peta', 'active', 999999)
        """, [
            j_id, unit_id, SKD_ID, r['abk'], no_val,
            unit_id, r['unor_id'], r['jabatan_id']
        ])
        created_js += 1
        total_abk += r['abk']

    print(f"  Baris dibuat: {created_js}, total ABK: {total_abk}")

    # ---------- 6. Tambah jabatan struktural dari ASN ----------
    print("\n== 6. Tambah jabatan struktural dari ASN ==")
    cur.execute("""
        SELECT DISTINCT raw_data->>'unornama' AS unor, raw_data->>'jabatannama' AS jab
        FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
          AND raw_data->>'jenisjabatan' LIKE '%%STRUKTURAL%%'
    """)
    struk_items = cur.fetchall()

    # Cache
    cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID])
    unit_by_norm = {norm_unit(n): uid for uid, n in cur.fetchall()}
    cur.execute("SELECT id, upper(nama) FROM jabatan")
    jab_by_norm = {norm_jab(jn): jid for jid, jn in cur.fetchall()}

    added_struk = 0
    for unor, jab in struk_items:
        u_norm = norm_unit(unor)
        unit_id = unit_by_norm.get(u_norm)
        if not unit_id:
            continue

        j_norm = norm_jab(jab)
        j_id = jab_by_norm.get(j_norm)
        if not j_id:
            cur.execute("""
                INSERT INTO jabatan (kode, nama, jenis)
                VALUES (%s, %s, 'Struktural') RETURNING id
            """, [j_norm, j_norm])
            j_id = cur.fetchone()[0]
            jab_by_norm[j_norm] = j_id

        # Cek apakah sudah ada
        cur.execute("""
            SELECT 1 FROM jabatan_satuan
            WHERE opd_id=%s AND unit_id=%s AND jabatan_id=%s LIMIT 1
        """, [SKD_ID, unit_id, j_id])
        if not cur.fetchone():
            cur.execute("""
                INSERT INTO jabatan_satuan (jabatan_id, unit_id, opd_id, abk, no,
                    grup_unit_id, is_auto, slot_source, slot_status, urut_grup)
                VALUES (%s, %s, %s, 1, 9999, %s, false, 'auto', 'active', 999999)
            """, [j_id, unit_id, SKD_ID, unit_id])
            added_struk += 1

    print(f"  Jabatan struktural ditambah: {added_struk}")

    # ---------- 7. Link ASN ----------
    print("\n== 7. Link ASN ==")
    cur.execute("""
        SELECT nip, raw_data->>'unornama' AS unor, raw_data->>'jabatannama' AS jab
        FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
          AND jabatan_satuan_id IS NULL
    """)
    asn_to_link = cur.fetchall()

    # Cache
    cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID])
    unit_by_norm = {norm_unit(n): uid for uid, n in cur.fetchall()}
    cur.execute("SELECT id, upper(nama) FROM jabatan")
    jab_by_norm = {norm_jab(jn): jid for jid, jn in cur.fetchall()}

    linked = 0
    for nip, unor, jab in asn_to_link:
        u_norm = norm_unit(unor)
        unit_id = unit_by_norm.get(u_norm)
        if not unit_id:
            continue

        j_norm = norm_jab(jab)
        j_id = jab_by_norm.get(j_norm)
        if not j_id:
            continue

        cur.execute("""
            SELECT id FROM jabatan_satuan
            WHERE opd_id=%s AND unit_id=%s AND jabatan_id=%s LIMIT 1
        """, [SKD_ID, unit_id, j_id])
        r = cur.fetchone()
        if r:
            cur.execute("UPDATE asn SET jabatan_satuan_id=%s, unit_id=%s WHERE nip=%s",
                        [r[0], unit_id, nip])
            linked += 1

    print(f"  ASN di-link: {linked}")

    # ---------- 8. Hitung bezetting ----------
    print("\n== 8. Hitung bezetting ==")
    cur.execute("""
        UPDATE jabatan_satuan js
        SET
          bezetting_pns = COALESCE((SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND jenis='PNS'), 0),
          bezetting_pppk = COALESCE((SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND jenis='PPPK'), 0),
          bezetting_cpns = COALESCE((SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND jenis='CPNS'), 0)
        WHERE js.opd_id=%s
    """, [SKD_ID])
    print(f"  Bezetting dihitung: {cur.rowcount}")

    c.commit()
    print("\n== SELESAI ==")

if __name__ == "__main__":
    main()