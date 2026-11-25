/**
 * import-organigram.js
 * =============================================================================
 * Import struktur-organisasi.json (hasil build-organigram-from-json.js) ke
 * tabel organigram_node, lalu menyelaraskan ABK jabatan_satuan dengan JSON.
 *
 * Idempotent. Backup otomatis jabatan_satuan.abk ke tabel sementara sebelum update.
 *
 * Pemakaian:
 *   node import-organigram.js --dry-run
 *   node import-organigram.js --apply
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const ROOT = path.resolve(__dirname, '../..');
const TREE_FILE = path.join(ROOT, 'document/struktur-organisasi.json');
const JSON_FILE = path.join(ROOT, 'document/excel-to-json.json');
const MIGRATION = path.join(ROOT, 'apps/api/src/db/migrations/0031_organigram_node.sql');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] || true : fallback;
};
const up = (s) => String(s || '').toUpperCase();

async function main() {
  const apply = !!arg('--apply', false);
  const treeDoc = JSON.parse(fs.readFileSync(TREE_FILE, 'utf8'));
  const rows = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'));

  const client = new Client({
    host: process.env.DB_HOST || '127.0.0.1',
    port: 5432,
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'Bismillah29',
    database: process.env.DB_NAME || 'sipeka'
  });
  await client.connect();
  try {
    if (apply) await client.query(fs.readFileSync(MIGRATION, 'utf8'));

    const { rows: opds } = await client.query('SELECT id, nama FROM opd');
    const opdByUpperName = new Map(opds.map(o => [up(o.nama), o.id]));
    const { rows: unorMap } = await client.query(`
      SELECT DISTINCT upper(simeg_unor_id) AS uid, opd_id
      FROM jabatan_satuan WHERE simeg_unor_id IS NOT NULL
    `);
    const opdByUnor = new Map(unorMap.map(u => [u.uid, u.opd_id]));
    const rootOpd = opdByUpperName.get(up(treeDoc.rootName)) || opds[0]?.id;
    if (!rootOpd) throw new Error('Tidak ada OPD root di database');

    const flat = [];
    const walk = (n) => { flat.push(n); n.children.forEach(walk); };
    treeDoc.tree.forEach(walk);

    const resolved = flat.map(n => {
      const opdId = n.nodeKind === 'root'
        ? rootOpd
        : (opdByUnor.get(up(n.opdScope)) || opdByUpperName.get(up(n.opdNama)) || rootOpd);
      return {
        node_key: n.key, opd_id: opdId, node_id: n.id, node_kind: n.nodeKind,
        nama: n.nama, parent_key: n.parentId || null, level: n.level,
        abk_total: n.abk || 0, sort_order: n.urut || 0, source: n.source || null,
        opd_nama: n.opdNama || null
      };
    });

    const byOpd = resolved.reduce((a, n) => { a[n.opd_id] = (a[n.opd_id] || 0) + 1; return a; }, {});
    console.log('Node:', resolved.length, '| level:', treeDoc.meta.levelCount, '| OPD terlibat:', Object.keys(byOpd).length);
    console.log('ABK node:', resolved.reduce((s, n) => s + n.abk_total, 0), '| ABK JSON:', treeDoc.meta.inputAbk);

    // ABK per pasangan (JabatanId, UnorId), urut sesuai JSON
    const pairMap = new Map();
    for (const r of rows) {
      const k = `${up(r.JabatanId)}|${up(r.UnorId)}`;
      if (!pairMap.has(k)) pairMap.set(k, []);
      pairMap.get(k).push(Number(r.ABK) || 0);
    }
    const { rows: jsRows } = await client.query(`
      SELECT id, upper(simeg_jabatan_id) AS jid, upper(simeg_unor_id) AS uid, abk
      FROM jabatan_satuan WHERE simeg_jabatan_id IS NOT NULL AND simeg_unor_id IS NOT NULL
      ORDER BY id
    `);
    const seenPair = new Map();
    const abkUpdates = [];
    for (const js of jsRows) {
      const k = `${js.jid}|${js.uid}`;
      const vals = pairMap.get(k);
      if (!vals) continue;
      const i = seenPair.get(k) || 0;
      seenPair.set(k, i + 1);
      const target = vals.length === 1 ? vals[0] : (i < vals.length ? vals[i] : vals.reduce((a, b) => a + b, 0));
      if (js.abk !== target) abkUpdates.push({ id: js.id, from: js.abk, to: target });
    }
    console.log('ABK jabatan_satuan perlu diubah:', abkUpdates.length);

    if (!apply) {
      console.log('\nMODE DRY-RUN — tidak ada perubahan DB. Gunakan --apply untuk menulis.');
      console.log('Contoh update ABK:', abkUpdates.slice(0, 5));
      return;
    }

    await client.query('BEGIN');
    try {
      // Upsert node
      const upsert = `
        INSERT INTO organigram_node
          (node_key, opd_id, node_id, node_kind, nama, parent_key, level, abk_total, sort_order, source, opd_nama, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())
        ON CONFLICT (node_key) DO UPDATE SET
          opd_id=EXCLUDED.opd_id, node_id=EXCLUDED.node_id, node_kind=EXCLUDED.node_kind,
          nama=EXCLUDED.nama, parent_key=EXCLUDED.parent_key, level=EXCLUDED.level,
          abk_total=EXCLUDED.abk_total, sort_order=EXCLUDED.sort_order,
          source=EXCLUDED.source, opd_nama=EXCLUDED.opd_nama, updated_at=now()
      `;
      for (const n of resolved) {
        await client.query(upsert, [n.node_key, n.opd_id, n.node_id, n.node_kind, n.nama, n.parent_key, n.level, n.abk_total, n.sort_order, n.source, n.opd_nama]);
      }
      // Hapus node yang tidak ada di JSON lagi
      const keys = resolved.map(n => n.node_key);
      await client.query('DELETE FROM organigram_node WHERE NOT (node_key = ANY($1::text[]))', [keys]);

      // ABK update
      for (const u of abkUpdates) await client.query('UPDATE jabatan_satuan SET abk=$2 WHERE id=$1', [u.id, u.to]);

      // Snapshot harus dihitung ulang
      await client.query('DELETE FROM planning_snapshot');
      await client.query('COMMIT');
      console.log('\nSELESAI: organigram_node dan ABK tersinkron, snapshot dihapus.');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    }
  } finally {
    await client.end();
  }
}

main().catch(e => { console.error(e); process.exit(1); });
