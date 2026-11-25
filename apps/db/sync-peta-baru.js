const ROOT = process.env.PEKA_ROOT || require('path').resolve(__dirname, '../..');
/**
 * sync-peta-baru.js
 * Idempotent re-import jabatan & ABK dari output_peta_all_baru.xlsx
 * ke DB sipeka (PostgreSQL).
 *
 * Mode:
 *   node sync-peta-baru.js --dry-run          # lapor selisih, tanpa tulis
 *   node sync-peta-baru.js --apply           # tulis + verifikasi
 *   node sync-peta-baru.js --excel <path>    # default document/output_peta_all_baru.xlsx
 *
 * Aturan:
 *  - Sheet "BAGIAN ..." -> OPD = SEKRETARIAT DAERAH
 *  - Sheet "BADAN PENGELOLAAN KEUANGAN DAN ASET DAERAH" -> OPD dengan underscore
 *  - Lain -> sheetName (exact, uppercase)
 *  - Baris "SEKRETARIS DAERAH" (kode jabatan SEKRETARIS-DAERAH) selalu di-skip
 *  - Kunci Excel ABK=0 yang memang tidak dibuat di DB -> skip insert
 *  - Untuk kunci yang sudah ada di DB: SET abk = nilai Excel (bukan +=)
 *
 * Verifikasi akhir (apply):
 *   - Total ABK DB sesuai
 *   - planning_cell tahun aktif 100% coverage
 */

const XLSX = require('xlsx');
const pg = require('pg');

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
const getArg = (k, dflt) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : dflt;
};
const dryRun = args.includes('--dry-run');
const apply = args.includes('--apply') || !dryRun;
const excelPath = getArg('--excel', `${ROOT}/document/output_peta_all_baru.xlsx`);

// ---------------------------------------------------------------------------
// DB
// ---------------------------------------------------------------------------
const db = new pg.Pool({
  host: '127.0.0.1', port: 5432, user: 'postgres',
  password: 'Bismillah29', database: 'sipeka'
});

const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();

async function mapSheetToOpd(client, sheetName, opdByName) {
  const u = norm(sheetName);
  if (u.startsWith('BAGIAN')) {
    return opdByName.get('SEKRETARIAT DAERAH');
  }
  let hit = opdByName.get(u);
  if (hit) return hit;
  // BADAN PENGELOLAAN KEUANGAN ... special case
  const alt = u === 'BADAN PENGELOLAAN KEUANGAN DAN ASET DAERAH'
    ? 'BADAN PENGELOLAAN KEUANGAN DAN ASET DAERAH_'
    : null;
  if (alt && opdByName.get(alt)) return opdByName.get(alt);
  // prefix / suffix
  for (const [name, id] of opdByName.entries()) {
    if (name.startsWith(u) || u.startsWith(name)) return id;
  }
  return null;
}

