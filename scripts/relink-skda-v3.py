#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
FASE 8: Relink ASN - normalisasi lengkap
"""
import pg8000
import re
from collections import Counter

DB = dict(host="127.0.0.1", port=5432, user="postgres", password="Bismillah29", db="sipeka")
SKD_ID = "18f454c4-7018-4055-a28d-c9c93630f85c"

def conn():
    c = pg8000.connect(user=DB["user"], password=DB["password"],
                       host=DB["host"], port=DB["port"], database=DB["db"])
    c.autocommit = False
    return c

def norm_unit(s):
    """Hapus semua varian suffix sekretariat"""
    s = s.upper().strip()
    s = re.sub(r'\s+SEKRETARIAT DAERAH$', '', s)
    s = re.sub(r'\s+SEKRETARIAT$', '', s)
    s = re.sub(r'SEKRETARIAT DAERAH', '', s)
    s = re.sub(r'SEKRETARIAT', '', s)
    return s.strip()

def norm_jab(s):
    """Hapus prefix JF/JFUNGSIONAL"""
    s = s.upper().strip()
    s = re.sub(r'^JFUNGSIONAL\s+', '', s)
    s = re.sub(r'^JF\s+', '', s)
    return s

def main():
    c = conn()
    cur = c.cursor()

    # Cache unit: (normalized name) -> id
    cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID])
    unit_by_norm = {}
    for uid, unama in cur.fetchall():
        unit_by_norm[norm_unit(unama)] = uid

    # Cache jabatan: (normalized name) -> id
    cur.execute("SELECT id, upper(nama) FROM jabatan")
    jab_by_norm = {}
    jab_by_exact = {}
    for jid, jnama in cur.fetchall():
        jab_by_exact[jnama] = jid
        jab_by_norm[norm_jab(jnama)] = jid

    # Ambil ASN yang belum ter-link
    cur.execute("""
        SELECT nip, raw_data->>'unornama' AS unor, raw_data->>'jabatannama' AS jab
        FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
          AND jabatan_satuan_id IS NULL
    """)
    asn_to_link = cur.fetchall()
    print(f"ASN yang harus di-link: {len(asn_to_link)}")

    # Link
    linked = 0
    failed = []
    for nip, unor, jabnama in asn_to_link:
        # Normalisasi unit
        unit_norm = norm_unit(unor)
        unit_id = unit_by_norm.get(unit_norm)
        if not unit_id:
            failed.append((nip, f"UNIT: {unor}", "unit_not_found"))
            continue

        # Normalisasi jabatan
        jab_norm = norm_jab(jabnama)
        jab_id = jab_by_norm.get(jab_norm)
        if not jab_id:
            # Coba exact match
            jab_id = jab_by_exact.get(jabnama.upper())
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
        fail_types = Counter(f[2] for f in failed)
        for ftype, count in fail_types.most_common():
            print(f"  {ftype}: {count}")
        print("\nDetail kegagalan (sample):")
        for nip, msg, err in failed[:20]:
            print(f"  {nip}: {msg} ({err})")

    c.commit()
    print("\n== SELESAI ==")

if __name__ == "__main__":
    main()