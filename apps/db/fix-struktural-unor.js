/**
 * fix-struktural-unor.js
 * ============================================================================
 * Menempatkan jabatan STRUKTURAL "pemimpin UNOR" ke UNIT (UNOR) yang dipimpin,
 * bukan ke unit induk / unorid dari Excel.
 *
 *   KEPALA BIDANG X        -> unit BIDANG X
 *   KEPALA SUB BIDANG X    -> unit SUB BIDANG X
 *   KEPALA SUB BAGIAN X    -> unit SUB BAGIAN X
 *   KEPALA SEKSI X         -> unit SEKSI X
 *   KEPALA BAGIAN X        -> unit BAGIAN X
 *   KEPALA UPTD X          -> unit UPTD X   (dst: PUSKESMAS/SD/SMP/SMA/KANTOR/SATUAN...)
 *   SEKRETARIS / SEKRETARIS <opd> -> unit SEKRETARIS <opd>
 *   CAMAT X                -> unit KECAMATAN X
 *   LURAH X                -> unit KELURAHAN X
 *
 * Yang diubah:
 *   unit_id        = target unit (agar resolve ASN exact opd+unit+jabatan benar)
 *   grup_unit_id   = target unit
 *   grup_unor_nama = nama target unit
 *
 * TIDAK mengubah: jabatan_id, opd_id, abk, simeg_*, no, bezetting_*.
 * Idempotent: dijalankan berulang hasilnya sama.
 *
 * Pemakaian:
 *   node fix-struktural-unor.js --dry-run
 *   node fix-struktural-unor.js --apply
 *   node fix-struktural-unor.js --apply --limit 50
 */
const pg = require('pg');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const DRY = args.includes('--dry-run') || !args.includes('--apply');
const LIMIT = (() => { const i = args.indexOf('--limit'); return i >= 0 ? parseInt(args[i + 1]) : 0; })();

const db = new pg.Pool({
  host: process.env.DB_HOST || '127.0.0.1', port: 5432,
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'Bismillah29',
  database: process.env.DB_NAME || 'sipeka',
});

