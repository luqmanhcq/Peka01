#!/usr/bin/env python3
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
"""Recompute urut_grup per OPD sesuai urutan kemunculan pertama unit di Excel."""
import openpyxl, pg8000
from collections import defaultdict

wb = openpyxl.load_workbook(str(ROOT / "document/output_peta_all_baru_with_id.xlsx"), read_only=True, data_only=True)
c = pg8000.connect(user="postgres", password="Bismillah29", host="127.0.0.1", port=5432, database="sipeka")
cur = c.cursor()
cur.execute("SELECT upper(simeg_id), sipeka_id::text FROM simeg_map WHERE kind='unor'"); unor_map = dict(cur.fetchall())
cur.execute("SELECT id::text, upper(trim(nama)) FROM opd"); ops = cur.fetchall()
cur.execute("SELECT id::text FROM opd WHERE upper(trim(nama))='SEKRETARIAT DAERAH'"); setda = cur.fetchone()[0]

def find_opd(sheet):
    hits = [oid for oid, n in ops if n.startswith(sheet) or sheet.startswith(n)]
    if len(hits) == 1: return hits[0]
    if sheet.startswith('BAGIAN'): return setda
    return None

for sh in wb.sheetnames:
    ws = wb[sh]; it = ws.iter_rows(values_only=True)
    header = [str(h).strip() if h else "" for h in next(it)]
    idx = {h: i for i, h in enumerate(header)}
    shu = sh.strip().upper()
    oid = find_opd(shu)
    if not oid: continue
    seen = set(); urut_map = {}; seq = 0
    for r2 in it:
        if r2 is None or all(v is None or str(v).strip() == "" for v in r2): continue
        uid28 = str(r2[idx['UnorId']]).strip().upper()
        tu = unor_map.get(uid28)
        if not tu or tu in seen: continue
        seen.add(tu); seq += 1; urut_map[tu] = seq
    cur.execute("SELECT id::text, unit_id::text FROM jabatan_satuan WHERE opd_id=%s AND NOT is_auto", [oid])
    js_unit = cur.fetchall()
    for js_id, uid in js_unit:
        if uid in urut_map:
            cur.execute("UPDATE jabatan_satuan SET urut_grup=%s WHERE id::text=%s", [urut_map[uid], js_id])
    print(f"{shu[:28]:28} urut_grup max={seq}, baris Excel={len(js_unit)}")
c.commit()
print("commit")
