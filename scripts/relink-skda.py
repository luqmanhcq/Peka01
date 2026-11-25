#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
FASE 5b: Relink ASN dengan normalisasi nama unit
"""
import pg8000
from collections import defaultdict

DB = dict(host="127.0.0.1", port=5432, user="postgres", password="Bismillah29", db="sipeka")
SKD_ID = "18f454c4-7018-4055-a28d-c9c93630f85c"

def norm(s):
    """Normalisasi: uppercase, trim, hapus suffix SEKRETARIAT DAERAH"""
    s = s.upper().strip()
    s = s.replace('SEKRETARIAT DAERAH', '').strip()
    s = s.replace('SEKRETARIAT', '').strip()
    return s

def conn():
    c = pg8000.connect(user=DB["user"], password=DB["password"],
                       host=DB["host"], port=DB["port"], database=DB["db"])
    c.autocommit = False
    return c

def main():
    c = conn()
    cur = c.cursor()

    # Cache unit nama (normalized) -> id
    cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID])
    unit_by_name = {}
    for uid, unama in cur.fetchall():
        unit_by_name[norm(unama)] = uid

    # Cache jabatan nama -> id
    cur.execute("SELECT id, upper(nama) FROM jabatan")
    jab_by_name = {}
    for jid, jnama in cur.fetchall():
        jab_by_name[jnama] = jid

    # Ambil ASN yang belum ter-link
    cur.execute("""
        SELECT nip,
               COALESCE(raw_data->>'unornama','') AS unor,
               COALESCE(raw_data->>'jabatannama','') AS jabnama
        FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
          AND jabatan_satuan_id IS NULL
    """)
    asn_to_link = cur.fetchall()
    print(f"ASN yang harus di-link: {len(asn_to_link)}")

    # Link ASN
    linked = 0
    failed = []
    for nip, unor, jabnama in asn_to_link:
        unit_norm = norm(unor)
        unit_id = unit_by_name.get(unit_norm)
        if not unit_id:
            failed.append((nip, unor, jabnama, "unit_not_found"))
            continue

        # Cari jabatan
        jab_id = jab_by_name.get(jabnama.upper())
        if not jab_id:
            failed.append((nip, unor, jabnama, "jabatan_not_found"))
            continue

        # Cari jabatan_satuan
        cur.execute("""
            SELECT id FROM jabatan_satuan
            WHERE opd_id=%s AND unit_id=%s AND jabatan_id=%s
            LIMIT 1
        """, [SKD_ID, unit_id, jab_id])
        r = cur.fetchone()
        if r:
            cur.execute("""
                UPDATE asn
                SET jabatan_satuan_id=%s, unit_id=%s
                WHERE nip=%s
            """, [r[0], unit_id, nip])
            linked += 1
        else:
            failed.append((nip, unor, jabnama, "js_not_found"))

    print(f"ASN di-link: {linked}")
    if failed:
        print(f"ASN gagal: {len(failed)}")
        for nip, unor, jab, err in failed[:5]:
            print(f"  {nip}: {unor} | {jab} | {err}")

    c.commit()
    print("== SELESAI ==")

if __name__ == "__main__":
    main()