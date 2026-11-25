#!/usr/bin/env node
const ROOT = process.env.PEKA_ROOT || require('path').resolve(__dirname, '../..');
/**
 * import-nip-november.js (v2.5 §19)
 * Import Excel NIP (document/november-2026.xlsx) → tabel `asn`,
 * resolve UNIT-AWARE: bezetting wajib menempel unit/UNOR yang benar.
 *
 * Keputusan v2.5:
 *   D1: tolak fallback global — unit tak ketemu → jabatan_satuan_id=NULL + match_note='unit-unresolved'
 *   D2: unit resolve 2-lapis: SATKER_INDUK_NAMA exact → SATKER substring → satker-unit-map.json
 *   D3: jabatan_satuan WHERE (unit_id, jabatan_id) presisi; tak ketemu → 'jab-unit-missing'
 *
 * Usage:
 *   node apps/db/import-nip-november.js --dry-run
 *   node apps/db/import-nip-november.js --apply
 */
const path = require('path');
const fs = require('fs');
const XLSX = require('xlsx');
const { Pool } = require('pg');

const APPLY = process.argv.includes('--apply');
const FILE = `${ROOT}/document/november-2026.xlsx`;
const MAP_FILE = path.join(__dirname, 'satker-unit-map.json');
const satkerMap = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8'));

const db = new Pool({
  host: '127.0.0.1', port: 5432, user: 'postgres', password: 'Bismillah29', database: 'sipeka'
});

// ---------------------------------------------------------------- helpers
const norm = s => String(s || '')
  .toUpperCase().replace(/^(JF|JP|JFU)\s+/, '').replace(/[^A-Z0-9]/g, '');
const clean = s => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();

function parseTglLahir(v) {
  if (!v) return null;
  const s = String(v).trim();
  const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
  const d = new Date(s);
  return isNaN(d) ? null : d;
}
function addYears(d, years) {
  if (!d || !years) return null;
  const r = new Date(d);
  r.setUTCFullYear(r.getUTCFullYear() + years);
  return r;
}

// ---------------------------------------------------------------- lookups
async function loadLookups() {
  // OPD name -> id
  const opdRows = await db.query('SELECT id, nama FROM opd');
  const opdByName = new Map();
  for (const r of opdRows.rows) opdByName.set(clean(r.nama), r.id);

  // unit: keyed per opd
  const unitRows = await db.query('SELECT u.id, u.nama, u.kode, o.id AS oid FROM unit u JOIN opd o ON o.id=u.opd_id');
  const unitsByOpd = new Map(); // opdId -> [ {id, nama, kode, oname} ]
  const unitByName = new Map(); // UPPER(unit name) -> {opdId, unitId}
  const unitByKode = new Map();
  for (const u of unitRows.rows) {
    const oname = clean((await db.query('SELECT nama FROM opd WHERE id=$1', [u.oid])).rows[0]?.nama || '');
    if (!unitsByOpd.has(u.oid)) unitsByOpd.set(u.oid, []);
    unitsByOpd.get(u.oid).push({ id: u.id, nama: clean(u.nama), kode: clean(u.kode || ''), oname });
    unitByName.set(clean(u.nama), { opdId: u.oid, unitId: u.id, unitNama: clean(u.nama), oname });
    if (u.kode) unitByKode.set(clean(u.kode), { opdId: u.oid, unitId: u.id, unitNama: clean(u.nama), oname });
  }

  // Pre-build: SATKER -> resolved unit via exact map
  // (we'll use satkerMap for hard-coded, and unitByName for DB-exact)

  // jabatan
  const jabRows = await db.query('SELECT id, nama, jenis FROM jabatan');
  const jabByNormType = new Map();
  for (const j of jabRows.rows) {
    const t = String(j.jenis || '').toUpperCase();
    const T = t.startsWith('F') ? 'F' : t.startsWith('P') ? 'P' : 'S';
    const key = norm(j.nama) + '|' + T;
    if (!jabByNormType.has(key)) jabByNormType.set(key, j.id);
    if (!jabByNormType.has(norm(j.nama) + '|*')) jabByNormType.set(norm(j.nama) + '|*', j.id);
  }

  // SIASN mapping
  const siasnRows = await db.query('SELECT id, nama_norm FROM jabatan_siasn');
  const siasnByNorm = new Map();
  for (const s of siasnRows.rows) siasnByNorm.set(norm(s.nama_norm), s.id);
  const mapRows = await db.query('SELECT siasn_id, jabatan_id, metode FROM jabatan_mapping');
  const siasnToJab = new Map();
  for (const m of mapRows.rows) {
    const prio = { auto: 0, fuzzy: 1, alias: 2, manual: -1 }[m.metode] ?? 3;
    const cur = siasnToJab.get(m.siasn_id);
    if (!cur || prio < cur.prio) siasnToJab.set(m.siasn_id, { jabId: m.jabatan_id, prio });
  }

  // jabatan_satuan per (unit_id, jabatan_id)
  const jsRows = await db.query(
    `SELECT id, opd_id, unit_id, jabatan_id FROM jabatan_satuan`
  );
  const jsByUnitJab = new Map(); // unitId|jabId -> js.id
  for (const r of jsRows.rows) {
    jsByUnitJab.set(r.unit_id + '|' + r.jabatan_id, r.id);
  }

  // unit list per OPD (for substring fallback)
  return { opdByName, unitByName, unitByKode, unitsByOpd, jabByNormType, siasnByNorm, siasnToJab, jsByUnitJab };
}

