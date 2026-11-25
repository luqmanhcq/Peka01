#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
FASE 6: Relink unit_id ASN yang duduk di baris Excel tapi unit aslinya
(sesuai raw_data.unornama) berbeda.

STRATEGI (aman):
  - TIDAK memindahkan ASN antar baris jabatan_satuan.
  - TIDAK membuat baris auto baru.
  - HANYA menyesuaikan asn.unit_id agar sesuai unit asli ASN, DAN
    jika unit aslinya belum ada di `unit` table -> buat dulu (materialize).
  - Bezetting per baris TIDAK berubah (hanya asn.unit_id yang ikut ASN).
  - Invariant: ABK tetap, bezetting total tetap, struktural per baris <= 1.

Jika unit asli ASN tidak ditemukan di OPD yang relevan, unit_id ASN
dibiarkan (fallback ke OPD root).
"""
import pg8000

DB = dict(host="127.0.0.1", port=5432, user="postgres", password="Bismillah29", db="sipeka")
ALIAS_CSV = str(ROOT / "scripts/alias-opd.csv")


def conn():
    c = pg8000.connect(user=DB["user"], password=DB["password"],
                       host=DB["host"], port=DB["port"], database=DB["db"])
    c.autocommit = False
    return c


def main():
    c = conn()
    cur = c.cursor()

    aliases = {}
    with open(ALIAS_CSV) as f:
        for line in f:
            if not line.strip():
                continue
            legacy, target = line.strip().split(";")
            aliases[legacy.upper()] = target
    alias_to_upper = {k.upper(): v.upper() for k, v in aliases.items()}

    # Cache: OPD upper nama -> id
    cur.execute("SELECT id, upper(nama) FROM opd")
    opd_by_name = {n: i for i, n in cur.fetchall()}

    # Cache: unit (opd_id, upper nama) -> id
    cur.execute("SELECT id, opd_id, upper(nama) FROM unit")
    unit_by_key = {}
    for uid, uopd, unama in cur.fetchall():
        unit_by_key[(str(uopd), unama)] = uid

    alias_to_opd = {k: opd_by_name.get(v) for k, v in alias_to_upper.items()}

    # ---------- MATERIALIZE MISSING UNITS (unit asli ASN yang belum ada) ----------
    print("== Materialize missing units ==")
    cur.execute("""
        SELECT DISTINCT
          COALESCE(raw_data->>'unorinduknama','') AS opd_asn,
          COALESCE(raw_data->>'unornama','') AS unor_asn,
          COALESCE(raw_data->>'unorid','') AS unor_id
        FROM asn
        WHERE jabatan_satuan_id IS NOT NULL
    """)
    pairs = cur.fetchall()
    seen = set()
    new_units = 0
    for opd_asn, unor_asn, unor_id in pairs:
        if not unor_asn or (opd_asn, unor_asn) in seen:
            continue
        seen.add((opd_asn, unor_asn))
        # Resolve OPD via alias
        opd_upper = opd_asn.upper()
        target_opd_name = alias_to_upper.get(opd_upper)
        if target_opd_name is None:
            target_opd_name = opd_upper
        opd_id = opd_by_name.get(target_opd_name)
        if opd_id is None:
            continue
        key = (str(opd_id), unor_asn.upper())
        if key in unit_by_key:
            continue
        # Create unit, find parent via simeg_unor
        parent_id = None
        cur.execute("""
            WITH s AS (
              SELECT s.* FROM simeg_unor s
              WHERE upper(trim(s.nama_unor))=%s AND s.level='sub'
            ), p AS (
              SELECT pu.nama_unor AS parent_nama, pu.level AS parent_level
              FROM simeg_unor_parent p2 JOIN simeg_unor pu ON pu.unor_id=p2.parent_unor_id
              WHERE p2.unor_id IN (SELECT unor_id FROM s)
            )
            SELECT parent_nama, parent_level FROM p ORDER BY parent_level DESC LIMIT 1
        """, [unor_asn.upper()])
        r = cur.fetchone()
        if r and r[0]:
            cur.execute("SELECT id FROM unit WHERE opd_id=%s AND upper(trim(nama))=upper(%s)",
                        [opd_id, r[0]])
            rr = cur.fetchone()
            if rr:
                parent_id = rr[0]
        if not parent_id:
            cur.execute("SELECT u.id FROM unit u JOIN opd o ON o.id=u.opd_id "
                       "WHERE u.opd_id=%s AND u.nama=o.nama LIMIT 1", [opd_id])
            rr = cur.fetchone()
            if rr:
                parent_id = rr[0]
        cur.execute("""
            INSERT INTO unit (opd_id, parent_id, nama, level, kode)
            VALUES (%s, %s, %s, 1, %s) RETURNING id
        """, [opd_id, parent_id, unor_asn.upper(), None])
        new_uid = cur.fetchone()[0]
        unit_by_key[key] = new_uid
        cur.execute("""
            WITH s AS (SELECT unor_id FROM simeg_unor WHERE upper(trim(nama_unor))=upper(%s) AND level='sub')
            INSERT INTO simeg_map (kind, simeg_id, sipeka_id)
            SELECT 'unor', s.unor_id, %s FROM s
            ON CONFLICT (kind, simeg_id) DO NOTHING
        """, [unor_asn.upper(), new_uid])
        new_units += 1
    print(f"  unit baru: {new_units}")

    # ---------- RElink unit_id ASN ----------
    print("== Relink unit_id ASN ==")
    cur.execute("""
        SELECT a.nip,
               COALESCE(a.raw_data->>'unorinduknama','') AS induk,
               COALESCE(a.raw_data->>'unornama','') AS unor,
               a.unit_id
        FROM asn a
        WHERE a.jabatan_satuan_id IS NOT NULL
    """)
    asn_all = cur.fetchall()
    print(f"  ASN terlink: {len(asn_all)}")

    updated = 0
    # Batch: for each ASN, compute target unit; if different from current, update
    updates = []
    for nip, induk, unor, cur_unit in asn_all:
        if not unor:
            continue
        opd_upper = induk.upper()
        target_opd_name = alias_to_upper.get(opd_upper)
        if target_opd_name is None:
            target_opd_name = opd_upper
        opd_id = opd_by_name.get(target_opd_name)
        if opd_id is None:
            # Fallback: use current unit's OPD
            if cur_unit:
                cur.execute("SELECT opd_id FROM unit WHERE id=%s", [cur_unit])
                rr = cur.fetchone()
                opd_id = rr[0] if rr else None
            else:
                continue
        key = (str(opd_id), unor.upper())
        tun = unit_by_key.get(key)
        if tun is None:
            continue
        # Guard: jangan biarkan unit_id ASN pindah ke OPD lain dari OPD baris Excel-nya
        cur.execute("SELECT js.opd_id FROM jabatan_satuan js WHERE js.id=(SELECT a2.jabatan_satuan_id FROM asn a2 WHERE a2.nip=%s)", [nip])
        rr = cur.fetchone()
        if rr and str(rr[0]) != str(opd_id):
            continue  # skip -> unit_id ASN dipertahankan
        if str(tun) != str(cur_unit):
            updates.append((tun, nip))

    if updates:
        # Update one by one (safer with pg8000 paramstyle)
        for u, n in updates:
            cur.execute("UPDATE asn SET unit_id=%s WHERE nip=%s", [u, n])
            updated += 1
    print(f"  unit_id ASN diupdate: {updated}")

    # ---------- VERIFY ----------
    print("== Verify ==")
    checks = """
        SELECT 'js_total', count(*)::text FROM jabatan_satuan
        UNION ALL SELECT 'js_excel', count(*)::text FROM jabatan_satuan WHERE NOT is_auto
        UNION ALL SELECT 'js_auto', count(*)::text FROM jabatan_satuan WHERE is_auto
        UNION ALL SELECT 'abk', COALESCE(sum(abk),0)::text FROM jabatan_satuan
        UNION ALL SELECT 'bez', COALESCE(sum(bezetting_total),0)::text FROM jabatan_satuan
        UNION ALL SELECT 'asn', count(*)::text FROM asn
        UNION ALL SELECT 'asn_linked', count(*)::text FROM asn WHERE jabatan_satuan_id IS NOT NULL
        UNION ALL SELECT 'asn_unlinked', count(*)::text FROM asn WHERE jabatan_satuan_id IS NULL
        UNION ALL SELECT 'struk_gt1', count(*)::text FROM jabatan_satuan js JOIN jabatan j ON j.id=js.jabatan_id WHERE j.jenis='Struktural' AND js.bezetting_total>1
    """
    cur.execute(checks)
    for name, val in cur.fetchall():
        print(f"  {name} = {val}")

    cur.execute("""
        SELECT count(*) FROM asn a JOIN unit u ON u.id=a.unit_id
        JOIN jabatan_satuan js ON js.id=a.jabatan_satuan_id
        WHERE u.opd_id<>js.opd_id
    """)
    print(f"  cross_opd_unit = {cur.fetchone()[0]}")

    c.commit()
    print("\n== FASE 6 SELESAI (committed) ==")


if __name__ == "__main__":
    main()
