const ROOT = process.env.PEKA_ROOT || require('path').resolve(__dirname, '../..');
/**
 * import-siasn-ref.js
 * Import referensi jabatan SIASN (fungsional & pelaksana) ke DB
 * + auto-mapping ke master jabatan DB.
 *
 * Mode:
 *   node import-siasn-ref.js --dry-run    # lapor, tanpa tulis
 *   node import-siasn-ref.js --apply      # upsert + auto-map
 *
 * Sumber:
 *   document/referensi_jabatan_fungsional_siasn.json
 *   document/referensi_jabatan_pelaksana_siasn.json
 */

const fs = require('fs');
const path = require('path');
const pg = require('pg');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const apply = !dryRun;
const refDir = args.includes('--ref-dir')
  ? path.resolve(args[args.indexOf('--ref-dir') + 1])
  : `${ROOT}/document`;

const norm = (s) => String(s || '').toUpperCase().replace(/^(JF|JP|JFU)\s+/i, '').replace(/[^A-Z0-9]/g, '');

// Alias kustom (residul yang tidak cocok otomatis)
const ALIASES = {
  'ASESSORSUMBERDAYAMANUSIAAPARATUR': 'ASESORSDMAPARATUR',
  'EPIDEMIOLOGIKESEHATAN': 'EPIDEMIOLOGKESEHATAN',
  'REFRAKSIONISOPTISIENOPTOMETRIS': 'REFRAKSIONISOPTISIEN',
  'TEKNISITRANFUSIDARAH': 'TEKNISITRANSFUSIDARAH',
  'KONSELORSUMBERDAYAMANUSIA': 'KONSELORSDM',
  'PEGOLAHDATA': 'PENGOLAHDATA',
  'PENATALAKSANA': 'PENATALAKSANA', // cek spacing
};

