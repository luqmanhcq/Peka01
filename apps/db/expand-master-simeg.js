/**
 * expand-master-simeg.js
 * ======================
 * Perbesar master Sipeka (jabatan + unit + jabatan_satuan) agar mencakup
 * semua jabatan yang ada di ASN Simegilan. Tambah baris, TIDAK hapus.
 *
 * Sumber: asn.raw_data (Simegilan payload) + simeg_map + simeg_unor.
 *
 * Alur:
 *  1. Kumpulkan (jabatannama, jenisjabatan, eselon, golruangakhir, unorindukid, unorid)
 *     unik dari asn.raw_data
 *  2. Map jenisjabatan -> jenis Sipeka (Pelaksana/Fungsional/Struktural)
 *  3. Infer kelas dari eselon (struktural) atau jenjang fungsional (fungsional)
 *     atau default per jenis
 *  4. Upsert jabatan (nama + jenis + kelas) ON CONFLICT(nama,jenis) DO NOTHING
 *  5. Map (unorindukid -> opd.id, unorid -> unit.id) via simeg_map
 *  6. Buat unit baru bila unorid belum punya unit Sipeka
 *  7. Upsert jabatan_satuan(opd,unit,jabatan) abk=0 ON CONFLICT DO NOTHING
 *  8. Seed planning_cell untuk JS baru
 *
 * Mode:
 *   node expand-master-simeg.js --dry-run
 *   node expand-master-simeg.js --apply
 */

const pg = require('pg');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const apply = args.includes('--apply') || !dryRun;

const db = new pg.Pool({
  host: process.env.DB_HOST || '127.0.0.1', port: 5432, user: 'postgres',
  password: process.env.DB_PASSWORD || 'Bismillah29', database: process.env.DB_NAME || 'sipeka',
});

// Map jenisjabatan Simegilan -> jenis Sipeka
const JENIS_MAP = {
  FUNGSIONAL_UMUM: 'Pelaksana',
  FUNGSIONAL: 'Fungsional',          // kategori umum
  FUNGSIONAL_TERTENTU: 'Fungsional',
  STRUKTURAL: 'Struktural',
};

// Infer kelas dari eselon (struktural)
const ESELON_KELAS = {
  'I/A': 13, 'I/a': 13, 'I/B': 12, 'I/b': 12,
  'II/A': 11, 'II/a': 11, 'II/B': 10, 'II/b': 10,
  'III/A': 9, 'III/a': 9, 'III/B': 8, 'III/b': 8,
  'IV/A': 7, 'IV/a': 7, 'IV/B': 6, 'IV/b': 6,
};

// Infer kelas dari jenjang fungsional (golruangakhir + jenjang)
function inferKelasFungsional(jenjang, gol) {
  const j = String(jenjang || '').toLowerCase();
  const g = String(gol || '').toLowerCase();
  if (j.includes('pemula') || g.startsWith('i')) return 4;
  if (j.includes('terampil')) return 4;
  if (j.includes('mahir')) return 6;
  if (j.includes('penyelia')) return 8;
  if (j.includes('ahli pertama')) return 8;
  if (j.includes('ahli madya')) return 10;
  if (j.includes('pembina pertama')) return 12;
  if (j.includes('pembina')) return 12;
  if (j.includes('ahli utama')) return 14;
  if (j.includes('ahli')) return 8;
  // default dari gol
  const gmap = { i: 4, ii: 4, iii: 6, iv: 7, v: 8, vi: 9, vii: 10, viii: 11, ix: 12 };
  return gmap[g] || 6;
}

function inferKelas(jenis, eselon, jenjang, gol) {
  if (jenis === 'Struktural') {
    const e = String(eselon || '').toUpperCase().replace(/\s+/g, '');
    if (e && e !== 'NON' && e !== 'NONESELON') {
      for (const [k, v] of Object.entries(ESELON_KELAS)) {
        if (k.toUpperCase() === e) return v;
      }
    }
    return 9; // default struktural
  }
  if (jenis === 'Fungsional') {
    return inferKelasFungsional(jenjang, gol);
  }
  return 6; // default Pelaksana
}

