#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
FASE 9: Tambah jabatan struktural + final relink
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

def main():
    c = conn()
    cur = c.cursor()

    # 1. Tambah unit STAF AHLI yang belum ada
    print("== 1. Tambah unit STAF AHLI ==")
    cur.execute("SELECT id FROM unit WHERE opd_id=%s AND level=0", [SKD_ID])
    root_unit = cur.fetchone()[0]

    staf_units = [
        "STAF AHLI BIDANG EKONOMI, PEMBANGUNAN DAN KEUANGAN",
        "STAF AHLI BIDANG KEMASYARAKATAN DAN SUMBER DAYA MANUSIA",
    ]
    for uname in staf_units:
        if not any(norm_unit(uname) == norm_unit(r[0]) for r in cur.execute("SELECT upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID]).fetchall()):
            cur.execute("""
                INSERT INTO unit (opd_id, parent_id, nama, level)
                VALUES (%s, %s, %s, 1) RETURNING id
            """, [SKD_ID, root_unit, uname])
            print(f"  Dibuat: {uname}")

    # 2. Tambah jabatan struktural dari ASN yang belum ada di jabatan_satuan
    print("\n== 2. Tambah jabatan struktural dari ASN ==")
    cur.execute("""
        SELECT DISTINCT raw_data->>'jabatannama' AS jab
        FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
          AND raw_data->>'jenisjabatan' LIKE '%%STRUKTURAL%%'
    """)
    struk_jabs = cur.fetchall()
    print(f"  Jabatan struktural dari ASN: {len(struk_jabs)}")

    # Cache unit
    cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID])
    unit_by_norm = {norm_unit(n): uid for uid, n in cur.fetchall()}

    # Cache jabatan
    cur.execute("SELECT id, upper(nama) FROM jabatan")
    jab_by_norm = {re.sub(r'^JFUNGSIONAL\s+', '', re.sub(r'^JF\s+', '', jn)): jid for jid, jn in cur.fetchall()}

    added = 0
    for (jab_name,) in struk_jabs:
        jab_name_upper = jab_name.upper()
        if jab_by_norm.get(jab_name_upper):
            continue  # Sudah ada di jabatan table

        # Buat jabatan baru
        cur.execute("INSERT INTO jabatan (kode, nama, jenis) VALUES (%s, %s, 'Struktural') RETURNING id",
                    [jab_name_upper, jab_name_upper])
        new_jid = cur.fetchone()[0]
        jab_by_norm[jab_name_upper] = new_jid
        added += 1
        print(f"  Jabatan dibuat: {jab_name_upper} -> {new_jid}")

    # 3. Cari jabatan_satuan yang cocok untuk ASN struktural
    # Pattern: jabatan_satuan dengan unit_id = unit_asn, jabatan_id = jabatan_id_struktur
    print("\n== 3. Tambah jabatan_satuan untuk jabatan struktural ==")
    cur.execute("""
        SELECT DISTINCT
          raw_data->>'unornama' AS unor,
          raw_data->>'jabatannama' AS jab
        FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
          AND raw_data->>'jenisjabatan' LIKE '%%STRUKTURAL%%'
          AND raw_data->>'jabatannama' NOT IN (
            SELECT j.nama FROM jabatan_satuan js
            JOIN jabatan j ON j.id = js.jabatan_id
            WHERE js.opd_id = %s AND js.jabatan_id IN (
              SELECT id FROM jabatan WHERE upper(nama) LIKE '%%KEPALA BAGIAN%%'
            )
          )
    """, [SKD_ID])
    need_js = cur.fetchall()
    print(f"  Jabatan struktural yang perlu jabatan_satuan: {len(need_js)}")

    added_js = 0
    for unor, jab in need_js:
        unit_id = unit_by_norm.get(norm_unit(unor))
        jab_id = jab_by_norm.get(jab.upper())
        if unit_id and jab_id:
            # Cek apakah sudah ada
            cur.execute("""
                SELECT 1 FROM jabatan_satuan
                WHERE opd_id=%s AND unit_id=%s AND jabatan_id=%s LIMIT 1
            """, [SKD_ID, unit_id, jab_id])
            if not cur.fetchone():
                cur.execute("""
                    INSERT INTO jabatan_satuan (jabatan_id, unit_id, opd_id, abk, no,
                        grup_unit_id, is_auto, slot_source, slot_status, urut_grup)
                    VALUES (%s, %s, %s, 1, 1, %s, false, 'peta', 'active', 1)
                """, [jab_id, unit_id, SKD_ID, unit_id])
                added_js += 1
                print(f"  Jabatan_satuan ditambah: {unor}/{jab}")

    # 4. Final relink ASN
    print("\n== 4. Final relink ASN ==")
    cur.execute("""
        SELECT nip, raw_data->>'unornama' AS unor, raw_data->>'jabatannama' AS jab
        FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
          AND jabatan_satuan_id IS NULL
    """)
    asn_to_link = cur.fetchall()

    linked = 0
    failed = []
    for nip, unor, jabnama in asn_to_link:
        unit_norm = norm_unit(unor)
        unit_id = unit_by_norm.get(unit_norm)
        if not unit_id:
            failed.append((nip, f"UNIT: {unor}", "unit_not_found"))
            continue

        # Cari jabatan (normal)
        jab_norm = re.sub(r'^JFUNGSIONAL\s+', '', re.sub(r'^JF\s+', '', jabnama.upper()))
        jab_id = jab_by_norm.get(jab_norm)
        if not jab_id:
            failed.append((nip, f"JABATAN: {jabnama}", "jabatan_not_found"))
            continue

        # Cari jabatan_satuan
        cur.execute("""
            SELECT id FROM jabatan_satuan
            WHERE opd_id=%s AND unit_id=%s AND jabatan_id=%s LIMIT 1
        """, [SKD_ID, unit_id, jab_id])
        r = cur.fetchone()
        if r:
            cur.execute("UPDATE asn SET jabatan_satuan_id=%s, unit_id=%s WHERE nip=%s",
                        [r[0], unit_id, nip])
            linked += 1
        else:
            failed.append((nip, f"{unor}/{jabnama}", "js_not_found"))

    print(f"ASN di-link: {linked}")
    if failed:
        print(f"Gagal: {len(failed)}")
        for f in failed[:10]:
            print(f"  {f}")

    # Hitung bezetting
    print("\n== 5. Hitung bezetting ==")
    cur.execute("""
        UPDATE jabatan_satuan js
        SET
          bezetting_pns = COALESCE((SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND jenis='PNS'), 0),
          bezetting_pppk = COALESCE((SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND jenis='PPPK'), 0),
          bezetting_cpns = COALESCE((SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND jenis='CPNS'), 0)
        WHERE js.opd_id=%s
    """, [SKD_ID])
    print(f"Bezetting dihitung: {cur.rowcount}")

    c.commit()
    print("\n== SELESAI ==")

if __name__ == "__main__":
    main()