const norm = (s) => String(s || '')
  .toUpperCase()
  .replace(/[_,.;:]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

/** Kata kunci jabatan struktural -> prefiks UNOR yang dipimpin. */
const RULES = [
  // prefix jabatan (setelah 'KEPALA ') sudah otomatis: KEPALA <X> -> unit <X>
  { re: /^SEKRETARIS\b/, kind: 'unit_sekretaris' },
  { re: /^CAMAT\b/, kind: 'kecamatan' },
  { re: /^LURAH\b/, kind: 'kelurahan' },
];

/**
 * Peta nama unit/OPD yang salah ketik / singkatan di master -> bentuk standar.
 * Dipakai bila kandidat unit tidak ditemukan persis (fallback alias).
 */
const ALIAS = {
  'BADAN PENDATAPAN DAERAH': 'BADAN PENDAPATAN DAERAH',
  'DINAS KEPENDUDUKAN DAN PENCATATAN SIPIL': 'DINAS KEPENDUDUKAN DAN CATATAN SIPIL',
  'DINAS LINGKUGAN HIDUP': 'DINAS LINGKUNGAN HIDUP',
  'DPMPTSP': 'DINAS PENANAMAN MODAL DAN PELAYANAN TERPADU SATU PINTU',
};

function candidateNames(nama) {
  const n = norm(nama);
  // KEPALA <X> -> <X>
  if (n.startsWith('KEPALA ')) {
    const rest = n.slice('KEPALA '.length).trim();
    // KEPALA KANTOR / KEPALA SATUAN / KEPALA UPTD / KEPALA PUSKESMAS / KEPALA SD ... -> langsung
    return [rest];
  }
  for (const r of RULES) {
    if (r.re.test(n)) {
      if (r.kind === 'kecamatan') {
        const rest = n.replace(/^CAMAT\b/, '').trim();
        return [`KECAMATAN ${rest}`.trim()];
      }
      if (r.kind === 'kelurahan') {
        const rest = n.replace(/^LURAH\b/, '').trim();
        return [`KELURAHAN ${rest}`.trim()];
      }
      if (r.kind === 'unit_sekretaris') {
        // SEKRETARIS <OPD> -> cari unit berawalan SEKRETARIS di OPD yang sama
        return ['SEKRETARIS'];
      }
    }
  }
  return [];
}

/**
 * Kandidat nama unit untuk jabatan "pemimpin" yang tidak diawali 'KEPALA'
 * (INSPEKTUR, DIREKTUR, WAKIL DIREKTUR, WAKIL, dsb). Pemimpin tetap di
 * unit induk OPD-nya sendiri -> jangan dipindah.
 */

function score(unit, cand, staffCount) {
  const un = norm(unit.nama);
  const uk = norm(unit.kode);
  if (un === cand || uk === cand) return 1000 + staffCount;
  if (un.startsWith(cand + ' ') || un.startsWith(cand)) return 600 + staffCount;
  if (un.includes(cand)) return 300 + staffCount;
  if (cand.includes(un) && un.length > 3) return 200 + staffCount;
  return -1;
}

(async () => {
  const client = await db.connect();
  const ts = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);

  const opds = (await client.query(`SELECT id, nama FROM opd`)).rows;
  const units = (await client.query(`SELECT id, opd_id, nama, kode FROM unit`)).rows;
  const rows = (await client.query(`
    SELECT js.id AS jsid, js.opd_id, js.unit_id, js.grup_unit_id, js.grup_unor_nama,
           js.abk, j.nama AS jabatan, j.jenis, u.nama AS unit_nama
      FROM jabatan_satuan js
      JOIN jabatan j ON j.id = js.jabatan_id
      JOIN unit u ON u.id = js.unit_id
     WHERE j.jenis = 'Struktural'
  `)).rows;

  // staff count per unit (baris non-struktural) -> pilih unit "nyata" bila ada duplikat nama
  const staffRows = (await client.query(`
    SELECT js.unit_id AS uid, count(*) n
      FROM jabatan_satuan js JOIN jabatan j ON j.id=js.jabatan_id
     WHERE j.jenis <> 'Struktural'
     GROUP BY 1
  `)).rows;
  const staffCount = new Map(staffRows.map(r => [r.uid, parseInt(r.n)]));

  const unitsByOpd = new Map();
  for (const u of units) {
    if (!unitsByOpd.has(u.opd_id)) unitsByOpd.set(u.opd_id, []);
    unitsByOpd.get(u.opd_id).push(u);
  }

  const plan = [];
  const unmatched = [];
  const stats = { total: rows.length, move: 0, same: 0, noTarget: 0, noCandidate: 0 };

  for (const r of rows) {
    const cands0 = candidateNames(r.jabatan);
    const cands = cands0.length ? cands0 : [ALIAS[norm(r.jabatan)], cands0];
    const list = cands.filter(Boolean);
    if (!list.length) { stats.noCandidate++; unmatched.push({ ...r, reason: 'no-candidate' }); continue; }
    const pool = unitsByOpd.get(r.opd_id) || [];
    let best = null;
    for (const cand of list) {
      for (const u of pool) {
        const sc = score(u, cand, staffCount.get(u.id) || 0);
        if (sc > 0 && (!best || sc > best.sc)) best = { u, sc };
      }
    }
    if (!best) { stats.noTarget++; unmatched.push({ ...r, reason: 'no-target', cand: list[0] }); continue; }
    if (best.u.id === r.unit_id) { stats.same++; continue; }
    stats.move++;
    plan.push({
      jsid: r.jsid, jabatan: r.jabatan, opd_id: r.opd_id,
      from_unit: r.unit_id, from_nama: r.unit_nama,
      to_unit: best.u.id, to_nama: best.u.nama, score: best.sc,
    });
  }

  console.log('='.repeat(90));
  console.log(`[STRUKTURAL-UNOR] struktural rows=${stats.total}  move=${stats.move}  already-ok=${stats.same}  no-target=${stats.noTarget}  no-candidate=${stats.noCandidate}`);
  console.log('='.repeat(90));

  // Deteksi duplikat setelah pindah: (opd, unit_tujuan, jabatan_id) sama
  const dupCheck = new Map();
  // existing all rows
  const allRows = (await client.query(`SELECT opd_id, unit_id, jabatan_id FROM jabatan_satuan`)).rows;
  for (const a of allRows) dupCheck.set(`${a.opd_id}||${a.unit_id}||${a.jabatan_id}`, (dupCheck.get(`${a.opd_id}||${a.unit_id}||${a.jabatan_id}`) || 0) + 1);

  // simulate moves
  const movedFrom = new Map();
  for (const p of plan) movedFrom.set(p.jsid, p.to_unit);
  // compute collisions from plan
  const jsJab = (await client.query(`SELECT id, jabatan_id FROM jabatan_satuan`)).rows;
  const jabByJs = new Map(jsJab.map(r => [r.id, r.jabatan_id]));
  const collision = new Map();
  for (const p of plan) {
    const key = `${p.opd_id}||${p.to_unit}||${jabByJs.get(p.jsid)}`;
    if (!collision.has(key)) collision.set(key, []);
    collision.get(key).push(p.jsid);
  }
  const collisions = [...collision.entries()].filter(([, ids]) => ids.length > 1);
  console.log(`[DUPLIKAT] percobaan tabrakan (opd+unit+jabatan) = ${collisions.length}`);
  for (const [k, ids] of collisions.slice(0, 20)) console.log('   !', k, '->', ids.length, 'rows');

  // ringkasan per OPD
  const byOpd = new Map();
  for (const p of plan) byOpd.set(p.opd_id, (byOpd.get(p.opd_id) || 0) + 1);
  const opdName = new Map(opds.map(o => [o.id, o.nama]));
  console.log('\n[PER OPD] jumlah baris yang dipindah:');
  for (const [opdId, n] of [...byOpd.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`   ${String(n).padStart(3)}  ${opdName.get(opdId)}`);
  }

  if (unmatched.length) {
    console.log(`\n[UNMATCHED] ${unmatched.length} baris (tetap di unit asal):`);
    for (const u of unmatched.slice(0, 40)) {
      console.log(`   - ${u.jabatan}  [${u.unit_nama}] opd=${opdName.get(u.opd_id)} reason=${u.reason}${u.cand ? ' cand=' + u.cand : ''}`);
    }
    if (unmatched.length > 40) console.log(`   ... dan ${unmatched.length - 40} lainnya`);
    const reportPath = path.resolve(__dirname, `../../logs/struktural-unmatched-${ts}.json`);
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(unmatched, null, 2));
    console.log(`   detail: ${reportPath}`);
  }

  if (DRY) {
    const planPath = path.resolve(__dirname, `../../logs/struktural-plan-${ts}.json`);
    fs.mkdirSync(path.dirname(planPath), { recursive: true });
    fs.writeFileSync(planPath, JSON.stringify(plan, null, 2));
    console.log(`\n[DRY-RUN] tidak ada perubahan. Rencana lengkap: ${planPath}`);
    client.release(); await db.end(); return;
  }

  // -------------------- APPLY --------------------
  if (!plan.length) { console.log('\n[APPLY] tidak ada yang perlu dipindah.'); client.release(); await db.end(); return; }

  await client.query('BEGIN');
  // 1. Backup
  const bakTable = `js_struktural_bak_${ts}`;
  await client.query(`CREATE TABLE ${bakTable} AS
     SELECT js.id AS jsid, js.unit_id, js.grup_unit_id, js.grup_unor_nama, js.opd_id, js.jabatan_id
       FROM jabatan_satuan js
       JOIN jabatan j ON j.id=js.jabatan_id
      WHERE j.jenis='Struktural'`);
  console.log(`\n[BACKUP] ${bakTable} (${rows.length} baris struktural)`);

  // 2. Update in chunks
  let done = 0;
  const items = LIMIT > 0 ? plan.slice(0, LIMIT) : plan;
  for (const p of items) {
    await client.query(
      `UPDATE jabatan_satuan SET unit_id=$1, grup_unit_id=$1, grup_unor_nama=$2 WHERE id=$3`,
      [p.to_unit, p.to_nama, p.jsid]
    );
    done++;
  }
  await client.query('COMMIT');
  console.log(`[APPLY] selesai: ${done} baris dipindah ke UNOR yang dipimpin.`);
  console.log(`[ROLLBACK] CREATE TABLE ${bakTable} tersedia; restore via SQL bila perlu.`);

  client.release(); await db.end();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
