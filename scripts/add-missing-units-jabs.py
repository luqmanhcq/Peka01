#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
FASE TAMBAHAN: Tambah unit dari ASN yang belum ada
"""
import pg8000
import re

DB = dict(host="127.0.0.1", port=5432, user="postgres", password="Bismillah29", db="sipeka")
SKD_ID = "18f454c4-7018-4055-a28d-c9c93630f85c"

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

    # 1. Ambil semua unit unik dari ASN
    print("== 1. Ambil unit dari ASN ==")
    cur.execute("""
        SELECT DISTINCT raw_data->>'unornama' AS unor
        FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
    """)
    asn_units = cur.fetchall()
    print(f"  Unit di ASN: {len(asn_units)}")

    # Cache unit yang sudah ada
    cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID])
    existing = {norm_unit(n): uid for uid, n in cur.fetchall()}

    # Root unit
    cur.execute("SELECT id FROM unit WHERE opd_id=%s AND level=0", [SKD_ID])
    root_unit = cur.fetchone()[0]

    # 2. Buat unit yang belum ada
    print("\n== 2. Buat unit dari ASN ==")
    created = 0
    for (unor,) in asn_units:
        u_norm = norm_unit(unor)
        if u_norm not in existing:
            cur.execute("""
                INSERT INTO unit (opd_id, parent_id, nama, level)
                VALUES (%s, %s, %s, 1) RETURNING id
            """, [SKD_ID, root_unit, u_norm])
            new_id = cur.fetchone()[0]
            existing[u_norm] = new_id
            created += 1
            print(f"  Dibuat: {u_norm} -> {new_id}")

    print(f"  Total unit baru: {created}")

    # 3. Ambil semua jabatan dari ASN
    print("\n== 3. Tambah jabatan dari ASN ==")
    cur.execute("""
        SELECT DISTINCT raw_data->>'jabatannama' AS jab
        FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
    """)
    asn_jabs = cur.fetchall()
    print(f"  Jabatan di ASN: {len(asn_jabs)}")

    # Cache jabatan
    cur.execute("SELECT id, upper(nama) FROM jabatan")
    jab_by_norm = {norm_jab(jn): jid for jid, jn in cur.fetchall()}

    created_jab = 0
    for (jab,) in asn_jabs:
        j_norm = norm_jab(jab)
        if j_norm not in jab_by_norm:
            cur.execute("""
                INSERT INTO jabatan (kode, nama, jenis)
                VALUES (%s, %s, 'Fungsional') RETURNING id
            """, [j_norm, j_norm])
            new_id = cur.fetchone()[0]
            jab_by_norm[j_norm] = new_id
            created_jab += 1
            print(f"  Dibuat: {j_norm} -> {new_id}")

    print(f"  Jabatan baru: {created_jab}")

    # 4. Tambah jabatan_satuan untuk unit yang belum punya
    print("\n== 4. Tambah jabatan_satuan ==")
    cur.execute("""
        SELECT DISTINCT raw_data->>'unornama' AS unor, raw_data->>'jabatannama' AS jab
        FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
          AND jabatan_satuan_id IS NULL
    """)
    need_js = cur.fetchall()

    created_js = 0
    for unor, jab in need_js:
        u_norm = norm_unit(unor)
        unit_id = existing.get(u_norm)
        if not unit_id:
            continue

        j_norm = norm_jab(jab)
        jab_id = jab_by_norm.get(j_norm)
        if not jab_id:
            continue

        # Cek apakah sudah ada
        cur.execute("""
            SELECT 1 FROM jabatan_satuan
            WHERE opd_id=%s AND unit_id=%s AND jabatan_id=%s LIMIT 1
        """, [SKD_ID, unit_id, jab_id])
        if not cur.fetchone():
            cur.execute("""
                INSERT INTO jabatan_satuan (jabatan_id, unit_id, opd_id, abk, no,
                    grup_unit_id, is_auto, slot_source, slot_status, urut_grup)
                VALUES (%s, %s, %s, 0, 0, %s, false, 'manual', 'active', 999999)
            """, [jab_id, unit_id, SKD_ID, unit_id])
            created_js += 1

    print(f"  Jabatan_satuan baru: {created_js}")

    # 5. Link ASN
    print("\n== 5. Link ASN ==")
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

    # 6. Hitung bezetting
    print("\n== 6. Hitung bezetting ==")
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