// ---------------------------------------------------------------- resolve
function jenisDariStatus(status) {
  const s = clean(status);
  if (s.includes('PARUH')) return { jenis: 'PPPK', keterangan: 'PARUH WAKTU' };
  if (s.includes('PPPK')) return { jenis: 'PPPK', keterangan: null };
  if (s.includes('CPNS')) return { jenis: 'CPNS', keterangan: null };
  return { jenis: 'PNS', keterangan: null };
}

function jenisJabatanTipe(row) {
  const klas = clean(row.klas);
  const jenisJab = clean(row.jenisJab);
  const eselon = clean(row.eselon);
  if (eselon || klas === 'STROKTURAL' || klas === 'STRUKTURAL' || jenisJab.includes('STRUKT')) return 'S';
  if (klas.startsWith('JF') || jenisJab.includes('FUNGSI')) return 'F';
  if (klas.startsWith('JP') || klas.startsWith('JFU') || jenisJab.includes('PELAKS')) return 'P';
  return null;
}

/**
 * D2: resolve unit presisi 2-lapis + satker-map.
 * Return { opdId, unitId, unitNama, matchUnit: 'exact'|'fuzzy'|'map' } | null
 */
function resolveUnit(row, L) {
  const induk = clean(row.induk);
  const satker = clean(row.satker);
  const candidates = [induk, satker].filter(Boolean);

  // Lapis 1: exact — SATKER_INDUK_NAMA / SATKER cocok unit DB
  for (const c of candidates) {
    const hit = L.unitByName.get(c) || L.unitByKode.get(c);
    if (hit) return { ...hit, matchUnit: 'exact' };
  }

  // Lapis 2: satker-unit-map.json (hardcoded, SATKER → OPD name)
  for (const c of candidates) {
    const mapOpd = satkerMap[c];
    if (mapOpd) {
      const unit = L.unitByName.get(mapOpd);
      if (unit) return { ...unit, matchUnit: 'map' };
    }
  }

  // Lapis 3: substring — cari unit yang namanya termuat di SATKER/INDUK
  for (const c of candidates) {
    for (const [name, hit] of L.unitByName) {
      if (name.length >= 4 && (c.includes(name) || name.includes(c))) {
        return { ...hit, matchUnit: 'fuzzy' };
      }
    }
  }
  return null;
}

/**
 * D3: resolve jabatan per unit (tolak global).
 * Return { jabId, jsId, matchUnitNote }
 */
function resolveJabatan(row, L, unitId) {
  const n = norm(row.jab);
  if (!n) return null;
  let tipe = jenisJabatanTipe(row);
  const order = [];
  if (tipe) order.push(tipe);
  order.push('S', 'F', 'P');
  for (const t of order) {
    const hit = L.jabByNormType.get(n + '|' + t);
    if (hit) return hit;
  }
  const any = L.jabByNormType.get(n + '|*');
  if (any) return any;
  const siasnId = L.siasnByNorm.get(n);
  if (siasnId) {
    const m = L.siasnToJab.get(siasnId);
    if (m) return m.jabId;
  }
  // fuzzy jabatan
  for (const [key, id] of L.jabByNormType) {
    const kn = key.split('|')[0];
    if (kn.length >= 5 && (n.startsWith(kn) || kn.startsWith(n))) return id;
  }
  return null;
}

