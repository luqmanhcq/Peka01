/**
 * sync-planning-rows-from-json.js
 * =============================================================================
 * Menyelaraskan jabatan_satuan dengan excel-to-json.json (sumber patokan) per OPD.
 *
 * Perbaikan:
 *  1. no  → No dari JSON (urutan global 1..9038) untuk semua baris yang cocok.
 *  2. abk → ABK dari JSON (pasangan (JabatanId, UnorId) + index kemunculan).
 *  3. Sisipkan 11 baris JSON yang belum ada di DB, dengan OPD diambil dari
 *     UnorInduk/Unor, jabatan & unit dari donor atau dibuat baru.
 *
 * TIDAK menghapus baris tanpa simeg id (188 di antaranya punya ASN terpetakan).
 * Idempotent: baris yang sudah ada tidak ditambah lagi.
 *
 * Pemakaian:
 *   node sync-planning-rows-from-json.js            # dry-run
 *   node sync-planning-rows-from-json.js --apply    # tulis ke DB
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const JSON_FILE = path.resolve(__dirname, '../../document/excel-to-json.json');
const up = (s) => String(s || '').toUpperCase();
const norm = (s) => up(s).replace(/[^A-Z0-9]+/g, ' ').trim().replace(/_$/, '');

async function main() {
  const apply = process.argv.includes('--apply');
  const jrows = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'));

  const c = new Client({
    host: process.env.DB_HOST || '127.0.0.1', user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'Bismillah29', database: process.env.DB_NAME || 'sipeka'
  });
  await c.connect();
  try {
    const { rows: db } = await c.query(`
      SELECT js.id, js.no, js.abk, upper(js.simeg_jabatan_id) AS jid,
             upper(js.simeg_unor_id) AS uid, upper(js.simeg_unorinduk_id) AS uindukid,
             js.opd_id, o.nama AS opd_nama, js.jabatan_id, js.unit_id
        FROM jabatan_satuan js JOIN opd o ON o.id=js.opd_id
       ORDER BY o.nama, js.no NULLS LAST, js.id
    `);
    const { rows: opds } = await c.query('SELECT id, nama FROM opd');
    const { rows: jabs } = await c.query('SELECT id, nama FROM jabatan');
    const { rows: units } = await c.query('SELECT id, opd_id, nama FROM unit');

    const opdByNorm = new Map(opds.map(o => [norm(o.nama), o.id]));
    // Root: PEMERINTAH KABUPATEN LAMONGAN → KABUPATEN LAMONGAN
    const rootOpdId = opdByNorm.get('KABUPATEN LAMONGAN') || opds[0]?.id;
    const jabByName = new Map(jabs.map(j => [norm(j.nama), j.id]));
    const unitByKey = new Map(units.map(u => [`${u.opd_id}|${norm(u.nama)}`, u.id]));
    const dbByPair = new Map();
    for (const d of db) if (d.jid && d.uid) {
      const k = `${d.jid}|${d.uid}`;
      if (!dbByPair.has(k)) dbByPair.set(k, []);
      dbByPair.get(k).push(d);
    }

    // JSON dikelompokkan per pasangan, urutan global No
    const jmap = new Map();
    for (const r of [...jrows].sort((a,b)=>a.No-b.No)) {
      const k = `${up(r.JabatanId)}|${up(r.UnorId)}`;
      if (!jmap.has(k)) jmap.set(k, []);
      jmap.get(k).push(r);
    }

    const seen = new Map();
    const noUpdates = [], abkUpdates = [];
    let matched = 0, unmatchedDb = 0;
    for (const d of db) {
      if (!d.jid || !d.uid) continue;
      const k = `${d.jid}|${d.uid}`;
      const list = jmap.get(k);
      if (!list || !list.length) { unmatchedDb++; continue; }
      const i = seen.get(k) || 0;
      seen.set(k, i + 1);
      const j = list[Math.min(i, list.length - 1)];
      matched++;
      if (Number(d.no) !== Number(j.No)) noUpdates.push({ id: d.id, from: d.no, to: Number(j.No) });
      if (Number(d.abk) !== Number(j.ABK)) abkUpdates.push({ id: d.id, from: d.abk, to: Number(j.ABK) });
    }

    // Baris JSON yang belum terpakai → akan disisipkan
    const missing = [];
    for (const [k, list] of jmap) {
      const used = seen.get(k) || 0;
      for (let i = used; i < list.length; i++) missing.push(list[i]);
    }

    const inserts = [], skippedRoot = [];
    for (const r of missing) {
      // 6 baris root sudah diwakili 5 baris legacy di OPD KABUPATEN LAMONGAN
      // (BUPATI, WAKIL BUPATI, 3 staf ahli). Jangan duplikat.
      if (norm(r.Unor) === 'PEMERINTAH KABUPATEN LAMONGAN') { skippedRoot.push(r); continue; }
      const k = `${up(r.JabatanId)}|${up(r.UnorId)}`;
      const donor = (dbByPair.get(k) || [])[0];
      // OPD: root → KABUPATEN LAMONGAN; lainnya dari UnorInduk lalu Unor
      let opdId = null;
      if (norm(r.Unor) === 'PEMERINTAH KABUPATEN LAMONGAN') opdId = rootOpdId;
      else opdId = opdByNorm.get(norm(r.UnorInduk)) || opdByNorm.get(norm(r.Unor)) || donor?.opd_id || null;
      if (!opdId) continue;
      // Jabatan: donor → nama persis → nama tanpa suffix "LAMONGAN" → baru
      let jabId = donor?.jabatan_id || jabByName.get(norm(r.Jabatan));
      if (!jabId) jabId = jabByName.get(norm(r.Jabatan).replace(/ LAMONGAN$/, ''));
      // Unit: donor → unit dengan nama + opd yang sama → baru
      let unitId = donor?.unit_id || unitByKey.get(`${opdId}|${norm(r.Unor)}`);
      inserts.push({
        jabatan_id: jabId, unit_id: unitId, opd_id: opdId,
        jabatan: r.Jabatan, unit: r.Unor, opdNama: opds.find(o => o.id === opdId)?.nama,
        abk: Number(r.ABK) || 0, no: Number(r.No),
        jid: up(r.JabatanId), uid: up(r.UnorId), uinduk: up(r.UnorIndukId),
        jenis: r.JenisJabatan, needJabatan: !jabId, needUnit: !unitId
      });
    }

    console.log(JSON.stringify({
      dbRows: db.length, jsonRows: jrows.length, matched, unmatchedDb,
      noUpdates: noUpdates.length, abkUpdates: abkUpdates.length,
      missing: missing.length, toInsert: inserts.length, skippedRoot: skippedRoot.length,
      needNewJabatan: inserts.filter(i=>i.needJabatan).length,
      needNewUnit: inserts.filter(i=>i.needUnit).length
    }, null, 2));
    console.log('\nBaris akan disisipkan:');
    inserts.forEach(i => console.log(`  ${i.no} | ${i.jabatan} | ${i.unit} | OPD ${i.opdNama} | ABK ${i.abk}${i.needJabatan?' [jabatan baru]':''}${i.needUnit?' [unit baru]':''}`));

    if (!apply) { console.log('\nMODE DRY-RUN. Gunakan --apply untuk menulis.'); return; }

    await c.query('BEGIN');
    try {
      if (noUpdates.length) {
        // Dua fase: uq_js_source_slot (source_sheet, no) TIDAK deferrable.
        // Update langsung bisa menabrak nilai lama baris lain yang belum bergeser
        // (mis. DINAS KESEHATAN no=905). Kosongkan dulu semua no target → NULL,
        // lalu isi nilai final dalam satu statement berikutnya.
        await c.query(
          `UPDATE jabatan_satuan js SET no=NULL FROM unnest($1::uuid[]) v(id) WHERE js.id=v.id`,
          [noUpdates.map(x=>x.id)]);
        await c.query(
          `UPDATE jabatan_satuan js SET no=v.no FROM unnest($1::uuid[],$2::int[]) v(id,no) WHERE js.id=v.id`,
          [noUpdates.map(x=>x.id), noUpdates.map(x=>x.to)]);
      }
      if (abkUpdates.length) await c.query(
        `UPDATE jabatan_satuan js SET abk=v.abk FROM unnest($1::uuid[],$2::int[]) v(id,abk) WHERE js.id=v.id`,
        [abkUpdates.map(x=>x.id), abkUpdates.map(x=>x.to)]);

      let inserted = 0;
      for (const i of inserts) {
        // cegah duplikat jika script dijalankan ulang
        const exists = await c.query(
          `SELECT 1 FROM jabatan_satuan WHERE upper(simeg_jabatan_id)=$1 AND upper(simeg_unor_id)=$2 AND no=$3`,
          [i.jid, i.uid, i.no]);
        if (exists.rowCount) continue;

        if (!i.jabatan_id || !i.unit_id) {
          if (!i.jabatan_id) {
            const j = await c.query(`INSERT INTO jabatan(nama, jenis) VALUES($1,$2) RETURNING id`, [i.jabatan, i.jenis || null]);
            i.jabatan_id = j.rows[0].id;
          }
          if (!i.unit_id) {
            const u = await c.query(`INSERT INTO unit(opd_id, nama, level) VALUES($1,$2,3) RETURNING id`, [i.opd_id, i.unit]);
            i.unit_id = u.rows[0].id;
          }
        }
        await c.query(
          `INSERT INTO jabatan_satuan
             (jabatan_id, unit_id, opd_id, abk, no, simeg_jabatan_id, simeg_unor_id,
              simeg_unorinduk_id, slot_status, is_auto, urut_grup)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,'active',false,$9)`,
          [i.jabatan_id, i.unit_id, i.opd_id, i.abk, i.no, i.jid || null, i.uid || null, i.uinduk || null, i.no]);
        inserted++;
      }
      await c.query('DELETE FROM planning_snapshot');
      await c.query('COMMIT');
      console.log(`\nSELESAI: no diubah ${noUpdates.length}, abk diubah ${abkUpdates.length}, baris ditambah ${inserted}`);
    } catch (e) { await c.query('ROLLBACK'); throw e; }
  } finally { await c.end(); }
}
main().catch(e=>{console.error(e);process.exit(1)});
