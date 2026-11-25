/**
 * import-tree-unor.js
 * ===================
 * Import `export_tree_unor_*.xlsx` (pohon UNOR Simegilan) ke tabel
 * `simeg_unor` + bangun `simeg_unor_parent` (jembatan parent dari NAMA induk).
 *
 * Alur:
 * 1. Baca xlsx, ambil baris 1..N (kolom: NO, UNOR ID, NAMA UNOR, NAMA UNOR INDUK,
 *    NAMA ATASAN UNOR, PEMIMPIN NAMA, PEMIMPIN NIP, PEMIMPIN JABATAN)
 * 2. Upsert ke simeg_unor (PK = unor_id)
 * 3. Untuk tiap baris yang punya nama_unor_induk != null:
 *      cari baris simeg_unor lain yang nama_unor = nama_unor_induk (normalisasi)
 *      -> simpan (unor_id, parent_unor_id, confidence) ke simeg_unor_parent
 * 4. Tandai level:
 *      - level='opd' : bila nama_unor = nama OPD Sipeka (join opd) ATAU
 *                       parent-nya = 'PEMERINTAH KABUPATEN LAMONGAN'
 *      - level='sub' : bila parent ada
 *      - level='unit': default
 */

const path = require('path');
const { Client } = require('pg');
const XLSX = require('xlsx');

const DB = {
  host: process.env.DB_HOST || '127.0.0.1',
  user: 'postgres',
  password: process.env.DB_PASSWORD || 'Bismillah29',
  database: process.env.DB_NAME || 'sipeka',
};

function norm(s) {
  return String(s || '')
    .toUpperCase()
    .replace(/_+\d*$/, '')
    .replace(/[^A-Z0-9]/g, '');
}