// ---------------------------------------------------------------- main
(async () => {
  console.log('== import-nip-november (v2.5 unit-aware) ==' + (APPLY ? ' [APPLY]' : ' [DRY-RUN]'));
  const L = await loadLookups();
  console.log(`Lookup: opd=${L.opdByName.size} unit=${L.unitByName.size} jab=${L.jabByNormType.size} siasn=${L.siasnByNorm.size} map=${L.siasnToJab.size} js=${L.jsByUnitJab.size}`);

  const wb = XLSX.readFile(FILE);
  const sheet = wb.SheetNames.find(s => s.toLowerCase() === 'data') || wb.SheetNames[0];
  const data = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1 });
  const hdr = data[0].map(h => clean(h));
  const col = name => hdr.findIndex(h => h === clean(name));

  const C = {
    nip: col('NIP_BARU'), nama: col('NAMA'), status: col('STATUS_PEGAWAI_NAMA'),
    induk: col('SATKER_INDUK_NAMA'), satker: col('SATKER'),
    jab: col('JABATAN'), jenisJab: col('JENIS_JABATAN_NAMA'), klas: col('KLASIFIKASI_JABATAN'),
    eselon: col('ESELON'), kelas: col('KELAS_JABATAN'),
    tglLahir: col('TANGGAL_LAHIR'), thPens: col('Th Pensiun'), bup: col('BUP'),
  };

  let total = 0;
  const dist = { unitExact: 0, unitMap: 0, unitFuzzy: 0, unitUnresolved: 0,
                  jabUnitMissing: 0, ok: 0 };
  const byJenis = {}, examples = [];
  const rowsToWrite = [];

  for (let i = 1; i < data.length; i++) {
    const r = data[i];
    if (!r || !r[C.nip]) continue;
    total++;
    const nip = String(r[C.nip]).trim();
    const row = {
      nip, nama: String(r[C.nama] || '').trim(), status: r[C.status],
      induk: r[C.induk], satker: r[C.satker], jab: r[C.jab],
      jenisJab: r[C.jenisJab], klas: r[C.klas], eselon: r[C.eselon],
      kelas: r[C.kelas], tglLahir: r[C.tglLahir], thPens: r[C.thPens], bup: r[C.bup],
    };
    const { jenis, keterangan } = jenisDariStatus(row.status);
    byJenis[jenis] = (byJenis[jenis] || 0) + 1;

    // D2: resolve unit
    const unit = resolveUnit(row, L);
    let jsId = null, matchUnit = 'null', matchNote = null;
    let syncStatus;
    if (!unit) {
      dist.unitUnresolved++;
      matchNote = 'unit-unresolved';
      syncStatus = 'enrich-needed';
      if (examples.length < 20) examples.push(`UNIT: ${nip} satker=${row.satker} induk=${row.induk}`);
    } else {
      dist[unit.matchUnit === 'exact' ? 'unitExact' : unit.matchUnit === 'map' ? 'unitMap' : 'unitFuzzy']++;
      // D3: resolve jabatan per unit
      const jabId = resolveJabatan(row, L, unit.unitId);
      if (!jabId) {
        matchNote = 'jab-missing (jabatan Excel belum di master)';
        dist.jabUnitMissing++;
        syncStatus = 'jab-missing';
        if (examples.length < 20) examples.push(`JAB: ${nip} ${unit.oname}/${unit.unitNama} jab=${row.jab}`);
      } else {
        jsId = L.jsByUnitJab.get(unit.unitId + '|' + jabId);
        if (!jsId) {
          // jabatan ada di master tapi belum di-`jabatan_satuan` untuk unit ini
          matchNote = 'jab-unit-missing';
          dist.jabUnitMissing++;
          syncStatus = 'enrich-needed';
          if (examples.length < 20) examples.push(`JS: ${nip} ${unit.oname}/${unit.unitNama} jab=${row.jab} (js belum ada)`);
        } else {
          matchNote = null;
          dist.ok++;
          syncStatus = 'ok';
        }
      }
    }

    const tglL = parseTglLahir(row.tglLahir);
    const bup = parseInt(row.bup, 10) || null;
    const tmtPensiun = addYears(tglL, bup);
    const thPens = parseInt(row.thPens, 10) || null;

    rowsToWrite.push({
      nip, nama: row.nama || null, jenis,
      jenis_jabatan: row.jenisJab || row.klas || null,
      unor_induk_nama: unit ? unit.oname : null,
      unor_nama: unit ? unit.unitNama : null,
      jabatan_nama: row.jab || null,
      tgl_lahir: tglL ? tglL.toISOString().slice(0, 10) : null,
      tmt_pensiun: tmtPensiun ? tmtPensiun.toISOString().slice(0, 10) : (thPens ? `${thPens}-01-01` : null),
      jabatan_satuan_id: jsId,
      unit_id: unit ? unit.unitId : null,
      kelas_jabatan: row.kelas || null,
      bup_umur: bup,
      sumber: 'excel',
      keterangan: keterangan,
      thn_pensiun_excel: thPens,
      bup_excel: bup,
      match_note: matchNote,
      match_unit: matchUnit,
      sync_status: syncStatus,
    });
  }

  console.log(`\nTotal: ${total}`);
  console.log('Unit exact:', dist.unitExact, '| map:', dist.unitMap, '| fuzzy:', dist.unitFuzzy,
              '| UNRESOLVED:', dist.unitUnresolved,
              `(${Math.round(dist.unitUnresolved / total * 100)}%)`);
  console.log('Jabatan OK:', dist.ok, '| jab-unit-missing:', dist.jabUnitMissing,
              `(${Math.round(dist.jabUnitMissing / total * 100)}%)`);
  console.log('Per jenis:', JSON.stringify(byJenis));
  console.log('\nContoh masalah (max 20):');
  examples.forEach(e => console.log('  ' + e));

  if (!APPLY) {
    console.log('\n[DRY-RUN] Tidak ada tulis.');
    await db.end();
    return;
  }

  // ---------------- apply
  const sql = `
    INSERT INTO asn (
      nip, nama, jenis, jenis_jabatan, unor_induk_nama, unor_nama, jabatan_nama,
      tgl_lahir, tmt_pensiun, jabatan_satuan_id, unit_id, kelas_jabatan, bup_umur,
      sumber, keterangan, thn_pensiun_excel, bup_excel, match_note, match_unit, sync_status, updated_at
    )
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20, now())
    ON CONFLICT (nip) DO UPDATE SET
      nama = EXCLUDED.nama, jenis = EXCLUDED.jenis,
      jenis_jabatan = EXCLUDED.jenis_jabatan,
      unor_induk_nama = EXCLUDED.unor_induk_nama,
      unor_nama = EXCLUDED.unor_nama,
      jabatan_nama = EXCLUDED.jabatan_nama,
      tgl_lahir = EXCLUDED.tgl_lahir,
      tmt_pensiun = EXCLUDED.tmt_pensiun,
      jabatan_satuan_id = EXCLUDED.jabatan_satuan_id,
      unit_id = EXCLUDED.unit_id,
      kelas_jabatan = EXCLUDED.kelas_jabatan,
      bup_umur = EXCLUDED.bup_umur,
      sumber = EXCLUDED.sumber,
      keterangan = EXCLUDED.keterangan,
      thn_pensiun_excel = EXCLUDED.thn_pensiun_excel,
      bup_excel = EXCLUDED.bup_excel,
      match_note = EXCLUDED.match_note,
      match_unit = EXCLUDED.match_unit,
      sync_status = EXCLUDED.sync_status,
      updated_at = now()`;

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    for (const r of rowsToWrite) {
      await client.query(sql, [
        r.nip, r.nama, r.jenis, r.jenis_jabatan, r.unor_induk_nama, r.unor_nama, r.jabatan_nama,
        r.tgl_lahir, r.tmt_pensiun, r.jabatan_satuan_id, r.unit_id, r.kelas_jabatan, r.bup_umur,
        r.sumber, r.keterangan, r.thn_pensiun_excel, r.bup_excel, r.match_note, r.match_unit, r.sync_status,
      ]);
    }
    await client.query(
      `INSERT INTO nip_import_log (file_name, total_rows, matched, unresolved)
       VALUES ($1, $2, $3, $4)`,
      [path.basename(FILE), total, dist.ok, dist.unitUnresolved + dist.jabUnitMissing]
    );
    await client.query('COMMIT');
    const cnt = await client.query(`SELECT
      count(*) total,
      count(*) FILTER (WHERE jabatan_satuan_id IS NOT NULL) ok,
      count(*) FILTER (WHERE match_note LIKE 'unit-unresolved%') unit_unres,
      count(*) FILTER (WHERE match_note LIKE 'jab-unit-missing%') jab_missing,
      count(*) FILTER (WHERE jenis='CPNS') c,
      count(*) FILTER (WHERE jenis='PNS') p,
      count(*) FILTER (WHERE jenis='PPPK') k
      FROM asn`);
    const r0 = cnt.rows[0];
    console.log(`\n[APPLY] Selesai.`);
    console.log(`asn.total=${r0.total} | ok(resolved)=${r0.ok} | unit-unresolved=${r0.unit_unres} | jab-unit-missing=${r0.jab_missing}`);
    console.log(`Bezetting: CPNS=${r0.c} PNS=${r0.p} PPPK=${r0.k} (termasuk paruh waktu)`);
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('[ERROR] Rolled back:', e.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await db.end();
  }
})().catch(e => { console.error(e); process.exit(1); });
