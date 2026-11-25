#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
Rebuild baris auto (jabatan_satuan.is_auto=true) sesuai rencana Opsi A.

Tahap:
  0  Backup tabel
  1  Materialize unit yang hilang (referensi ASN)
  2  Hitung target per ASN -> (opd, unit, jabatan)
  3  Hapus baris auto lama, link ASN ke target, buat baris baru
  4  urut_grup + no
  5  Verifikasi invariant

Konvensi:
  - Unit tujuan = unit dalam OPD yang namanya = raw_data.unornama (alias OPD dari
    raw_data.unorinduknama; 'PEMERINTAH KABUPATEN LAMONGAN' dianggap level OPD/root).
  - Jika (opd, unit, jabatan) sudah punya baris Excel -> gabung (bezetting naik).
  - Jika belum -> buat baris auto.
"""
import pg8000
import csv

DB = dict(host="127.0.0.1", port=5432, user="postgres", password="Bismillah29", db="sipeka")
BACKUP_SUFFIX = "bak_20261113d"
ALIAS_CSV = str(ROOT / "scripts/alias-opd.csv")


def conn():
    c = pg8000.connect(user=DB["user"], password=DB["password"],
                       host=DB["host"], port=DB["port"], database=DB["db"])
    c.autocommit = False
    return c


def main():
    c = conn()
    cur = c.cursor()

    def run(sql, params=None):
        if params is None:
            cur.execute(sql)
        else:
            cur.execute(sql, params)
        return cur

    # ---------- FASE 0: BACKUP ----------
    print("== FASE 0: backup ==")
    for t in ("jabatan_satuan", "unit", "asn"):
        cur.execute(f"DROP TABLE IF EXISTS {t}_{BACKUP_SUFFIX}")
        cur.execute(f"CREATE TABLE {t}_{BACKUP_SUFFIX} AS SELECT * FROM {t}")
        cur.execute(f"SELECT count(*) FROM {t}_{BACKUP_SUFFIX}")
        print(f"  backup {t} -> {t}_{BACKUP_SUFFIX}: {cur.fetchone()[0]} baris")

    # alias OPD
    aliases = {}
    with open(ALIAS_CSV) as f:
        for line in f:
            legacy, target = line.strip().split(";")
            aliases[legacy.upper()] = target
    print(f"== alias OPD: {len(aliases)} ==")

    # cache unit (opd_id, upper nama) -> id
    cur.execute("SELECT id, opd_id, upper(nama) FROM unit")
    unit_by_key = {}
    for uid, uopd, unama in cur.fetchall():
        unit_by_key[(str(uopd), unama)] = uid

    # cache jabatan upper nama -> id
    cur.execute("SELECT id, upper(nama) FROM jabatan")
    jab_by_name = {jn: jid for jid, jn in cur.fetchall()}

    # cache OPD nama -> id
    cur.execute("SELECT id, upper(nama) FROM opd")
    opd_by_name = {n: i for i, n in cur.fetchall()}

    # alias -> opd_id
    alias_to_opd = {}
    for k, v in aliases.items():
        alias_to_opd[k] = opd_by_name.get(v.upper())

    # ---------- FASE 1: MATERIALIZE UNIT ----------
    print("== FASE 1: tambah unit yang dipakai ASN ==")
    q_units = """
    WITH alias(legacy, target) AS (VALUES
      """ + ",".join(f"('{k}','{v}')" for k, v in aliases.items()) + """
    ),
    aa AS (
      SELECT DISTINCT
        COALESCE(a2.target, t.unorinduknama)::text AS opd_nama,
        t.unor
      FROM (
        SELECT COALESCE(a.raw_data->>'unorinduknama','') AS unorinduknama,
               COALESCE(a.raw_data->>'unornama','') AS unor
        FROM asn a JOIN jabatan_satuan js ON js.id=a.jabatan_satuan_id
        WHERE js.is_auto
      ) t
      LEFT JOIN LATERAL (SELECT al.target FROM alias al
                          WHERE upper(trim(al.legacy))=upper(trim(t.unorinduknama))) a2 ON true
      WHERE t.unor<>''
    )
    SELECT DISTINCT aa.opd_nama, aa.unor, o.id
    FROM aa
    LEFT JOIN opd o ON CASE
      WHEN upper(trim(aa.opd_nama)) IN (SELECT upper(legacy) FROM alias)
        THEN upper(trim((SELECT target FROM alias WHERE upper(legacy)=upper(trim(aa.opd_nama)))))
        ELSE upper(trim(aa.opd_nama)) END = upper(trim(o.nama))
    WHERE o.id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM unit u WHERE u.opd_id=o.id AND upper(trim(u.nama))=upper(trim(aa.unor)))
    ORDER BY 1,2
    """
    cur.execute(q_units)
    missing = cur.fetchall()
    print(f"  pasangan (OPD, unit) yang belum ada: {len(missing)}")

    created = 0
    for opd_nama, unit_nama, opd_id in missing:
        # cari parent_id dari simeg_unor / simeg_unor_parent
        cur.execute("""
            WITH s AS (
              SELECT s.* FROM simeg_unor s
              WHERE upper(trim(s.nama_unor))=%s AND s.level='sub'
            ), p AS (
              SELECT pu.unor_id, pu.nama_unor AS parent_nama, pu.level AS parent_level
              FROM simeg_unor_parent p2 JOIN simeg_unor pu ON pu.unor_id=p2.parent_unor_id
              WHERE p2.unor_id IN (SELECT unor_id FROM s)
            )
            SELECT parent_nama, parent_level FROM p ORDER BY parent_level DESC LIMIT 1
        """, [unit_nama.upper()])
        r = cur.fetchone()
        parent_nama = r[0] if r else None
        parent_level = r[1] if r else None

        if parent_level == "opd" and parent_nama:
            cur.execute("SELECT id FROM unit WHERE opd_id=%s AND upper(trim(nama))=upper(%s)",
                        [opd_id, parent_nama])
            rr = cur.fetchone()
            parent_id = rr[0] if rr else None
        elif parent_level == "sub" and parent_nama:
            cur.execute("SELECT id FROM unit WHERE opd_id=%s AND upper(trim(nama))=upper(%s)",
                        [opd_id, parent_nama])
            rr = cur.fetchone()
            parent_id = rr[0] if rr else None
        else:
            # fallback: cari simeg_unor_id dan parentnya
            cur.execute("SELECT parent_unor_id FROM simeg_unor_parent p WHERE p.unor_id IN "
                      "(SELECT unor_id FROM simeg_unor s WHERE upper(trim(s.nama_unor))=upper(%s))",
                      [unit_nama.upper()])
            r = cur.fetchone()
            p_unor = r[0] if r else None
            if p_unor:
                cur.execute("SELECT s.nama_unor FROM simeg_unor s WHERE s.unor_id=%s", [p_unor])
                rn = cur.fetchone()
                if rn:
                    cur.execute("SELECT id FROM unit WHERE opd_id=%s AND upper(trim(nama))=upper(%s)",
                               [opd_id, rn[0]])
                    rr = cur.fetchone()
                    parent_id = rr[0] if rr else None
                else:
                    parent_id = None
            else:
                parent_id = None

        # Jika parent tidak ketemu, ambil root unit OPD
        if not parent_id:
            cur.execute("SELECT u.id FROM unit u JOIN opd o ON o.id=u.opd_id "
                       "WHERE u.opd_id=%s AND u.nama=o.nama LIMIT 1", [opd_id])
            rr = cur.fetchone()
            parent_id = rr[0] if rr else None

        # buat unit
        cur.execute("""
            INSERT INTO unit (opd_id, parent_id, nama, level, kode)
            VALUES (%s, %s, %s, 1, %s) RETURNING id
        """, [opd_id, parent_id, unit_nama.upper(), None])
        new_unit_id = cur.fetchone()[0]

        # catat simeg_map
        cur.execute("""
            WITH s AS (
              SELECT unor_id, nama_unor FROM simeg_unor
              WHERE upper(trim(nama_unor))=upper(%s) AND level='sub'
            )
            INSERT INTO simeg_map (kind, simeg_id, sipeka_id)
            SELECT 'unor', s.unor_id, %s FROM s
            ON CONFLICT (kind, simeg_id) DO NOTHING
        """, [unit_nama.upper(), new_unit_id])

        # update cache
        unit_by_key[(str(opd_id), unit_nama.upper())] = new_unit_id
        created += 1

    print(f"  unit baru dibuat: {created}")

    # ---------- FASE 2: REBUILD AUTO ROWS ----------
    print("== FASE 2: rebuild baris auto ==")

    # 2a. Kumpulkan semua ASN di baris auto
    cur.execute("""
        SELECT a.nip, js.opd_id AS row_opd, a.jabatan_satuan_id,
               COALESCE(a.raw_data->>'unorinduknama','') AS induk,
               COALESCE(a.raw_data->>'unornama','') AS unor,
               COALESCE(a.raw_data->>'jabatannama','') AS jabnama
        FROM asn a JOIN jabatan_satuan js ON js.id=a.jabatan_satuan_id
        WHERE js.is_auto
    """)
    asn_auto = cur.fetchall()
    print(f"  ASN di baris auto: {len(asn_auto)}")

    # 2b. Hitung target per ASN
    def resolve_target(row_opd, induk, unor, jabnama):
        target_opd = alias_to_opd.get(induk.upper())
        if target_opd is None:
            target_opd = opd_by_name.get(induk.upper())
        if target_opd is None:
            target_opd = row_opd  # level kabupaten / tak dikenal -> pakai OPD asal baris
        target_unit = unit_by_key.get((str(target_opd), unor.upper()))
        if target_unit is None:
            target_unit = unit_by_key.get((str(row_opd), unor.upper()))
        target_jab = jab_by_name.get(jabnama.upper())
        return target_opd, target_unit, target_jab

    # Kumpulkan triple target
    from collections import defaultdict
    targets = defaultdict(set)  # (opd,unit,jab) -> set(nip)
    for nip, row_opd, old_jsid, induk, unor, jabnama in asn_auto:
        topd, tun, tjab = resolve_target(row_opd, induk, unor, jabnama)
        if tjab is None:
            # cari dari old jsid
            cur.execute("SELECT jabatan_id FROM jabatan_satuan WHERE id=%s", [old_jsid])
            r = cur.fetchone()
            if r:
                tjab = r[0]
        targets[(topd, tun, tjab)].add(nip)
    print(f"  grup target unik: {len(targets)}")

    # 2c. Hapus baris auto lama (unlink ASN dulu)
    cur.execute("UPDATE asn SET jabatan_satuan_id=NULL WHERE jabatan_satuan_id IN "
          "(SELECT id FROM jabatan_satuan WHERE is_auto)")
    cur.execute("SELECT id FROM jabatan_satuan WHERE is_auto")
    old_autos = cur.fetchall()
    ids = [str(x[0]) for x in old_autos]
    if ids:
        placeholders = ",".join(["%s"] * len(ids))
        cur.execute(f"DELETE FROM jabatan_satuan WHERE id IN ({placeholders})", ids)
    print(f"  hapus baris auto lama: {len(ids)}")

    # 2d. Link ASN ke baris Excel eksisting jika cocok
    merged = 0
    for (topd, tun, tjab), nips in list(targets.items()):
        if topd is None or tun is None or tjab is None:
            continue
        cur.execute("""SELECT id FROM jabatan_satuan WHERE opd_id=%s AND unit_id=%s AND jabatan_id=%s AND NOT is_auto""",
                   [topd, tun, tjab])
        r = cur.fetchone()
        if r:
            excel_id = r[0]
            # link ASN
            nips_list = list(nips)
            placeholders = ",".join(["%s"] * len(nips_list))
            cur.execute(f"UPDATE asn SET jabatan_satuan_id=%s, unit_id=%s WHERE nip IN ({placeholders}) AND jabatan_satuan_id IS NULL",
                       [excel_id, tun] + nips_list)
            # bezetting = jumlah ASN terlink
            cur.execute("SELECT count(*) FROM asn WHERE jabatan_satuan_id=%s", [excel_id])
            cnt = cur.fetchone()[0]
            cur.execute("UPDATE jabatan_satuan SET bezetting_pns=%s, bezetting_pppk=0, bezetting_cpns=0 "
                      "WHERE id=%s", [cnt, excel_id])
            merged += 1
            del targets[(topd, tun, tjab)]
    print(f"  gabungan ke baris Excel: {merged}")

    # 2e. Buat baris auto baru
    new_js = 0
    for (topd, tun, tjab), nips in targets.items():
        if topd is None or tjab is None:
            continue
        if tun is None:
            # unit hilang -> pakai root OPD
            cur.execute("SELECT u.id FROM unit u JOIN opd o ON o.id=u.opd_id WHERE u.opd_id=%s AND u.nama=o.nama LIMIT 1",
                        [topd])
            r = cur.fetchone()
            if not r:
                continue
            tun = r[0]
        cur.execute("""
            INSERT INTO jabatan_satuan (jabatan_id, unit_id, opd_id, abk, bezetting_pns,
                                        grup_unit_id, simeg_unor_id, is_auto)
            VALUES (%s, %s, %s, 0, %s, %s, NULL, true)
            RETURNING id
        """, [tjab, tun, topd, len(nips), tun])
        js_id = cur.fetchone()[0]
        nips_list = list(nips)
        placeholders = ",".join(["%s"] * len(nips_list))
        cur.execute(f"UPDATE asn SET jabatan_satuan_id=%s, unit_id=%s WHERE nip IN ({placeholders})",
                   [js_id, tun] + nips_list)
        new_js += 1
    print(f"  baris auto baru: {new_js}")

    # ---------- FASE 3: urut_grup + no ----------
    print("== FASE 3: urut_grup + no ==")
    # urut_grup dari kemunculan Excel per OPD
    cur.execute("""
        WITH grp AS (
          SELECT id, row_number() OVER (
            PARTITION BY opd_id, COALESCE(grup_unit_id, unit_id)
            ORDER BY COALESCE(grup_unit_id, unit_id)
          ) AS rownum
          FROM jabatan_satuan
          WHERE NOT is_auto
        )
        UPDATE jabatan_satuan js
        SET urut_grup = grp.rownum
        FROM grp WHERE js.id = grp.id
    """)
    # grup baru yang belum ada urut_grup di Excel -> urut_grup = max+nomor abjad
    cur.execute("""
        WITH newgroups AS (
          SELECT DISTINCT js.opd_id, COALESCE(js.grup_unit_id, js.unit_id) AS g
          FROM jabatan_satuan js
          WHERE js.is_auto
            AND COALESCE(js.urut_grup,0)=0
        ), ranked AS (
          SELECT ng.opd_id, ng.g,
                 (SELECT COALESCE(max(urut_grup),0) FROM jabatan_satuan x
                  WHERE x.opd_id=ng.opd_id AND x.urut_grup IS NOT NULL) +
                 row_number() OVER (PARTITION BY ng.opd_id
                                    ORDER BY (SELECT u.nama FROM unit u WHERE u.id=ng.g)) AS urut
          FROM newgroups ng
        )
        UPDATE jabatan_satuan js
        SET urut_grup = r.urut
        FROM ranked r WHERE r.opd_id=js.opd_id AND COALESCE(js.grup_unit_id,js.unit_id)=r.g
    """)
    # no untuk auto = max(no)+1 per grup
    cur.execute("""
        WITH mn AS (
          SELECT opd_id, COALESCE(grup_unit_id, unit_id) AS g, COALESCE(max(no),0) AS m
          FROM jabatan_satuan WHERE NOT is_auto GROUP BY 1,2
        ), num AS (
          SELECT js.id, mn.m + row_number() OVER (
            PARTITION BY js.opd_id, COALESCE(js.grup_unit_id,js.unit_id)
            ORDER BY (SELECT j.nama FROM jabatan j WHERE j.id=js.jabatan_id)
          ) AS new_no
          FROM jabatan_satuan js JOIN mn ON mn.opd_id=js.opd_id AND mn.g=COALESCE(js.grup_unit_id,js.unit_id)
          WHERE js.is_auto
        )
        UPDATE jabatan_satuan js SET no = num.new_no FROM num WHERE js.id=num.id
    """)
    print("  urut_grup & no selesai")

    # ---------- FASE 4: verifikasi ----------
    print("== FASE 4: verifikasi ==")
    checks_sql = """
        SELECT 'js_total', count(*)::text FROM jabatan_satuan
        UNION ALL SELECT 'js_excel', count(*)::text FROM jabatan_satuan WHERE NOT is_auto
        UNION ALL SELECT 'js_auto', count(*)::text FROM jabatan_satuan WHERE is_auto
        UNION ALL SELECT 'abk_total', COALESCE(sum(abk),0)::text FROM jabatan_satuan
        UNION ALL SELECT 'bezetting', COALESCE(sum(bezetting_total),0)::text FROM jabatan_satuan
        UNION ALL SELECT 'asn_linked', count(*)::text FROM asn WHERE jabatan_satuan_id IS NOT NULL
        UNION ALL SELECT 'asn_unlinked', count(*)::text FROM asn WHERE jabatan_satuan_id IS NULL
        UNION ALL SELECT 'asn', count(*)::text FROM asn
    """
    cur.execute(checks_sql)
    for name, val in cur.fetchall():
        print(f"  {name} = {val}")

    cur.execute("""SELECT count(*) FROM asn a JOIN jabatan_satuan js ON js.id=a.jabatan_satuan_id
                     JOIN unit u ON u.id=a.unit_id WHERE u.opd_id<>js.opd_id""")
    cross = cur.fetchone()[0]
    print(f"  cross_opd = {cross}")

    cur.execute("""SELECT count(*) FROM jabatan_satuan js JOIN jabatan j ON j.id=js.jabatan_id
                      WHERE j.jenis='Struktural' AND js.bezetting_total>1""")
    struk = cur.fetchone()[0]
    print(f"  struktural_gt1 = {struk}")

    cur.execute("""SELECT count(*) FROM jabatan_satuan js WHERE js.is_auto
                   AND EXISTS (SELECT 1 FROM jabatan_satuan x
                               WHERE x.opd_id=js.opd_id AND x.jabatan_id=js.jabatan_id
                                 AND NOT x.is_auto AND COALESCE(x.grup_unit_id,x.unit_id)=COALESCE(js.grup_unit_id,js.unit_id))""")
    dup = cur.fetchone()[0]
    print(f"  duplikat_auto_vs_excel = {dup}")

    cur.execute("""
        SELECT count(*) FROM jabatan_satuan js WHERE js.is_auto
        AND COALESCE(js.grup_unit_id,js.unit_id)=(
          SELECT u.id FROM unit u JOIN opd o ON o.id=u.opd_id
          WHERE u.opd_id=js.opd_id AND u.nama=o.nama LIMIT 1)
    """)
    auto_root = cur.fetchone()[0]
    print(f"  auto_di_root = {auto_root}")

    # KEC LAMONGAN
    cur.execute("""SELECT count(*) FROM jabatan_satuan WHERE opd_id=(SELECT id FROM opd WHERE nama='KECAMATAN LAMONGAN')""")
    lam = cur.fetchone()[0]
    print(f"  KEC LAMONGAN total rows = {lam}")
    cur.execute("""
        SELECT gu.nama, count(*), count(*) FILTER (WHERE js.is_auto)
        FROM jabatan_satuan js JOIN unit gu ON gu.id=COALESCE(js.grup_unit_id,js.unit_id)
        WHERE js.opd_id=(SELECT id FROM opd WHERE nama='KECAMATAN LAMONGAN')
        GROUP BY 1 ORDER BY 2 DESC
    """)
    for g, n, a in cur.fetchall():
        print(f"    {g}: total={n} auto={a}")

    # DINAS KESEHATAN
    cur.execute("""SELECT count(*) FROM jabatan_satuan WHERE opd_id=(SELECT id FROM opd WHERE nama='DINAS KESEHATAN')""")
    dks = cur.fetchone()[0]
    print(f"  DINAS KESEHATAN total rows = {dks}")
    cur.execute("""
        SELECT gu.nama, count(*), count(*) FILTER (WHERE js.is_auto)
        FROM jabatan_satuan js JOIN unit gu ON gu.id=COALESCE(js.grup_unit_id,js.unit_id)
        WHERE js.opd_id=(SELECT id FROM opd WHERE nama='DINAS KESEHATAN')
        GROUP BY 1 ORDER BY 2 DESC
    """)
    for g, n, a in cur.fetchall():
        if a > 0:
            print(f"    {g}: total={n} auto={a}")

    c.commit()
    print("\n== SELESAI (transaksi di-commit) ==")


if __name__ == "__main__":
    main()