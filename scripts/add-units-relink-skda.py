#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
FASE 6: Tambah unit yang hilang + relink ASN lengkap
"""
import json
import pg8000

DB = dict(host="127.0.0.1", port=5432, user="postgres", password="Bismillah29", db="sipeka")
SKD_ID = "18f454c4-7018-4055-a28d-c9c93630f85c"

def conn():
    c = pg8000.connect(user=DB["user"], password=DB["password"],
                       host=DB["host"], port=DB["port"], database=DB["db"])
    c.autocommit = False
    return c

def main():
    c = conn()
    cur = c.cursor()

    # Unit yang harus ada dari Excel
    units_needed = [
        "BAGIAN ADMINISTRASI PEMBANGUNAN",
        "BAGIAN HUKUM",
        "BAGIAN KESEJAHTERAHAN RAKYAT",
        "BAGIAN ORGANISASI",
        "BAGIAN PENGADAAN BARANG DAN JASA",
        "BAGIAN PEREKONOMIAN",
        "BAGIAN PERENCANAAN DAN KEUANGAN",
        "BAGIAN TATA PEMERINTAHAN",
        "BAGIAN UMUM",
        "SUB BAGIAN KEUANGAN",
        "SUB BAGIAN PERENCANAAN",
        "SUB BAGIAN PROTOKOL, DOKUMENTASI, DAN KOMUNIKASI PIMPINAN",
        "SUB BAGIAN TATA USAHA PIMPINAN, STAF AHLI DAN KEPEGAWAIAN",
    ]

    # Ambil unit yang sudah ada
    cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID])
    existing = {n: uid for uid, n in cur.fetchall()}
    print(f"Unit sudah ada: {list(existing.keys())}")

    # Buat unit yang belum ada
    # Root unit
    cur.execute("SELECT id FROM unit WHERE opd_id=%s AND level=0", [SKD_ID])
    root_unit = cur.fetchone()[0]

    created = 0
    for uname in units_needed:
        if uname not in existing:
            cur.execute("""
                INSERT INTO unit (opd_id, parent_id, nama, level)
                VALUES (%s, %s, %s, 1) RETURNING id
            """, [SKD_ID, root_unit, uname])
            new_id = cur.fetchone()[0]
            existing[uname] = new_id
            created += 1
            print(f"  dibuat: {uname} -> {new_id}")

    # simeg_map untuk unit baru
    import openpyxl
    wb = openpyxl.load_workbook(str(ROOT / 'document/output_peta_all_baru_fix_with_id.xlsx'), read_only=True, data_only=True)
    ws = wb['Sheet1']
    unor_map = {}
    for row in ws.iter_rows(values_only=True):
        if row[0] == 'No': continue
        no, jabatan, kelas, jenis, abk, ket, unor_induk, unor, unor_induk_id, unor_id, jabatan_id = row
        if unor_induk and 'SEKRETARIAT DAERAH' in str(unor_induk).upper():
            ukey = str(unor).upper()
            if ukey not in unor_map and ukey in existing:
                unor_map[ukey] = str(unor_id).upper()

    for fname, fnor_id in unor_map.items():
        # Update atau insert simeg_map
        unit_id = existing[fname]
        cur.execute("""
            INSERT INTO simeg_map (kind, simeg_id, sipeka_id, nama, sumber)
            VALUES ('unor', %s, %s, %s, 'manual')
            ON CONFLICT (kind, simeg_id) DO UPDATE SET
              sipeka_id = EXCLUDED.sipeka_id, sumber = 'manual', review = false
        """, [fnor_id, unit_id, fname])

    print(f"\nUnit baru: {created}, simeg_map unor: {len(unor_map)}")

    # Relink ASN dengan normalisasi
    print("\n== Relink ASN ==")
    # Cache jabatan
    cur.execute("SELECT id, upper(nama) FROM jabatan")
    jab_by_name = {}
    for jid, jnama in cur.fetchall():
        jab_by_name[jnama] = jid

    cur.execute("""
        SELECT nip, raw_data->>'unornama' AS unor, raw_data->>'jabatannama' AS jab
        FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
          AND jabatan_satuan_id IS NULL
    """)
    asn_to_link = cur.fetchall()
    print(f"ASN yang harus di-link: {len(asn_to_link)}")

    def norm(s):
        s = s.upper().strip()
        s = s.replace('SEKRETARIAT DAERAH', '').strip()
        s = s.replace('SEKRETARIAT', '').strip()
        return s

    linked = 0
    failed = []
    for nip, unor, jabnama in asn_to_link:
        unit_norm = norm(unor)
        unit_id = existing.get(unit_norm)
        if not unit_id:
            failed.append((nip, unor, "unit_not_found"))
            continue

        jab_id = jab_by_name.get(jabnama.upper())
        if not jab_id:
            failed.append((nip, jabnama, "jabatan_not_found"))
            continue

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

    # Hitung bezetting ulang
    print("\n== Hitung Bezeting ==")
    cur.execute("""
        UPDATE jabatan_satuan js
        SET
          bezetting_pns = COALESCE(
            (SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND jenis='PNS'), 0),
          bezetting_pppk = COALESCE(
            (SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND jenis='PPPK'), 0),
          bezetting_cpns = COALESCE(
            (SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND jenis='CPNS'), 0)
        WHERE js.opd_id=%s
    """, [SKD_ID])
    print(f"Bezetting dihitung: {cur.rowcount}")

    c.commit()
    print("\n== SELESAI ==")

if __name__ == "__main__":
    main()