(async () => {
  const client = await db.connect();

  // 1. Kumpulkan data unik
  const rows = (await client.query(`
    SELECT DISTINCT
      raw_data->>'jabatannama'     AS jab,
      raw_data->>'jenisjabatan'    AS jj,
      raw_data->>'eselon'          AS es,
      raw_data->>'golruangakhir'   AS gol,
      raw_data->>'jenjang'         AS jenjang,
      raw_data->>'unorindukid'     AS uiid,
      raw_data->>'unorid'          AS uorid,
      raw_data->>'unorinduknama'   AS uinm,
      raw_data->>'unornama'        AS unm
    FROM asn
    WHERE raw_data IS NOT NULL
      AND raw_data->>'jabatannama' IS NOT NULL
  `)).rows;

  // 2. Load state DB
  const opdR = await client.query(`SELECT id, upper(nama) AS nama_u FROM opd`);
  const opdByName = new Map(opdR.rows.map(r => [String(r.nama_u).replace(/_+\d*$/, '').replace(/[^A-Z0-9]/g, ''), r.id]));

  const unitR = await client.query(`SELECT id, opd_id, upper(nama) AS nama_u FROM unit`);
  const unitByKey = new Map();
  for (const u of unitR.rows) unitByKey.set(`${u.opd_id}||${String(u.nama_u).replace(/_+\d*$/, '').replace(/[^A-Z0-9]/g, '')}`, u.id);

  const jabR = await client.query(`SELECT id, nama, jenis FROM jabatan`);
  const jabByKey = new Map();
  for (const j of jabR.rows) {
    const k = `${j.nama}||${j.jenis}`;
    if (!jabByKey.has(k)) jabByKey.set(k, j.id);
  }

  // simeg_map untuk OPD & unit
  const mapOpd = new Map();
  const mO = await client.query(`SELECT simeg_id, sipeka_id FROM simeg_map WHERE kind='unorinduk'`);
  for (const r of mO.rows) mapOpd.set(r.simeg_id, r.sipeka_id);
  const mapUnor = new Map();
  const mU = await client.query(`SELECT simeg_id, sipeka_id FROM simeg_map WHERE kind='unor'`);
  for (const r of mU.rows) mapUnor.set(r.simeg_id, r.sipeka_id);

  // Dedup per kunci (jab+jenis+uiid+uorid)
  const seen = new Set();
  const jobs = [];
  for (const r of rows) {
    const jenis = JENIS_MAP[String(r.jj || '').toUpperCase()] || 'Pelaksana';
    const kelas = String(inferKelas(jenis, r.es, r.jenjang, r.gol));
    const key = `${r.jab}||${jenis}||${kelas}`;
    if (seen.has(key)) continue;
    seen.add(key);
    jobs.push({
      nama: r.jab, jenis, kelas,
      uiid: r.uiid, uorid: r.uorid, uinm: r.uinm, unnm: r.unm,
    });
  }

  let jabIns = 0, unitIns = 0, jsIns = 0, jsSkip = 0, opdMiss = 0;
  const newJabCache = new Map();
  const newUnitCache = new Map();
  const newJsCache = new Map();

  for (const j of jobs) {
    // Jabatan upsert
    const jabKey = `${j.nama}||${j.jenis}`;
    let jabatanId = jabByKey.get(jabKey);
    const isDryJab = false;
    if (!jabatanId) {
      if (apply) {
        const kode = `${j.nama}_${j.kelas}`;
        const ins = await client.query(
          `INSERT INTO jabatan(kode, nama, kelas, jenis) VALUES($1,$2,$3,$4) RETURNING id`,
          [kode, j.nama, j.kelas, j.jenis]
        );
        jabatanId = ins.rows[0].id;
        jabByKey.set(jabKey, jabatanId);
        newJabCache.set(jabKey, jabatanId);
        jabIns++;
      } else {
        jabatanId = null; // dry-run: tidak bisa buat JS tanpa jabatan nyata
      }
    }
    if (!jabatanId) { jsSkip++; continue; }

    // OPD
    let opdId = null;
    if (j.uiid && mapOpd.has(j.uiid)) opdId = mapOpd.get(j.uiid);
    if (!opdId && j.uinm) {
      const normU = String(j.uinm).toUpperCase().replace(/_+\d*$/, '').replace(/[^A-Z0-9]/g, '');
      opdId = opdByName.get(normU) || null;
    }
    if (!opdId) { opdMiss++; continue; }

    // Unit
    let unitId = null;
    if (j.uorid && mapUnor.has(j.uorid)) unitId = mapUnor.get(j.uorid);
    if (!unitId && j.unnm) {
      const normU = String(j.unnm).toUpperCase().replace(/_+\d*$/, '').replace(/[^A-Z0-9]/g, '');
      const unitKey = `${opdId}||${normU}`;
      unitId = newUnitCache.get(unitKey) || unitByKey.get(unitKey) || null;
      if (!unitId && apply) {
        const ins = await client.query(
          `INSERT INTO unit(opd_id, kode, nama, level) VALUES($1,$2,$3,1) RETURNING id`,
          [opdId, j.unnm, j.unnm]
        );
        unitId = ins.rows[0].id;
        newUnitCache.set(unitKey, unitId);
        unitByKey.set(unitKey, unitId);
        unitIns++;
      }
    }
    if (!unitId) { jsSkip++; continue; }

    // jabatan_satuan
    const jsKey = `${opdId}||${unitId}||${jabatanId}`;
    if (newJsCache.has(jsKey)) continue;
    const exists = await client.query(
      `SELECT id FROM jabatan_satuan WHERE opd_id=$1 AND unit_id=$2 AND jabatan_id=$3 LIMIT 1`,
      [opdId, unitId, jabatanId]
    );
    if (exists.rows.length) { jsSkip++; continue; }
    if (apply) {
      await client.query(
        `INSERT INTO jabatan_satuan(jabatan_id, unit_id, opd_id, abk) VALUES($1,$2,$3,0)`,
        [jabatanId, unitId, opdId]
      );
      newJsCache.set(jsKey, true);
      jsIns++;
    } else {
      newJsCache.set(jsKey, true);
      jsIns++;
    }
  }

  // Seed planning_cell untuk JS baru
  let cellSeed = 0;
  if (apply && newJsCache.size > 0) {
    const pyR = await client.query(`SELECT id, tahun FROM planning_year ORDER BY tahun DESC LIMIT 1`);
    if (pyR.rows[0]) {
      const py = pyR.rows[0];
      // Ambil JS baru (last inserted)
      const newJs = await client.query(`SELECT id FROM jabatan_satuan ORDER BY created_at DESC LIMIT 2000`);
      for (const row of newJs.rows) {
        for (let g = 0; g < 5; g++) {
          await client.query(
            `INSERT INTO planning_cell(planning_year_id, jabatan_satuan_id, tahun_target,
                                       pensiun, kebutuhan, prioritas, source,
                                       pensiun_source, kebutuhan_source)
             VALUES($1,$2,$3,0,0,NULL,'sistem','sistem','sistem')
             ON CONFLICT (planning_year_id, jabatan_satuan_id, tahun_target) DO NOTHING`,
            [py.id, row.id, py.tahun + g]
          );
        }
      }
      cellSeed = newJs.rows.length;
    }
  }

  // Statistik
  const totalR = await client.query(`SELECT count(*) c, COALESCE(sum(abk),0) abk FROM jabatan_satuan`);
  const jabTotal = await client.query(`SELECT count(*) c FROM jabatan`);
  const unitTotal = await client.query(`SELECT count(*) c FROM unit`);

  console.log('================================================================');
  console.log(dryRun ? '[DRY-RUN] expand-master-simeg' : '[APPLY] expand-master-simeg');
  console.log(`  kandidat kerjaan unik : ${jobs.length}`);
  console.log(`  jabatan baru (insert)  : ${jabIns}`);
  console.log(`  unit baru (insert)     : ${unitIns}`);
  console.log(`  jabatan_satuan baru    : ${jsIns} (skip ${jsSkip})`);
  console.log(`  opd tidak ter-mapping  : ${opdMiss}`);
  console.log(`  planning_cell di-seed  : ${cellSeed} jabatan x 5 tahun`);
  console.log('--- TOTAL ---');
  console.log(`  jabatan        : ${jabTotal.rows[0].c}`);
  console.log(`  unit           : ${unitTotal.rows[0].c}`);
  console.log(`  jabatan_satuan : ${totalR.rows[0].c} (ABK total ${totalR.rows[0].abk})`);
  console.log('================================================================');

  client.release();
  await db.end();
})();
