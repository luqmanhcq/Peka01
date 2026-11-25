#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""
FASE 7: Persis Excel + hapus baris Auto + daftar mapping manual.
  1. Baris Excel: unit_id, simeg ids, grup, urutan persis Excel.
  2. Rename unit & jabatan sesuai teks Excel; merge 3 unit nama ganda.
  3. ASN di baris Auto di-unlink (unit_id dipertahankan) -> daftar mapping manual.
  4. Hapus baris Auto.
  5. Bezetting per baris Excel dihitung dari ASN tersisa; invariant dipertahankan.
"""
import pg8000, openpyxl, sys
from collections import defaultdict, Counter

XLSX = str(ROOT / "document/output_peta_all_baru_with_id.xlsx")

def conn():
    c = pg8000.connect(user="postgres", password="Bismillah29", host="127.0.0.1", port=5432, database="sipeka")
    c.autocommit = False
    return c

def norm(s):
    return " ".join((s or "").upper().split())

def main():
    conn_obj = conn()
    cur = conn_obj.cursor()

    # ---------- LOAD EXCEL ----------
    wb = openpyxl.load_workbook(XLSX, read_only=True, data_only=True)
    excel = {}  # sheet -> rows
    for sh in wb.sheetnames:
        ws = wb[sh]
        it = ws.iter_rows(values_only=True)
        header = [str(h).strip() if h else "" for h in next(it)]
        idx = {h: i for i, h in enumerate(header)}
        rows = []
        for r in it:
            if r is None or all(v is None or str(v).strip() == "" for v in r):
                continue
            g = lambda k: r[idx[k]] if k in idx and idx[k] < len(r) else None
            rows.append(dict(
                no=int(g("No")),
                jab=(str(g("Jabatan") or "").strip()),
                jenis=(str(g("JenisJabatan") or "").strip()),
                abk=int(g("ABK") or 0),
                induk=(str(g("UnorInduk") or "").strip()),
                unor=(str(g("Unor") or "").strip()),
                unor_id=(str(g("UnorId") or "").strip()),
                jab_id=(str(g("JabatanId") or "").strip()),
            ))
        excel[sh.strip().upper()] = rows
    print(f"Excel: {sum(len(v) for v in excel.values())} baris, {len(excel)} sheet")

    # ---------- MAP SHEET -> OPD ----------
    cur.execute("SELECT id, upper(trim(nama)) FROM opd")
    ops = [(str(i), n) for i, n in cur.fetchall()]
    cur.execute("SELECT id FROM opd WHERE upper(trim(nama))='SEKRETARIAT DAERAH'")
    setda = str(cur.fetchone()[0])

    def find_opd(sheet):
        hits = [oid for oid, n in ops if n.startswith(sheet) or sheet.startswith(n)]
        if len(hits) == 1:
            return hits[0]
        if sheet.startswith("BAGIAN"):
            return setda
        return None

    # ---------- SIMPEG MAPS ----------
    cur.execute("SELECT upper(simeg_id), sipeka_id::text FROM simeg_map WHERE kind='unor'")
    unor_map = dict(cur.fetchall())
    cur.execute("SELECT upper(simeg_id), sipeka_id::text FROM simeg_map WHERE kind='jabatan'")
    jab_map = dict(cur.fetchall())

    # ---------- DB STATE ----------
    cur.execute("""SELECT js.id::text, js.opd_id::text, js.no, js.abk, j.nama,
                          js.unit_id::text, u.nama::text,
                          COALESCE(js.simeg_unor_id,''), COALESCE(js.simeg_jabatan_id,'')
                   FROM jabatan_satuan js
                   JOIN jabatan j ON j.id=js.jabatan_id
                   JOIN unit u ON u.id=js.unit_id
                   WHERE NOT js.is_auto""")
    db_rows = cur.fetchall()
    db_by_opd = defaultdict(list)
    for r in db_rows:
        db_by_opd[r[1]].append(r)

    cur.execute("SELECT id::text, opd_id::text, upper(trim(nama)) FROM unit")
    unit_rows = cur.fetchall()
    unit_by_id = {u[0]: {"opd": u[1], "nama": u[2]} for u in unit_rows}

    # ---------- MATCH 1:1 ----------
    matched = 0
    unresolved = []
    unit_changes = []       # (js_id, new_unit_id, opd, new_unor_text)
    simeg_updates = []       # (js_id, unor_id, jab_id, grup_unor_nama)
    jab_excel_names = Counter()  # JabatanId upper -> nama (untuk rename mayoritas)
    per_opd_no = {}         # opd -> {no: [js ids] dalam urutan Excel}

    for sheet, rows in excel.items():
        oid = find_opd(sheet)
        if not oid:
            print(f"SHEET TIDAK TERPETAKAN: {sheet}")
            unresolved.append((sheet, "opd"))
            continue
        pool = list(db_by_opd[oid])
        used = set()
        for er in rows:
            key_jab = er["jab_id"].upper()
            jab_excel_names[(key_jab, norm(er["jab"]))] += 1
            cand = [p for p in pool if p[0] not in used and p[2] == er["no"] and p[3] == er["abk"]]
            if not cand:
                cand = [p for p in pool if p[0] not in used and p[2] == er["no"]]
            if not cand:
                unresolved.append((sheet, er["no"]))
                continue
            p = cand[0]
            used.add(p[0])
            matched += 1
            tu = unor_map.get(er["unor_id"].upper())
            if tu and str(p[5]) != tu:
                unit_changes.append((p[0], tu, oid, norm(er["unor"])))
            simeg_updates.append((p[0], er["unor_id"].upper(), er["jab_id"].upper(), norm(er["unor"])))
        per_opd_no[oid] = (sheet, rows, used)

    print(f"Matched: {matched}/9029 | unresolved: {len(unresolved)}")
    if unresolved:
        for u in unresolved[:10]:
            print("   ", u)
        sys.exit("ABORT: match tidak 1:1")
    if matched != 9029:
        sys.exit(f"ABORT: matched {matched} != 9029")

    # ---------- URUT GRUP ----------
    # urutan kemunculan pertama unit per OPD mengikuti No Excel
    urut = {}  # js_id -> urut_grup
    for oid, (sheet, rows, used) in per_opd_no.items():
        seen = {}
        seq = 0
        for er in rows:
            key = (er["no"], er["abk"])
            p = next(p for p in db_by_opd[oid] if p[0] in used and p[2] == er["no"] and p[3] == er["abk"])
            tu = unor_map.get(er["unor_id"].upper())
            uid = tu or str(p[5])
            if uid not in seen:
                seq += 1
                seen[uid] = seq
            urut[p[0]] = seen[uid]

    # ---------- UNIT REPOINT (sudah di Excel? tidak — hanya baris Excel yang kita re-point) ----------
    print(f"Unit re-point baris Excel: {len(unit_changes)}")

    # ---------- MERGE UNIT NAMA GANDA (per OPD) — JALANKAN DULU SEBELUM RE-POINT ----------
    byname = defaultdict(list)
    for uid, oid, nm in unit_rows:
        byname[(oid, nm)].append(uid)
    dupes = {k: v for k, v in byname.items() if len(v) > 1}
    merge_plan = {}  # old_uid -> new_uid
    for (oid, nm), uids in dupes.items():
        # pilih canonical: yang ASN-nya paling banyak
        best = None; bestcnt = -1
        for uid in uids:
            cur.execute("SELECT count(*) FROM asn WHERE unit_id::text=%s", [uid])
            cnt = cur.fetchone()[0]
            if cnt > bestcnt:
                best, bestcnt = uid, cnt
        if best is None:
            best = uids[0]
        for u in uids:
            if u != best:
                merge_plan[u] = best
    print(f"Unit duplikat akan di-merge: {len(merge_plan)} unit")

    # ---------- RENAME UNIT.NAMA sesuai teks Excel ----------
    # untuk unit yang jadi tujuan re-point, nama harus persis teks Excel
    unit_renames = {}  # uid -> new nama
    for js_id, tu, oid, new_nm in unit_changes:
        pass
    # lebih aman: rename unit tujuan ke teks Excel per (opd, unor text)
    cur.execute("SELECT id::text, opd_id::text, nama FROM unit")
    all_units = cur.fetchall()
    # kumpulkan target nama per unit dari baris Excel
    unit_target_name = {}
    for oid, (sheet, rows, used) in per_opd_no.items():
        for er in rows:
            tu = unor_map.get(er["unor_id"].upper())
            if tu:
                unit_target_name.setdefault(tu, norm(er["unor"]))
    # rename hanya bila berbeda
    renames = []
    for uid, oid, nm in all_units:
        if uid in unit_target_name and norm(nm) != unit_target_name[uid]:
            renames.append((unit_target_name[uid], uid))
            print(f"  unit rename: {nm} -> {unit_target_name[uid]}")
    # deteksi bentrok: setelah rename, nama ganda baru?
    name_after = {}
    for uid, oid, nm in all_units:
        key = oid
        newnm = unit_target_name.get(uid, nm)
        name_after.setdefault((key, norm(newnm)), set()).add(uid)
    conflicts = {k: v for k, v in name_after.items() if len(v) > 1}
    print(f"Bentrok unit nama setelah rename: {len(conflicts)}")

    # ---------- RENAME JABATAN ----------
    # per JabatanId(simeg): nama mayoritas dari Excel
    per_jab = defaultdict(Counter)
    for (jid, jname), cnt in jab_excel_names.items():
        per_jab[jid][jname] += cnt
    jab_renames = []  # (jabatan_id_db, new nama)

    # mapping JabatanId(simeg) -> jabatan_id db via simeg_map
    jab_id_db_by_jid = {}
    for jid in per_jab:
        dbid = jab_map.get(jid)
        if dbid:
            jab_id_db_by_jid[jid] = dbid

    for jid, c in per_jab.items():
        maj = c.most_common(1)[0][0]  # nama mayoritas
        dbid = jab_id_db_by_jid.get(jid)
        if not dbid:
            continue
        cur.execute("SELECT upper(trim(nama)) FROM jabatan WHERE id::text=%s", [dbid])
        r = cur.fetchone()
        if r and r[0] == maj:
            continue
        # Cek apakah nama target sudah dipakai jabatan LAIN (simeg_id berbeda)
        cur.execute("""
            SELECT j.id::text, sm.simeg_id
            FROM jabatan j
            JOIN simeg_map sm ON sm.kind='jabatan' AND sm.sipeka_id=j.id
            WHERE upper(trim(j.nama))=%s
        """, [maj])
        others = cur.fetchall()
        conflict = False
        for other_id, other_simeg in others:
            if other_id != dbid and other_simeg != jid:
                conflict = True
                break
        if conflict:
            print(f"  WARN jabatan rename bentrok: {jid[:12]} '{maj}' sudah dipakai jabatan lain (simeg berbeda)")
        else:
            jab_renames.append((dbid, maj))
    print(f"Jabatan akan di-rename: {len(jab_renames)}")

    # ---------- EKSEKUSI ----------
    # 1. MERGE unit duplikat dulu (repoint js + asn, hapus yatim)
    for old, new in merge_plan.items():
        cur.execute("UPDATE jabatan_satuan SET unit_id=%s WHERE unit_id=%s", [new, old])
        cur.execute("UPDATE asn SET unit_id=%s WHERE unit_id=%s", [new, old])
        cur.execute("DELETE FROM unit WHERE id::text=%s", [old])
    # 2. re-point unit_id baris Excel (setelah merge, semua target sudah canonical)
    for x in unit_changes:
        cur.execute("UPDATE jabatan_satuan SET unit_id=%s WHERE id::text=%s", [x[1], x[0]])
    # 3. simeg ids + grup
    for s in simeg_updates:
        cur.execute("""
            UPDATE jabatan_satuan SET
              simeg_unor_id = %s,
              simeg_jabatan_id = %s,
              grup_unor_nama = %s,
              grup_unit_id = unit_id,
              urut_grup = %s
            WHERE id::text = %s
        """, [s[1], s[2], s[3], urut.get(s[0], 0), s[0]])
    # 4. rename unit
    for newnm, uid in renames:
        cur.execute("UPDATE unit SET nama=%s WHERE id::text=%s", [newnm, uid])
    # 5. rename jabatan
    for dbid, nm in jab_renames:
        cur.execute("UPDATE jabatan SET nama=%s WHERE id::text=%s", [nm, dbid])

    # ---------- RENAME JABATAN (lanjutan: semua JabatanId yang ada di Excel) ----------
    # Sudah dilakukan di atas; ini hanya untuk memastikan

    # ---------- UNLINK ASN DI BARIS AUTO ----------
    cur.execute("""
        UPDATE asn SET jabatan_satuan_id = NULL
        WHERE jabatan_satuan_id IN (SELECT id FROM jabatan_satuan WHERE is_auto)
    """)
    unlinked = cur.rowcount if hasattr(cur, "rowcount") else None
    print(f"ASN di-unlink dari baris Auto: {unlinked}")

    # ---------- BUAT DAFTAR MAPPING MANUAL ----------
    cur.execute("""
        CREATE TABLE IF NOT EXISTS mapping_manual (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          asn_nip text NOT NULL,
          opd_id uuid,
          unit_id uuid,
          unit_nama text,
          jabatan_nama text,
          asal text DEFAULT 'auto',
          created_at timestamptz DEFAULT now()
        )
    """)
    cur.execute("DELETE FROM mapping_manual")
    cur.execute("""
        INSERT INTO mapping_manual (asn_nip, opd_id, unit_id, unit_nama, jabatan_nama, asal)
        SELECT
          a.nip,
          o.id,
          a.unit_id,
          u.nama,
          NULL,
          'unlinked'
        FROM asn a
        LEFT JOIN unit u ON u.id=a.unit_id
        LEFT JOIN opd o ON o.id=u.opd_id
        WHERE a.jabatan_satuan_id IS NULL
    """)
    cur.execute("SELECT count(*) FROM mapping_manual")
    print("mapping_manual baris:", cur.fetchone()[0])

    # ---------- HAPUS BARIS AUTO ----------
    cur.execute("DELETE FROM jabatan_satuan WHERE is_auto")
    print("Baris Auto dihapus")

    # ---------- RECOUNT BEZETTING baris Excel ----------
    # Bezetting per baris dihitung dari ASN yang tersisa (sumber kebenaran).
    # Catatan: bezetting_total adalah kolom generated => hanya set bezetting_pns/cpns/pppk.
    cur.execute("""
        UPDATE jabatan_satuan js
        SET bezetting_pns = (SELECT count(*) FROM asn a WHERE a.jabatan_satuan_id=js.id),
            bezetting_cpns = 0,
            bezetting_pppk = 0
        WHERE NOT js.is_auto
    """)
    # Cap struktural per baris <= 1
    cur.execute("""
        UPDATE jabatan_satuan js
        SET bezetting_pns = 1, bezetting_cpns = 0, bezetting_pppk = 0
        FROM jabatan j
        WHERE j.id = js.jabatan_id
          AND j.jenis = 'Struktural'
          AND (COALESCE(js.bezetting_pns,0)+COALESCE(js.bezetting_cpns,0)+COALESCE(js.bezetting_pppk,0)) > 1
    """)

    # ---------- VERIFY ----------
    checks = """
        SELECT 'js_total', count(*)::text FROM jabatan_satuan
        UNION ALL SELECT 'js_excel', count(*)::text FROM jabatan_satuan WHERE NOT is_auto
        UNION ALL SELECT 'js_auto', count(*)::text FROM jabatan_satuan WHERE is_auto
        UNION ALL SELECT 'unit', count(*)::text FROM unit
        UNION ALL SELECT 'abk', COALESCE(sum(abk),0)::text FROM jabatan_satuan
        UNION ALL SELECT 'bez', COALESCE(sum(bezetting_total),0)::text FROM jabatan_satuan
        UNION ALL SELECT 'asn', count(*)::text FROM asn
        UNION ALL SELECT 'asn_linked', count(*)::text FROM asn WHERE jabatan_satuan_id IS NOT NULL
        UNION ALL SELECT 'asn_unlinked', count(*)::text FROM asn WHERE jabatan_satuan_id IS NULL
        UNION ALL SELECT 'mapping', count(*)::text FROM mapping_manual
        UNION ALL SELECT 'struk_gt1', count(*)::text FROM jabatan_satuan js JOIN jabatan j ON j.id=js.jabatan_id WHERE j.jenis='Struktural' AND js.bezetting_total>1
    """
    print("== VERIFY ==")
    cur.execute(checks)
    res = dict(cur.fetchall())
    for k, v in res.items():
        print(f"  {k} = {v}")
    cur.execute("""
        SELECT count(*) FROM asn a JOIN unit u ON u.id=a.unit_id
        JOIN jabatan_satuan js ON js.id=a.jabatan_satuan_id WHERE u.opd_id<>js.opd_id
    """)
    print(f"  cross_opd_unit = {cur.fetchone()[0]}")

    conn_obj.commit()
    print("\n== FASE 7 COMMITTED ==")

if __name__ == "__main__":
    main()