(async () => {
  const db = new pg.Pool({
    host: '127.0.0.1', port: 5432, user: 'postgres',
    password: 'Bismillah29', database: 'sipeka'
  });

  const funsional = JSON.parse(fs.readFileSync(path.join(refDir, 'referensi_jabatan_fungsional_siasn.json'), 'utf8'));
  const pelaksana = JSON.parse(fs.readFileSync(path.join(refDir, 'referensi_jabatan_pelaksana_siasn.json'), 'utf8'));

  const all = [
    ...funsional.results.map(r => ({ jenis: 'Fungsional', ...r })),
    ...pelaksana.results.map(r => ({ jenis: 'Pelaksana', ...r })),
  ];
  console.log(`[LOAD] ${all.length} referensi SIASN (${funsional.results.length} F, ${pelaksana.results.length} P)`);

  const stats = { upsert: 0, alias: 0, auto: 0, fuzzy: 0, unmapped: [] };

  // Load existing jabatan_siasn
  const existing = (await db.query('SELECT id, nama_norm, jenis FROM jabatan_siasn')).rows;
  const siasnByNorm = new Map(existing.map(r => [r.nama_norm, r.id]));

  // Load jabatan DB
  const jabRows = (await db.query("SELECT id, nama, kelas, jenis FROM jabatan WHERE jenis IN ('Fungsional','Pelaksana')")).rows;
  const jabByNorm = new Map();
  for (const j of jabRows) {
    const n = norm(j.nama);
    if (!jabByNorm.has(n)) jabByNorm.set(n, []);
    jabByNorm.get(n).push(j);
  }

  // Load existing mappings
  const existingMaps = (await db.query('SELECT siasn_id FROM jabatan_mapping')).rows;
  const mappedSiasn = new Set(existingMaps.map(r => r.siasn_id));

  // Walk all refs
  for (const r of all) {
    const nNorm = norm(r.nama);
    const jenis = r.jenis;
    const bupUsia = r.bupUsia ?? null;
    const jenjang = r.jenjang || r.jenis_jabatan_umum_id || null;
    const cepatKode = r.cepatKode || r.cepat_kode || null;
    const kodeMenpan = r.kode_menpan || null;
    const status = r.status || null;

    // Upsert siasn
    let siasnId = siasnByNorm.get(nNorm);
    if (!siasnId) {
      if (apply) {
        const ins = await db.query(
          `INSERT INTO jabatan_siasn(jenis, nama_asli, nama_norm, jenjang, bup_usai, cepat_kode, kode_menpan, status)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT(nama_norm) DO UPDATE SET
             jenis=EXCLUDED.jenis, nama_asli=EXCLUDED.nama_asli,
             jenjang=EXCLUDED.jenjang, bup_usai=EXCLUDED.bup_usai,
             cepat_kode=EXCLUDED.cepat_kode, kode_menpan=EXCLUDED.kode_menpan, status=EXCLUDED.status
           RETURNING id`,
          [jenis, r.nama, nNorm, String(jenjang), bupUsia, String(cepatKode), String(kodeMenpan), String(status)]
        );
        siasnId = ins.rows[0].id;
        siasnByNorm.set(nNorm, siasnId);
        stats.upsert++;
      } else {
        stats.upsert++;
        siasnId = `DRY_${nNorm}`;
      }
    } else {
      stats.upsert++;
    }

    // Map to DB jabatan
    if (!mappedSiasn.has(siasnId)) {
      // Auto: direct
      let matched = jabByNorm.get(nNorm) || [];
      let metode = 'auto';
      let confidence = 100;

      // Alias
      if (matched.length === 0) {
        const aliasKey = ALIASES[nNorm];
        if (aliasKey && jabByNorm.has(aliasKey)) {
          matched = jabByNorm.get(aliasKey);
          metode = 'alias';
          confidence = 90;
        }
      }

      // Fuzzy (Levenshtein ≤ 2 token, simple: strip jenjang suffix, re-match)
      if (matched.length === 0) {
        const base = nNorm.replace(/(TERAMPIL|MAHIR|PENYELIA|PEMULA|AHLIPERTAMA|AHLIMUDA|AHLIMADYA|AHLIUTAMA)$/, '');
        for (const [jn, arr] of jabByNorm) {
          if (jn.startsWith(base) && jn.length > base.length) {
            matched = arr;
            metode = 'fuzzy';
            confidence = 80;
            break;
          }
        }
      }

      if (matched.length > 0) {
        // Pilih yang jenis cocok
        const best = matched.find(j => j.jenis === jenis) || matched[0];
        if (apply) {
          await db.query(
            `INSERT INTO jabatan_mapping(jabatan_id, siasn_id, metode, confidence)
             VALUES($1,$2,$3,$4)
             ON CONFLICT (jabatan_id, siasn_id) DO NOTHING`,
            [best.id, siasnId, metode, confidence]
          );
        }
        if (metode === 'alias') stats.alias++;
        else if (metode === 'fuzzy') stats.fuzzy++;
        else stats.auto++;
        mappedSiasn.add(siasnId);
      } else {
        stats.unmapped.push({ norm: nNorm, jenis, nama: r.nama });
      }
    } else {
      // sudah ter-mapping
      stats.auto++;
    }
  }

  console.log('================================================================');
  console.log(apply ? '[APPLY]' : '[DRY-RUN]');
  console.log(`  upsert siasn     : ${stats.upsert}`);
  console.log(`  auto map         : ${stats.auto}`);
  console.log(`  alias map        : ${stats.alias}`);
  console.log(`  fuzzy map        : ${stats.fuzzy}`);
  console.log(`  UNMAPPED         : ${stats.unmapped.length}`);
  for (const u of stats.unmapped.slice(0, 20)) {
    console.log(`    - ${u.norm} (${u.jenis}) -> ${u.nama}`);
  }
  console.log('================================================================');

  if (apply) {
    const siasnTotal = (await db.query('SELECT count(*) c FROM jabatan_siasn')).rows[0].c;
    const mapTotal = (await db.query('SELECT count(*) c FROM jabatan_mapping')).rows[0].c;
    console.log(`  jabatan_siasn total : ${siasnTotal}`);
    console.log(`  jabatan_mapping total : ${mapTotal}`);
  }

  await db.end();
})().catch(e => {
  console.error('FATAL:', e.message, '\n', e.stack);
  process.exit(1);
});