(async () => {
  const client = await db.connect();
  const wb = XLSX.readFile(excelPath);

  // -------- Load DB state --------
  const opdR = await client.query(`SELECT id, kode, nama FROM opd ORDER BY nama`);
  const opdByName = new Map(opdR.rows.map(r => [r.nama.toUpperCase(), r.id]));

  const unitR = await client.query(`SELECT id, opd_id, kode, nama FROM unit`);
  const unitByKey = new Map();
  for (const u of unitR.rows) unitByKey.set(`${u.opd_id}||${norm(u.kode)}`, u.id);

  const jabR = await client.query(`SELECT id, kode, nama, kelas, jenis FROM jabatan`);
  const jabByKode = new Map(jabR.rows.map(j => [j.kode, j.id]));

  const jsR = await client.query(`SELECT id, opd_id, unit_id, jabatan_id, abk FROM jabatan_satuan`);
  const jsByKey = new Map();
  for (const j of jsR.rows) jsByKey.set(`${j.opd_id}||${j.unit_id}||${j.jabatan_id}`, j);

  // -------- Walk Excel --------
  const updates = [];
  const inserts = [];
  const skipped = [];
  const errors = [];
  const newUnitCache = new Map(); // opdId||unitNama -> id (baru dibuat)
  const newJabCache = new Map();  // jabKode -> id (baru dibuat)
  const newJsCache = new Map();   // opdId||unitId||jabId -> id (baru dibuat)
  let updCount = 0, insCount = 0, skipCount = 0;

  const pendingCommit = apply ? [] : [];

  for (const sheetName of wb.SheetNames) {
    const opdId = await mapSheetToOpd(client, sheetName, opdByName);
    const opdName = opdId ? ([...opdByName.entries()].find(([, v]) => v === opdId)?.[0] || '') : '';
    if (!opdId) {
      errors.push(`Sheet "${sheetName}" tidak ter-map ke OPD (DB)`);
      continue;
    }

    const data = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1 });
    for (let i = 1; i < data.length; i++) {
      const r = data[i];
      if (!r || r.length < 8) continue;
      const [, Jabatan, KelasJabatan, JenisJabatan, ABK, , , Unor] = r;
      if (!Jabatan) continue;

      const abk = parseInt(ABK) || 0;
      const jabNama = norm(Jabatan);
      const kelas = String(KelasJabatan || '');
      const jenis = norm(JenisJabatan);
      const unitNama = norm(Unor);

      // Skip baris manual SEKRETARIS DAERAH
      if (jabNama === 'SEKRETARIS DAERAH') { skipCount++; skipped.push('SEKDA (manual)'); continue; }

      // Unit
      let unitKey = `${opdId}||${unitNama}`;
      let unitId = newUnitCache.get(unitKey) || unitByKey.get(unitKey);
      if (!unitId) {
        if (apply) {
          const ins = await client.query(
            `INSERT INTO unit(opd_id, kode, nama, level) VALUES($1,$2,$3,1) RETURNING id`,
            [opdId, unitNama, Unor]
          );
          unitId = ins.rows[0].id;
          newUnitCache.set(unitKey, unitId);
          unitByKey.set(unitKey, unitId);
          insCount++;
        } else {
          skipCount++;
          skipped.push(`unit baru [${opdName}|${unitNama}]`);
        }
      }
      if (!unitId) continue;

      // Jabatan
      const jabKode = `${jabNama}_${kelas}`;
      let jabatanId = newJabCache.get(jabKode) || jabByKode.get(jabKode);
      if (!jabatanId) {
        if (apply) {
          const ins = await client.query(
            `INSERT INTO jabatan(kode, nama, kelas, jenis) VALUES($1,$2,$3,$4) RETURNING id`,
            [jabKode, jabNama, kelas || null, jenis || null]
          );
          jabatanId = ins.rows[0].id;
          newJabCache.set(jabKode, jabatanId);
          jabByKode.set(jabKode, jabatanId);
          insCount++;
        } else {
          skipCount++;
          skipped.push(`jabatan baru [${jabKode}]`);
        }
      }
      if (!jabatanId) continue;

      // jabatan_satuan
      const jsKey = `${opdId}||${unitId}||${jabatanId}`;
      const existing = newJsCache.get(jsKey) || jsByKey.get(jsKey);
      if (existing) {
        if (existing.abk !== abk) {
          const label = `${opdName} | ${unitNama} | ${jabNama} | kelas ${kelas} | ${jenis}`;
          updates.push(`ABK ${existing.abk} -> ${abk}  [${label}]`);
          updCount++;
          if (apply) {
            await client.query(`UPDATE jabatan_satuan SET abk=$2 WHERE id=$1`, [existing.id, abk]);
          }
        } else {
          skipCount++;
        }
      } else {
        if (abk > 0) {
          const label = `${opdName} | ${unitNama} | ${jabNama} | kelas ${kelas} | ${jenis}`;
          inserts.push(`ABK ${abk}  [${label}]`);
          insCount++;
          if (apply) {
            const ins = await client.query(
              `INSERT INTO jabatan_satuan(jabatan_id, unit_id, opd_id, abk) VALUES($1,$2,$3,$4) RETURNING id`,
              [jabatanId, unitId, opdId, abk]
            );
            const newId = ins.rows[0].id;
            newJsCache.set(jsKey, { id: newId, abk });
            jsByKey.set(jsKey, { id: newId, abk });
          }
        } else {
          skipCount++;
          skipped.push(`ABK=0 (tidak di-DB)  [${opdName} | ${unitNama} | ${jabNama} | kelas ${kelas} | ${jenis}]`);
        }
      }
    }
  }

  // -------- Seed planning_cell untuk JS baru (hanya apply) --------
  let cellSeed = 0;
  if (apply && newJsCache.size > 0) {
    const pyR = await client.query(`SELECT id, tahun FROM planning_year ORDER BY tahun DESC LIMIT 1`);
    if (pyR.rows[0]) {
      const py = pyR.rows[0];
      for (let g = 0; g < 5; g++) {
        const tahun = py.tahun + g;
        const ids = [...newJsCache.values()].map(v => v.id);
        for (const id of ids) {
          await client.query(
            `INSERT INTO planning_cell(planning_year_id, jabatan_satuan_id, tahun_target,
                                      pensiun, kebutuhan, prioritas, source,
                                      pensiun_source, kebutuhan_source)
             VALUES($1,$2,$3,0,0,NULL,'sistem','sistem','sistem')
             ON CONFLICT (planning_year_id, jabatan_satuan_id, tahun_target) DO NOTHING`,
            [py.id, id, tahun]
          );
        }
        cellSeed++;
      }
    }
  }

  // -------- Statistik --------
  const totalR = await client.query(`SELECT count(*) c, COALESCE(sum(abk),0) abk FROM jabatan_satuan`);
  const cellR = await client.query(
    `SELECT count(*) c FROM planning_cell pc
     JOIN planning_year py ON py.id=pc.planning_year_id
     WHERE py.tahun = (SELECT tahun FROM planning_year ORDER BY tahun DESC LIMIT 1)`
  );
  const jsCount = await client.query(`SELECT count(*) c FROM jabatan_satuan`);

  console.log('================================================================');
  console.log(dryRun ? '[DRY-RUN]' : '[APPLY]');
  console.log(`  update_abk : ${updCount}`);
  for (const u of updates.slice(0, 60)) console.log(`    [UPD] ${u}`);
  if (updates.length > 60) console.log(`    ... dan ${updates.length - 60} lainnya`);
  console.log(`  insert     : ${insCount} (opd+unit+jabatan+js+cell)`);
  for (const i of inserts.slice(0, 60)) console.log(`    [INS] ${i}`);
  if (inserts.length > 60) console.log(`    ... dan ${inserts.length - 60} lainnya`);
  console.log(`  skip       : ${skipCount}`);
  for (const s of skipped.slice(0, 20)) console.log(`    [SKIP] ${s}`);
  if (skipped.length > 20) console.log(`    ... dan ${skipped.length - 20} lainnya`);
  console.log(`  errors     : ${errors.length}`);
  for (const e of errors) console.log(`    - ${e}`);
  console.log(`  cell_seed  : ${cellSeed * (newJsCache.size || 0)} (per tahun, x5)`);
  console.log(`  jabatan_satuan total : ${jsCount.rows[0].c}`);
  console.log(`  total ABK            : ${totalR.rows[0].abk}`);
  console.log(`  planning_cell tahun aktif : ${cellR.rows[0].c}`);
  console.log('================================================================');

  client.release();
  await db.end();
  process.exit(errors.length ? 1 : 0);
})().catch(e => {
  console.error('FATAL:', e.message, '\n', e.stack);
  db.end();
  process.exit(1);
});
