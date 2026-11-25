#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
dedupe-skda-units.py — Konsolidasi unit duplikat SEKRETARIAT DAERAH.
Gabungkan unit yang namanya sama (setelah normalisasi) menjadi satu unit,
pindahkan jabatan_satuan & asn, lalu hapus unit duplikat.
"""
import pg8000
import re
from collections import defaultdict

DB = dict(host="127.0.0.1", port=5432, user="postgres", password="Bismillah29", db="sipeka")
SKD_ID = "18f454c4-7018-4055-a28d-c9c93630f85c"

def conn():
    c = pg8000.connect(user=DB["user"], password=DB["password"],
                       host=DB["host"], port=DB["port"], database=DB["db"])
    c.autocommit = False
    return c

def norm_unit(s):
    s = (s or '').upper().strip()
    s = re.sub(r'SEKRETARIAT DAERAH', '', s)
    s = re.sub(r'SEKRETARIS DAERAH', '', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s

def main():
    c = conn()
    cur = c.cursor()

    # Ambil semua unit level>0 SKD
    cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s AND level=1", [SKD_ID])
    units = [(str(u[0]), u[1]) for u in cur.fetchall()]

    # Kelompokkan by norm
    by_norm = defaultdict(list)
    for uid, uname in units:
        by_norm[norm_unit(uname)].append((uid, uname))

    # Identifikasi duplikat
    dups = {k: v for k, v in by_norm.items() if len(v) > 1}
    print("Duplikat unit yang harus dikonsolidasi:")
    for k, v in dups.items():
        print(f"  {k}: {len(v)} unit")
        for uid, uname in v:
            print(f"    - {uid} ({uname})")

    if not dups:
        print("  Tidak ada duplikat")
        return

    for norm_name, group in dups.items():
        # Ambil unit dari EXCEL (yang js_count lebih besar / prioritas pertama)
        # Tentukan 'primary' = unit yang punya simeg_map / paling banyak js
        primary_id = None
        primary_count = -1
        for uid, uname in group:
            cur.execute("SELECT count(*) FROM jabatan_satuan WHERE unit_id=%s AND opd_id=%s", [uid, SKD_ID])
            cnt = cur.fetchone()[0]
            cur.execute("SELECT count(*) FROM simeg_map WHERE sipeka_id=%s", [uid])
            mcnt = cur.fetchone()[0]
            score = cnt + mcnt*10
            if score > primary_count:
                primary_count = score
                primary_id = uid

        print(f"\n  Konsolidasi '{norm_name}' -> primary={primary_id}")
        for uid, uname in group:
            if uid == primary_id:
                continue
            # Pindahkan jabatan_satuan
            cur.execute("""
                UPDATE jabatan_satuan SET unit_id=%s, grup_unit_id=%s
                WHERE unit_id=%s AND opd_id=%s
            """, [primary_id, primary_id, uid, SKD_ID])
            moved_js = cur.rowcount
            # Pindahkan ASN
            cur.execute("UPDATE asn SET unit_id=%s WHERE unit_id=%s", [primary_id, uid])
            moved_asn = cur.rowcount
            # Pindahkan simeg_map
            cur.execute("""
                INSERT INTO simeg_map (kind, simeg_id, sipeka_id, nama, sumber)
                SELECT m.kind, m.simeg_id, %s, m.nama, 'manual'
                FROM simeg_map m WHERE m.sipeka_id=%s
                ON CONFLICT (kind, simeg_id) DO NOTHING
            """, [primary_id, uid])
            # Hapus unit duplikat
            cur.execute("DELETE FROM simeg_map WHERE sipeka_id=%s", [uid])
            cur.execute("DELETE FROM unit WHERE id=%s", [uid])
            print(f"    {uname} -> primary: js={moved_js}, asn={moved_asn}")

    # Re-cache dan hitung bezetting ulang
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
    cur.execute("SELECT count(*) FROM unit WHERE opd_id=%s AND level=1", [SKD_ID])
    final_units = cur.fetchone()[0]
    cur.execute("SELECT count(*) FROM jabatan_satuan WHERE opd_id=%s", [SKD_ID])
    final_js = cur.fetchone()[0]
    cur.execute("""SELECT count(*) FROM asn WHERE (raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%' OR raw_data->>'unornama' ILIKE '%%SEKRETARIS DAERAH%%') AND jabatan_satuan_id IS NULL""")
    unlinked = cur.fetchone()[0]
    print(f"\nFINAL: unit={final_units}, js={final_js}, asn_unlinked={unlinked}")
    print("SELESAI")

if __name__ == "__main__":
    main()
