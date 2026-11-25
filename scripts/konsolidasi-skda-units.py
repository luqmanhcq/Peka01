#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
konsolidasi-skda-units.py — Konsolidasi unit duplikat SEKRETARIAT DAERAH.
Prioritaskan unit dari Excel (yang punya simeg_map).
"""
import pg8000
from datetime import datetime

DB = dict(host="127.0.0.1", port=5432, user="postgres", password="Bismillah29", db="sipeka")
SKD_ID = "18f454c4-7018-4055-a28d-c9c93630f85c"

def conn():
    c = pg8000.connect(user=DB["user"], password=DB["password"],
                       host=DB["host"], port=DB["port"], database=DB["db"])
    c.autocommit = False
    return c

# Pasangan duplikat: (unit_excel_id, unit_asn_id, nama_excel)
# Prioritaskan unit_excel (yang punya simeg_map / dari Excel)
DUPLICATES = [
    ("dad809c9-7426-4425-b061-9b08e0c2ad7e", "9a043764-a512-4dc1-b005-1a018fea2c2d",
     "BAGIAN KESEJAHTERAHAN RAKYAT"),  # Excel punya H, ASN tidak
    ("80fd297d-b78f-4282-8528-9b04026117cf", "8ff28e08-c121-48db-9d31-5f726e72284d",
     "SUB BAGIAN PROTOKOL, DOKUMENTASI, DAN KOMUNIKASI PIMPINAN"),  # Excel urutan benar
]

def main():
    c = conn()
    cur = c.cursor()

    for excel_id, asn_id, nama in DUPLICATES:
        # Verifikasi kedua unit ada
        cur.execute("SELECT id, nama FROM unit WHERE id IN (%s, %s)", [excel_id, asn_id])
        found = {str(r[0]): r[1] for r in cur.fetchall()}
        if len(found) != 2:
            print(f"  ⚠️  Unit tidak ditemukan untuk {nama}: {found}")
            continue

        print(f"\nKonsolidasi: {nama}")
        print(f"  Excel unit : {excel_id} ({found.get(excel_id)})")
        print(f"  ASN unit   : {asn_id} ({found.get(asn_id)})")

        # Hitung sumber daya di unit ASN (yang akan dihapus)
        cur.execute("SELECT count(*) FROM jabatan_satuan WHERE unit_id=%s AND opd_id=%s", [asn_id, SKD_ID])
        js_asn = cur.fetchone()[0]
        cur.execute("SELECT count(*) FROM asn WHERE unit_id=%s", [asn_id])
        asn_asn = cur.fetchone()[0]
        cur.execute("SELECT count(*) FROM jabatan_satuan WHERE unit_id=%s AND opd_id=%s", [excel_id, SKD_ID])
        js_excel = cur.fetchone()[0]
        cur.execute("SELECT count(*) FROM asn WHERE unit_id=%s", [excel_id])
        asn_excel = cur.fetchone()[0]
        print(f"  ASN unit: {js_asn} js, {asn_asn} asn")
        print(f"  Excel unit: {js_excel} js, {asn_excel} asn")

        # 1. Pindahkan jabatan_satuan dari ASN unit ke Excel unit
        cur.execute("""
            UPDATE jabatan_satuan
            SET unit_id=%s, grup_unit_id=%s
            WHERE unit_id=%s AND opd_id=%s
        """, [excel_id, excel_id, asn_id, SKD_ID])
        moved_js = cur.rowcount
        print(f"  → {moved_js} jabatan_satuan dipindah")

        # 2. Pindahkan ASN
        cur.execute("UPDATE asn SET unit_id=%s WHERE unit_id=%s", [excel_id, asn_id])
        moved_asn = cur.rowcount
        print(f"  → {moved_asn} ASN dipindah")

        # 3. Hapus simeg_map unit ASN (jika ada)
        cur.execute("DELETE FROM simeg_map WHERE sipeka_id=%s", [asn_id])
        deleted_map = cur.rowcount

        # 4. Hapus unit ASN
        cur.execute("DELETE FROM unit WHERE id=%s", [asn_id])
        print(f"  → Unit ASN dihapus")

    # 5. Hitung ulang bezetting
    cur.execute("""
        UPDATE jabatan_satuan js SET
          bezetting_pns  = (SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND asn.jenis='PNS'),
          bezetting_cpns = (SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND asn.jenis='CPNS'),
          bezetting_pppk = (SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND asn.jenis='PPPK')
        WHERE js.opd_id=%s
    """, [SKD_ID])
    cur.execute("""
        UPDATE jabatan_satuan js
        SET bezetting_pns = LEAST(js.bezetting_pns,1), bezetting_cpns=0, bezetting_pppk=0
        WHERE js.opd_id=%s AND js.jabatan_id IN (SELECT id FROM jabatan WHERE jenis='Struktural')
    """, [SKD_ID])

    c.commit()

    # Verifikasi
    print("\n" + "=" * 60)
    print("VERIFIKASI")
    cur.execute("SELECT count(*) FROM unit WHERE opd_id=%s AND level=1", [SKD_ID])
    units = cur.fetchone()[0]
    cur.execute("SELECT count(*) FROM jabatan_satuan WHERE opd_id=%s", [SKD_ID])
    js = cur.fetchone()[0]
    cur.execute("SELECT count(*) FROM asn WHERE (raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%' OR raw_data->>'unornama' ILIKE '%%SEKRETARIS DAERAH%%') AND jabatan_satuan_id IS NULL")
    unlinked = cur.fetchone()[0]
    cur.execute("SELECT count(*) FROM asn WHERE (raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%' OR raw_data->>'unornama' ILIKE '%%SEKRETARIS DAERAH%%') AND jabatan_satuan_id IS NOT NULL")
    linked = cur.fetchone()[0]
    print(f"  Unit level 1: {units}")
    print(f"  Jabatan_satuan: {js}")
    print(f"  ASN linked: {linked}")
    print(f"  ASN unlinked: {unlinked}")
    print(f"\nSELESAI — {datetime.now().strftime('%H:%M:%S')}")

if __name__ == "__main__":
    main()