#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
FASE 5: Bersihkan duplikasi + relink ASN + hitung bezetting
"""
import pg8000
from collections import defaultdict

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

    # ---------- FASE 5a: Hapus duplikasi ----------
    print("== FASE 5a: Hapus duplikasi ==")
    cur.execute("""
        DELETE FROM jabatan_satuan
        WHERE opd_id=%s
          AND id NOT IN (
            SELECT id FROM (
              SELECT id, row_number() OVER (
                PARTITION BY jabatan_id, unit_id, abk
                ORDER BY no, urut_grup, id
              ) AS rn
              FROM jabatan_satuan
              WHERE opd_id=%s
            ) ranked
            WHERE rn = 1
          )
    """, [SKD_ID, SKD_ID])
    deleted = cur.rowcount
    print(f"  Duplikasi dihapus: {deleted}")

    cur.execute("SELECT count(*) FROM jabatan_satuan WHERE opd_id=%s", [SKD_ID])
    print(f"  Sisa: {cur.fetchone()[0]}")

    # ---------- FASE 5b: Relink ASN ----------
    print("\n== FASE 5b: Relink ASN ==")
    # Ambil semua ASN yang raw_data-nya sekretariat daerah
    cur.execute("""
        SELECT nip,
               COALESCE(raw_data->>'unornama','') AS unor,
               COALESCE(raw_data->>'jabatannama','') AS jabnama
        FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
          AND jabatan_satuan_id IS NULL
    """)
    asn_to_link = cur.fetchall()
    print(f"  ASN yang harus di-link: {len(asn_to_link)}")

    # Cache unit nama -> id
    cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID])
    unit_by_name = {}
    for uid, unama in cur.fetchall():
        unit_by_name[unama] = uid

    # Cache jabatan nama -> id
    cur.execute("SELECT id, upper(nama) FROM jabatan")
    jab_by_name = {}
    for jid, jnama in cur.fetchall():
        jab_by_name[jnama] = jid

    # Link ASN
    linked = 0
    for nip, unor, jabnama in asn_to_link:
        unit_id = unit_by_name.get(unor.upper())
        jab_id = jab_by_name.get(jabnama.upper())
        if unit_id and jab_id:
            cur.execute("""
                UPDATE asn
                SET jabatan_satuan_id = (
                    SELECT id FROM jabatan_satuan
                    WHERE opd_id=%s AND unit_id=%s AND jabatan_id=%s
                    LIMIT 1
                ),
                unit_id=%s
                WHERE nip=%s
            """, [SKD_ID, unit_id, jab_id, unit_id, nip])
            linked += 1
    print(f"  ASN di-link: {linked}")

    # ---------- FASE 5c: Hitung bezetting ----------
    print("\n== FASE 5c: Hitung bezetting ==")
    cur.execute("""
        UPDATE jabatan_satuan js
        SET
          bezetting_pns = COALESCE(
            (SELECT count(*) FROM asn
             WHERE asn.jabatan_satuan_id=js.id AND asn.jenis='PNS'), 0
          ),
          bezetting_pppk = COALESCE(
            (SELECT count(*) FROM asn
             WHERE asn.jabatan_satuan_id=js.id AND asn.jenis='PPPK'), 0
          ),
          bezetting_cpns = COALESCE(
            (SELECT count(*) FROM asn
             WHERE asn.jabatan_satuan_id=js.id AND asn.jenis='CPNS'), 0
          )
        WHERE js.opd_id=%s
    """, [SKD_ID])
    print(f"  Bezetting dihitung untuk: {cur.rowcount}")

    c.commit()
    print("\n== FASE 5 SELESAI (committed) ==")

if __name__ == "__main__":
    main()
