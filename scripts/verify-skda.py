#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
Laporan verifikasi final untuk SEKRETARIAT DAERAH
"""
import pg8000
from datetime import datetime

DB = dict(host="127.0.0.1", port=5432, user="postgres", password="Bismillah29", db="sipeka")
SKD_ID = "18f454c4-7018-4055-a28d-c9c93630f85c"

def conn():
    c = pg8000.connect(user=DB["user"], password=DB["password"],
                       host=DB["host"], port=DB["port"], database=DB["db"])
    c.autocommit = True
    return c

def main():
    c = conn()
    cur = c.cursor()

    print("=" * 80)
    print("LAPORAN VERIFIKASI AKHIR - SEKRETARIAT DAERAH")
    print(f"Dipercantik: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    print("=" * 80)

    # Statistik umum
    cur.execute("SELECT count(*) FROM jabatan_satuan WHERE opd_id=%s", [SKD_ID])
    total_js = cur.fetchone()[0]

    cur.execute("SELECT COALESCE(sum(abk),0) FROM jabatan_satuan WHERE opd_id=%s", [SKD_ID])
    total_abk = cur.fetchone()[0]

    cur.execute("SELECT count(*) FROM asn WHERE jabatan_satuan_id IN (SELECT id FROM jabatan_satuan WHERE opd_id=%s)", [SKD_ID])
    total_asn = cur.fetchone()[0]

    cur.execute("SELECT count(*) FROM unit WHERE opd_id=%s AND level=1", [SKD_ID])
    total_unit = cur.fetchone()[0]

    cur.execute("SELECT count(*) FROM simeg_map WHERE sipeka_id IN (SELECT id FROM unit WHERE opd_id=%s)", [SKD_ID])
    total_map = cur.fetchone()[0]

    print(f"\n1. STATISTIK UMUM")
    print(f"   - Total jabatan_satuan: {total_js}")
    print(f"   - Total ABK: {total_abk}")
    print(f"   - Total ASN linked: {total_asn}")
    print(f"   - Total unit: {total_unit}")
    print(f"   - Total simeg_map: {total_map}")

    # Per unit
    print(f"\n2. DETAIL PER UNIT")
    cur.execute("""
        SELECT u.nama,
               count(DISTINCT js.id) AS js_count,
               COALESCE(sum(js.abk),0)::int AS total_abk,
               COALESCE((SELECT count(*) FROM asn a WHERE a.jabatan_satuan_id IN (SELECT id FROM jabatan_satuan js2 WHERE js2.unit_id=u.id AND js2.opd_id=%s)),0)::int AS asn_count
        FROM unit u
        LEFT JOIN jabatan_satuan js ON js.unit_id = u.id AND js.opd_id=%s
        WHERE u.opd_id=%s AND u.level=1
        GROUP BY u.id, u.nama
        ORDER BY js_count DESC
    """, [SKD_ID, SKD_ID, SKD_ID])
    for nama, js_count, abk, asn in cur.fetchall():
        print(f"   {nama:60s} | JS: {js_count:3d} | ABK: {abk:4d} | ASN: {asn:3d}")

    # Bezetting
    print(f"\n3. BEZETTING")
    cur.execute("""
        SELECT
          COALESCE(sum(bezetting_pns),0)::int AS pns,
          COALESCE(sum(bezetting_cpns),0)::int AS cpns,
          COALESCE(sum(bezetting_pppk),0)::int AS pppk,
          COALESCE(sum(bezetting_total),0)::int AS total
        FROM jabatan_satuan WHERE opd_id=%s
    """, [SKD_ID])
    pns, cpns, pppk, total = cur.fetchone()
    print(f"   PNS: {pns}, CPNS: {cpns}, PPPK: {pppk}, Total: {total}")

    # Per jenis
    print(f"\n4. PER JENIS JABATAN")
    cur.execute("""
        SELECT j.jenis, count(*)
        FROM jabatan_satuan js
        JOIN jabatan j ON j.id=js.jabatan_id
        WHERE js.opd_id=%s
        GROUP BY j.jenis
        ORDER BY 2 DESC
    """, [SKD_ID])
    for jenis, count in cur.fetchall():
        print(f"   {jenis}: {count}")

    # Status
    print(f"\n5. STATUS FINAL")
    cur.execute("""
        SELECT count(*) FROM asn
        WHERE raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
          AND jabatan_satuan_id IS NULL
    """)
    unlinked = cur.fetchone()[0]

    if unlinked == 0:
        print("   ✅ SEMUA ASN TER-LINK")
    else:
        print(f"   ⚠️  MASIH ADA {unlinked} ASN YANG BELUM TER-LINK")

    print(f"\n{'=' * 80}")
    print("SELESAI")
    print(f"{'=' * 80}")

if __name__ == "__main__":
    main()