async function main() {
  // Cari file xlsx terbaru yang cocok
  const docDir = path.resolve(__dirname, '../../document');
  const fs = require('fs');
  const files = fs
    .readdirSync(docDir)
    .filter((f) => f.startsWith('export_tree_unor') && f.endsWith('.xlsx'))
    .sort()
    .reverse();
  if (!files.length) {
    console.error('File export_tree_unor_*.xlsx tidak ditemukan di', docDir);
    process.exit(1);
  }
  const fPath = path.join(docDir, files[0]);
  console.log('Mengimport:', fPath);

  const wb = XLSX.readFile(fPath);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const raw = XLSX.utils.sheet_to_json(ws, { defval: null });

  // Baris pertama biasanya header dengan nama kolom berantakan (merge cell).
  // Data mulai dari baris index 1. Kolom:
  //   __EMPTY          = UNOR ID
  //   __EMPTY_1        = NAMA UNOR
  //   __EMPTY_2        = NAMA UNOR INDUK
  //   __EMPTY_3        = NAMA ATASAN UNOR
  //   __EMPTY_4        = PEMIMPIN NAMA
  //   __EMPTY_5        = PEMIMPIN NIP
  //   __EMPTY_6        = PEMIMPIN JABATAN
  const rows = raw
    .slice(1)
    .map((r) => ({
      unorId: (r['__EMPTY'] || '').toString().trim(),
      namaUnor: (r['__EMPTY_1'] || '').toString().trim(),
      namaUnorInduk: (r['__EMPTY_2'] || '').toString().trim(),
      namaAtasan: (r['__EMPTY_3'] || '').toString().trim(),
      pemimpinNama: (r['__EMPTY_4'] || '').toString().trim(),
      pemimpinNip: (r['__EMPTY_5'] || '').toString().trim(),
      pemimpinJabatan: (r['__EMPTY_6'] || '').toString().trim(),
    }))
    .filter((r) => r.unorId && r.namaUnor);

  console.log('Total baris UNOR:', rows.length);

  const client = new Client(DB);
  await client.connect();

  // 1. Upsert simeg_unor per row (sederhana & aman untuk ON CONFLICT DO UPDATE)
  let insertedUnor = 0;
  for (const r of rows) {
    await client.query(
      `INSERT INTO simeg_unor(unor_id, nama_unor, nama_unor_induk, nama_atasan,
                              pemimpin_nama, pemimpin_nip, pemimpin_jabatan, level)
       VALUES($1,$2,$3,$4,$5,$6,$7, NULL)
       ON CONFLICT (unor_id) DO UPDATE SET
         nama_unor = EXCLUDED.nama_unor,
         nama_unor_induk = EXCLUDED.nama_unor_induk,
         nama_atasan = EXCLUDED.nama_atasan,
         pemimpin_nama = EXCLUDED.pemimpin_nama,
         pemimpin_nip = EXCLUDED.pemimpin_nip,
         pemimpin_jabatan = EXCLUDED.pemimpin_jabatan`,
      [
        r.unorId, r.namaUnor,
        r.namaUnorInduk || null, r.namaAtasan || null,
        r.pemimpinNama || null, r.pemimpinNip || null, r.pemimpinJabatan || null
      ]
    );
    insertedUnor++;
    if (insertedUnor % 500 === 0) process.stdout.write(`\r  progress ${insertedUnor}/${rows.length}`);
  }
  console.log(`\nUpsert simeg_unor: ${insertedUnor}`);

  // 2. Bangun simeg_unor_parent: match nama_unor_induk -> unor_id (via nama)
  //    (a) map nama normalisasi -> [unor_id]
  const nameMapR = await client.query(
    `SELECT unor_id, upper(nama_unor) AS nama_u,
            upper(nama_unor) AS nama_norm
     FROM simeg_unor`
  );
  const nameToIds = new Map();
  for (const r of nameMapR.rows) {
    const normU = norm(r.nama_u);
    if (!nameToIds.has(normU)) nameToIds.set(normU, []);
    nameToIds.get(normU).push(r.unor_id);
  }
  // (b) untuk tiap baris, cari parent dari nama induk
  const withInduk = rows.filter((r) => r.namaUnorInduk);
  const parentRows = [];
  let confExact = 0, confPartial = 0, confMiss = 0;
  for (const r of withInduk) {
    const targetNorm = norm(r.namaUnorInduk);
    let hit = nameToIds.get(targetNorm);
    let confidence = 0;
    if (hit && hit.length === 1) {
      confidence = 100;
      confExact++;
    } else if (hit && hit.length > 1) {
      // Ambigu: nama induk sama di beberapa UNOR (mis. SUB BAGIAN TATA USAHA).
      // Ambil yang parent-nya = induk nama yang sama. Skip (biarkan review manual).
      confidence = 0;
      confMiss++;
      continue;
    } else {
      // Fuzzy: cari nama_unor yang "contains" atau "contained by"
      const candidates = [];
      for (const [n, arr] of nameToIds.entries()) {
        if (n.length < 4) continue;
        if (targetNorm.includes(n) || n.includes(targetNorm)) {
          candidates.push(arr[0]);
        }
      }
      if (candidates.length === 1) {
        confidence = 70;
        confPartial++;
        hit = candidates;
      } else {
        confMiss++;
        continue;
      }
    }
    if (hit && hit[0]) {
      parentRows.push([r.unorId, hit[0], confidence]);
    }
  }

  if (parentRows.length) {
    for (const [u, p, c] of parentRows) {
      await client.query(
        `INSERT INTO simeg_unor_parent(unor_id, parent_unor_id, confidence)
         VALUES($1,$2,$3)
         ON CONFLICT (unor_id, parent_unor_id) DO UPDATE SET confidence = EXCLUDED.confidence`,
        [u, p, c]
      );
    }
  }
  console.log(
    `simeg_unor_parent: exact=${confExact}, partial=${confPartial}, miss=${confMiss}`
  );

  // 3. Tandai level:
  //    - 'opd' bila parent = PEMERINTAH KABUPATEN LAMONGAN / SEKRETARIAT DAERAH
  //            / SEKRETARIAT DEWAN / SATUAN POLISI / dst, ATAU bila nama
  //            match nama opd Sipeka
  //    - 'sub' bila ada parent
  //    - 'unit' default
  const opdNamesR = await client.query(`SELECT id, upper(nama) AS nama_u FROM opd`);
  const opdNorms = new Set(opdNamesR.rows.map((r) => norm(r.nama_u)));

  const rootInduk = norm('PEMERINTAH KABUPATEN LAMONGAN');
  // Tandai level:
  //  - 'root'   : nama = PEMERINTAH KABUPATEN LAMONGAN
  //  - 'opd'    : nama match opd Sipeka ATAU parent-nya = root
  //  - 'sub'    : punya parent (parent != root / parent bukan opd Sipeka)
  //  - 'unit'   : default
  const levelR = await client.query(
    `SELECT u.unor_id, u.nama_unor, u.nama_unor_induk, p.parent_unor_id
     FROM simeg_unor u
     LEFT JOIN simeg_unor_parent p ON p.unor_id = u.unor_id`
  );
  const levelUpdates = [];
  for (const r of levelR.rows) {
    const normU = norm(r.nama_unor);
    let level = 'unit';
    if (normU === rootInduk) {
      level = 'root';
    } else if (opdNorms.has(normU)) {
      // Nama match opd Sipeka (Kecamatan, beberapa Dinas)
      level = 'opd';
    } else if (r.nama_unor_induk && norm(r.nama_unor_induk) === rootInduk) {
      // Parent = PEMERINTAH KABUPATEN LAMONGAN → level OPD
      level = 'opd';
    } else if (r.parent_unor_id) {
      level = 'sub';
    }
    if (level !== 'unit') levelUpdates.push([level, r.unor_id]);
  }
  if (levelUpdates.length) {
    for (const [lvl, id] of levelUpdates) {
      await client.query(`UPDATE simeg_unor SET level = $1 WHERE unor_id = $2`, [lvl, id]);
    }
  }

  const summary = await client.query(
    `SELECT level, count(*) c FROM simeg_unor GROUP BY level ORDER BY level`
  );
  console.log('Summary level simeg_unor:');
  summary.rows.forEach((r) => console.log(`  ${r.level || '(null)'}: ${r.c}`));

  await client.end();
  console.log('Selesai.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
