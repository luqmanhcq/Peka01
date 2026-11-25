#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
relink-skda-remaining.py — Link ASN SKD yang belum ter-link.
- Buat unit ASN-only yang tidak ada di Excel
- Buat jabatan struktural yang tidak ada di Excel
- Link semua ASN SKD tersisa
- Hitung bezetting ulang
"""
import pg8000
import re
from datetime import datetime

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

def norm_jab(s):
    s = (s or '').upper().strip()
    s = re.sub(r'^JFUNGSIONAL\s+', '', s)
    s = re.sub(r'^JF\s+', '', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s

def main():
    c = conn()
    cur = c.cursor()

    # Root unit
    cur.execute("SELECT id FROM unit WHERE opd_id=%s AND level=0", [SKD_ID])
    r = cur.fetchone()
    if not r:
        cur.execute("INSERT INTO unit (opd_id, nama, level) VALUES (%s, 'SEKRETARIAT DAERAH', 0) RETURNING id", [SKD_ID])
        r = cur.fetchone()
    root_unit = str(r[0])

    # Cache unit
    cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID])
    unit_by_norm = {}
    for uid, unama in cur.fetchall():
        unit_by_norm[norm_unit(unama)] = str(uid)

    # Cache jabatan
    cur.execute("SELECT id, upper(nama), jenis FROM jabatan")
    jab_by_norm = {}
    for jid, jnama, jjenis in cur.fetchall():
        jab_by_norm[norm_jab(jnama)] = str(jid)

    # ASN yang belum ter-link
    cur.execute("""
        SELECT nip,
               COALESCE(raw_data->>'unornama','') AS unor,
               COALESCE(raw_data->>'jabatannama','') AS jab,
               COALESCE(raw_data->>'jenisjabatan','') AS jenis
        FROM asn
        WHERE (raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%'
           OR  raw_data->>'unornama' ILIKE '%%SEKRETARIS DAERAH%%'
           OR  raw_data->>'unorinduknama' ILIKE '%%SEKRETARIS DAERAH%%')
          AND jabatan_satuan_id IS NULL
    """)
    asn = cur.fetchall()
    print(f"ASN yang harus di-link: {len(asn)}")

    # 1. Buat unit yang hilang (dari ASN yang belum ada di unit table)
    print("\n== Buat unit yang hilang ==")
    created_units = 0
    for nip, unor, jab, jenis in asn:
        u_norm = norm_unit(unor)
        if u_norm and u_norm not in unit_by_norm:
            cur.execute("""
                INSERT INTO unit (opd_id, parent_id, nama, level)
                VALUES (%s, %s, %s, 1) RETURNING id
            """, [SKD_ID, root_unit, u_norm])
            new_id = str(cur.fetchone()[0])
            unit_by_norm[u_norm] = new_id
            created_units += 1
            print(f"  Unit dibuat: {u_norm}")

    # 2. Buat jabatan yang hilang
    print("\n== Buat jabatan yang hilang ==")
    created_jab = 0
    for nip, unor, jab, jenis in asn:
        j_norm = norm_jab(jab)
        if j_norm and j_norm not in jab_by_norm:
            jjenis = 'Struktural' if 'STRUKTURAL' in jenis.upper() else 'Fungsional'
            cur.execute("""
                INSERT INTO jabatan (kode, nama, jenis)
                VALUES (%s, %s, %s) RETURNING id
            """, [j_norm, j_norm, jjenis])
            new_id = str(cur.fetchone()[0])
            jab_by_norm[j_norm] = new_id
            created_jab += 1
            print(f"  Jabatan dibuat: {j_norm} ({jjenis})")

    # 3. Buat jabatan_satuan yang hilang
    print("\n== Buat jabatan_satuan yang hilang ==")
    # Re-cache
    cur.execute("SELECT id, upper(nama) FROM unit WHERE opd_id=%s", [SKD_ID])
    unit_by_norm = {}
    for uid, unama in cur.fetchall():
        unit_by_norm[norm_unit(unama)] = str(uid)
    cur.execute("SELECT id, upper(nama) FROM jabatan")
    jab_by_norm = {}
    for jid, jnama in cur.fetchall():
        jab_by_norm[norm_jab(jnama)] = str(jid)

    # Cache js
    cur.execute("SELECT id, unit_id, jabatan_id FROM jabatan_satuan WHERE opd_id=%s", [SKD_ID])
    js_map = {}
    for jsid, uid, jid in cur.fetchall():
        js_map[(str(uid), str(jid))] = str(jsid)

    # urut_grup per unit
    cur.execute("""
        SELECT DISTINCT unit_id, COALESCE(urut_grup, 9999) AS ug FROM jabatan_satuan
        WHERE opd_id=%s
    """, [SKD_ID])
    ug_by_unit = {str(uid): ug for uid, ug in cur.fetchall()}

    created_js = 0
    for nip, unor, jab, jenis in asn:
        u_norm = norm_unit(unor)
        unit_id = unit_by_norm.get(u_norm)
        if not unit_id:
            continue
        j_norm = norm_jab(jab)
        j_id = jab_by_norm.get(j_norm)
        if not j_id:
            continue
        key = (unit_id, j_id)
        if key not in js_map:
            ug = ug_by_unit.get(unit_id, 9999)
            cur.execute("""
                INSERT INTO jabatan_satuan (jabatan_id, unit_id, opd_id, abk, no,
                    grup_unit_id, is_auto, slot_source, slot_status, urut_grup)
                VALUES (%s, %s, %s, 1, 9999, %s, true, 'manual', 'active', %s)
                RETURNING id
            """, [j_id, unit_id, SKD_ID, unit_id, ug])
            jsid = str(cur.fetchone()[0])
            js_map[key] = jsid
            created_js += 1

    # 4. Link semua ASN
    print("\n== Link ASN ==")
    linked = 0
    failed = []
    for nip, unor, jab, jenis in asn:
        u_norm = norm_unit(unor)
        unit_id = unit_by_norm.get(u_norm)
        if not unit_id:
            failed.append((nip, f"unit: {unor}"))
            continue
        j_norm = norm_jab(jab)
        j_id = jab_by_norm.get(j_norm)
        if not j_id:
            failed.append((nip, f"jabatan: {jab}"))
            continue
        jsid = js_map.get((unit_id, j_id))
        if not jsid:
            failed.append((nip, f"js: {unor}/{jab}"))
            continue
        cur.execute("UPDATE asn SET jabatan_satuan_id=%s, unit_id=%s WHERE nip=%s", [jsid, unit_id, nip])
        linked += 1

    print(f"  ASN di-link: {linked}")
    if failed:
        print(f"  Gagal: {len(failed)}")
        for f in failed[:10]:
            print(f"    {f}")

    # 5. Hitung bezetting
    print("\n== Hitung bezetting ==")
    cur.execute("""
        UPDATE jabatan_satuan js SET
          bezetting_pns  = (SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND asn.jenis='PNS'),
          bezetting_cpns = (SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND asn.jenis='CPNS'),
          bezetting_pppk = (SELECT count(*) FROM asn WHERE asn.jabatan_satuan_id=js.id AND asn.jenis='PPPK')
        WHERE js.opd_id=%s
    """, [SKD_ID])
    # Cap struktural
    cur.execute("""
        UPDATE jabatan_satuan js
        SET bezetting_pns = LEAST(js.bezetting_pns, 1), bezetting_cpns = 0, bezetting_pppk = 0
        WHERE js.opd_id=%s AND js.jabatan_id IN (SELECT id FROM jabatan WHERE jenis='Struktural')
    """, [SKD_ID])

    c.commit()

    # 6. Verifikasi
    print("\n== VERIFIKASI ==")
    cur.execute("SELECT count(*) FROM asn WHERE (raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%' OR raw_data->>'unornama' ILIKE '%%SEKRETARIS DAERAH%%') AND jabatan_satuan_id IS NULL")
    remaining = cur.fetchone()[0]
    cur.execute("SELECT count(*) FROM asn WHERE (raw_data->>'unorinduknama' ILIKE '%%SEKRETARIAT DAERAH%%' OR raw_data->>'unornama' ILIKE '%%SEKRETARIS DAERAH%%') AND jabatan_satuan_id IS NOT NULL")
    linked_total = cur.fetchone()[0]
    print(f"  ASN linked: {linked_total}")
    print(f"  ASN unlinked: {remaining}")
    print(f"\n== SELESAI {datetime.now().strftime('%H:%M:%S')} (committed) ==")

if __name__ == "__main__":
    main()
