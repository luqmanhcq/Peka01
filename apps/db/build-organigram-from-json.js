/**
 * build-organigram-from-json.js
 * =============================================================================
 * Membangun pohon struktur organisasi (5 tingkat: root + 4 anak) SATU-SATUNYA
 * dari document/excel-to-json.json.
 *
 * Aturan (sesuai permintaan):
 *  - Unor = patokan tempat jabatan berada.
 *  - "Unor atasan" = jabatan atasan: bila UnorId suatu baris struktural sama
 *    dengan JabatanId baris struktural lain, maka baris itulah induknya.
 *  - Jabatan STRUKTURAL memakai JabatanId sebagai identitas node (bukan UnorId).
 *    Karena JabatanId dipakai ulang antar-OPD, identitas node = scope:JabatanId.
 *  - Jabatan Fungsional/Pelaksana melekat pada node UNIT (UnorId)-nya.
 *  - ABK diambil persis dari JSON (tidak boleh ada yang hilang/duplikat).
 *  - Urutan anak mengikuti urutan kemunculan baris di JSON.
 *  - Kedalaman maksimal 5 tingkat; node ke-6 digabung ke induknya & dicatat di QA.
 *
 * Pemakaian:
 *   node build-organigram-from-json.js                     # dry-run + QA
 *   node build-organigram-from-json.js --out ../document/struktur-organisasi.json
 *   node build-organigram-from-json.js --out <file> --report <file>
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_JSON = path.resolve(__dirname, '../../document/excel-to-json.json');
const MAX_LEVEL = 5;

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const norm = (s) => String(s || '')
  .toUpperCase()
  .replace(/[^A-Z0-9]+/g, ' ')
  .replace(/\bSEKRETARIAT\b/g, 'SEKRETARIS')
  .replace(/\s+/g, ' ')
  .trim();

function build(rows) {
  const rootRow = rows.find(r => !r.UnorIndukId && r.UnorId) || rows[0];
  const rootId = rootRow.UnorId;

  // ------------------------------------------------------------------
  // 1) Segmentasi OPD berdasarkan urutan JSON.
  //    Awal segmen baru = baris Struktural dengan UnorInduk = KABUPATEN LAMONGAN.
  //    Segmen pertama (sebelum baris tersebut) = PEMERINTAH/SEKRETARIAT DAERAH.
  // ------------------------------------------------------------------
  const segments = [];
  let current = null;
  rows.forEach((r, idx) => {
    const isStart = r.JenisJabatan === 'Struktural' && norm(r.UnorInduk) === 'KABUPATEN LAMONGAN';
    if (isStart || !current) {
      current = {
        scope: isStart ? r.UnorId : rootId,
        opdNama: isStart ? r.Unor : rootRow.Unor,
        startIdx: idx, rows: []
      };
      segments.push(current);
    }
    current.rows.push({ ...r, _idx: idx, _abk: Number(r.ABK) || 0, _scope: current.scope, _opd: current.opdNama });
  });

  const key = (scope, id) => `${scope}|${id}`;

  const nodes = new Map();
  nodes.set(rootId, {
    id: rootId, key: rootId, nama: rootRow.Unor, jenis: 'Root', nodeKind: 'root',
    jabatanId: null, unorId: rootId, opdNama: rootRow.Unor, opdScope: rootId,
    parentId: null, level: 1, abk: 0, urut: 0, source: 'json-root', children: []
  });

  const qa = { cycles: [], capped: [], orphans: [], noParent: [] };

  for (const seg of segments) {
    const segRows = seg.rows;
    const structural = segRows.filter(r => r.JenisJabatan === 'Struktural' && r.JabatanId);
    const nonStructural = segRows.filter(r => r.JenisJabatan !== 'Struktural' && r.UnorId);

    const byJab = new Map();
    for (const r of structural) if (!byJab.has(r.JabatanId)) byJab.set(r.JabatanId, r);

    const byJabName = new Map();
    const byUnorName = new Map();
    for (const r of structural) {
      const jn = norm(r.Jabatan);
      if (jn) { if (!byJabName.has(jn)) byJabName.set(jn, []); byJabName.get(jn).push(r); }
      const un = norm(r.Unor);
      if (un) { if (!byUnorName.has(un)) byUnorName.set(un, []); byUnorName.get(un).push(r); }
    }
    const nearest = (list, idx, selfId) => {
      if (!list || !list.length) return null;
      const ok = list.filter(r => r.JabatanId !== selfId);
      if (!ok.length) return null;
      return ok.reduce((a, b) => Math.abs(b._idx - idx) < Math.abs(a._idx - idx) ? b : a);
    };

    const parentOfStructural = (r, isFirst) => {
      if (isFirst || r.UnorId === rootId) return rootId;
      // 1) Unor atasan == Jabatan atasan (aturan utama, dalam segmen yang sama)
      if (r.UnorId && r.UnorId !== r.JabatanId && byJab.has(r.UnorId)) {
        return key(seg.scope, r.UnorId);
      }
      // 2) UnorInduk cocok dengan nama jabatan struktural
      let m = nearest(byJabName.get(norm(r.UnorInduk)), r._idx, r.JabatanId);
      if (m) return key(seg.scope, m.JabatanId);
      // 3) UnorInduk cocok dengan nama Unor dari jabatan struktural
      m = nearest(byUnorName.get(norm(r.UnorInduk)), r._idx, r.JabatanId);
      if (m) return key(seg.scope, m.JabatanId);
      // 4) Fallback urutan JSON
      const same = structural.filter(x => x._idx < r._idx && norm(x.UnorInduk) === norm(r.UnorInduk) && x.JabatanId !== r.JabatanId);
      if (same.length) return key(seg.scope, same[same.length - 1].JabatanId);
      qa.noParent.push({ id: r.JabatanId, nama: r.Jabatan, opd: seg.opdNama });
      return rootId;
    };

    // 2) Node jabatan struktural
    structural.forEach((r, si) => {
      const k = key(seg.scope, r.JabatanId);
      if (!nodes.has(k)) {
        const p = parentOfStructural(r, si === 0);
        nodes.set(k, {
          id: r.JabatanId, key: k, nama: r.Jabatan, jenis: 'Struktural', nodeKind: 'jabatan',
          jabatanId: r.JabatanId, unorId: r.UnorId, opdNama: seg.opdNama, opdScope: seg.scope,
          parentId: p, level: 0, abk: 0, urut: r._idx,
          source: p !== rootId ? 'unor-jabatan' : (si === 0 ? 'kepala-opd' : 'nama-urutan'),
          children: []
        });
      }
      nodes.get(k).abk += r._abk;
    });

    // 3) Node unit untuk jabatan non-struktural
    const structuralByUnor = new Map();
    for (const r of structural) {
      if (!structuralByUnor.has(r.UnorId)) structuralByUnor.set(r.UnorId, []);
      structuralByUnor.get(r.UnorId).push(r);
    }
    // "KEPALA SUB BAGIAN X" memimpin unit "SUB BAGIAN X" — cocokkan nama jabatan
    // dengan nama Unor setelah awalan KEPALA/DIREKTUR/CAMAT dibuang.
    const unitNameIndex = new Map();
    for (const r of structural) {
      const un = norm(r.Jabatan).replace(/^(KEPALA|DIREKTUR|CAMAT|LURAH)\s+/, '');
      if (!un) continue;
      if (!unitNameIndex.has(un)) unitNameIndex.set(un, []);
      unitNameIndex.get(un).push(r);
    }

    const unitParent = (unorId, r) => {
      if (unorId === rootId) return rootId;
      const heads = structuralByUnor.get(unorId);
      if (heads && heads.length) {
        const h = heads.find(x => x.JabatanId !== unorId) || heads[0];
        return key(seg.scope, h.JabatanId);
      }
      if (byJab.has(unorId)) return key(seg.scope, unorId);
      const sameName = structural.filter(x => norm(x.Unor) === norm(r.Unor) && x._idx <= r._idx);
      if (sameName.length) return key(seg.scope, sameName[sameName.length - 1].JabatanId);
      // Aturan nama jabatan -> nama unit (instruksi: ikutkan sesuai nama jabatan)
      const byHead = nearest(unitNameIndex.get(norm(r.Unor)), r._idx, null);
      if (byHead) return key(seg.scope, byHead.JabatanId);
      let m = nearest(byJabName.get(norm(r.UnorInduk)), r._idx, null);
      if (!m) m = nearest(byJabName.get(`KEPALA ${norm(r.UnorInduk)}`), r._idx, null);
      if (!m) m = nearest(byJabName.get(`KEPALA UPT ${norm(r.UnorInduk)}`), r._idx, null);
      if (m) return key(seg.scope, m.JabatanId);
      qa.noParent.push({ id: unorId, nama: r.Unor, opd: seg.opdNama });
      return rootId;
    };

    for (const r of nonStructural) {
      const k = key(seg.scope, r.UnorId);
      if (!nodes.has(k)) {
        nodes.set(k, {
          id: r.UnorId, key: k, nama: r.Unor || '(Tanpa Unor)', jenis: 'Unit', nodeKind: 'unit',
          jabatanId: null, unorId: r.UnorId, opdNama: seg.opdNama, opdScope: seg.scope,
          parentId: unitParent(r.UnorId, r), level: 0, abk: 0, urut: r._idx,
          source: structuralByUnor.has(r.UnorId) ? 'unor-kepala' : 'unor-nama', children: []
        });
      }
      nodes.get(k).abk += r._abk;
    }
  }

  // 4) Level, siklus, batas 5 tingkat (gabungkan node berlebih ke induknya)
  const levelOf = (k) => {
    const seen = new Set();
    let cur = k, lvl = 1;
    while (cur && cur !== rootId) {
      if (seen.has(cur)) { qa.cycles.push(cur); return MAX_LEVEL; }
      seen.add(cur);
      const n = nodes.get(cur);
      if (!n) return lvl;
      cur = n.parentId;
      lvl++;
      if (lvl > 20) { qa.cycles.push(k); return MAX_LEVEL; }
    }
    return lvl;
  };

  for (const n of nodes.values()) {
    if (n.nodeKind === 'root') continue;
    if (!nodes.has(n.parentId)) { qa.orphans.push(n.key); n.parentId = rootId; }
    n.level = levelOf(n.key);
    if (n.level > MAX_LEVEL) {
      const p = nodes.get(n.parentId);
      if (p && !p._drop) {
        p.abk += n.abk;
        qa.capped.push({ id: n.id, nama: n.nama, level: n.level, mergedInto: p.id, mergedIntoNama: p.nama });
        n._drop = true;
      }
    }
  }

  // 5) Susun pohon akhir
  for (const n of nodes.values()) {
    if (n._drop) continue;
    if (n.nodeKind === 'root') continue;
    const p = nodes.get(n.parentId);
    if (p && !p._drop) p.children.push(n);
    else { qa.orphans.push(n.key); n.parentId = rootId; nodes.get(rootId).children.push(n); }
  }
  const sortKids = (arr) => {
    arr.sort((a, b) => a.urut - b.urut || a.nama.localeCompare(b.nama));
    arr.forEach(n => sortKids(n.children));
  };
  sortKids(nodes.get(rootId).children);

  const all = [];
  const walk = (n) => { all.push(n); n.children.forEach(walk); };
  walk(nodes.get(rootId));

  const totalAbk = all.reduce((s, n) => s + n.abk, 0);
  const inputAbk = rows.reduce((s, r) => s + (Number(r.ABK) || 0), 0);
  const serialize = (n) => ({
    id: n.id, key: n.key, nama: n.nama, jenis: n.jenis, nodeKind: n.nodeKind,
    jabatanId: n.jabatanId, unorId: n.unorId, opdNama: n.opdNama, opdScope: n.opdScope,
    parentId: n.parentId, level: n.level, abk: n.abk, urut: n.urut, source: n.source,
    children: n.children.map(serialize)
  });

  return {
    rootId, rootName: rootRow.Unor, maxLevel: MAX_LEVEL,
    source: 'excel-to-json.json',
    meta: {
      rows: rows.length, segments: segments.length,
      structural: rows.filter(r => r.JenisJabatan === 'Struktural').length,
      inputAbk, outputAbk: totalAbk, balanced: inputAbk === totalAbk,
      nodeCount: all.length,
      levelCount: all.reduce((a, n) => { a[n.level] = (a[n.level] || 0) + 1; return a; }, {}),
      sourceCount: all.reduce((a, n) => { a[n.source] = (a[n.source] || 0) + 1; return a; }, {}),
      qa: { cycles: [...new Set(qa.cycles)].length, capped: qa.capped.length, orphans: [...new Set(qa.orphans)].length, noParent: qa.noParent.length }
    },
    qa: { cycles: [...new Set(qa.cycles)], capped: qa.capped, orphans: [...new Set(qa.orphans)], noParent: qa.noParent },
    tree: [serialize(nodes.get(rootId))]
  };
}

function main() {
  const jsonFile = arg('--json', DEFAULT_JSON);
  const outFile = arg('--out', null);
  const reportFile = arg('--report', null);
  const rows = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  const out = build(rows);

  console.log(JSON.stringify(out.meta, null, 2));
  if (out.qa.capped.length) {
    console.log('\nNode digabung karena melebihi 5 tingkat (contoh 10):');
    out.qa.capped.slice(0, 10).forEach(x => console.log(`  L${x.level} ${x.nama.slice(0, 55)} -> ${x.mergedIntoNama.slice(0, 45)}`));
  }
  if (out.qa.noParent.length) console.log('\nTanpa induk (contoh 10):', out.qa.noParent.slice(0, 10).map(x => x.nama.slice(0, 45)));
  if (outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
    console.log('\nDitulis:', outFile);
  }
  if (reportFile) {
    fs.mkdirSync(path.dirname(reportFile), { recursive: true });
    fs.writeFileSync(reportFile, JSON.stringify(out.qa, null, 2));
    console.log('Laporan QA:', reportFile);
  }
  if (!out.meta.balanced) {
    console.error('\nABK TIDAK SEIMBANG! Input', out.meta.inputAbk, 'Output', out.meta.outputAbk);
    process.exitCode = 1;
  }
}

if (require.main === module) main();
module.exports = { build, norm, MAX_LEVEL };
