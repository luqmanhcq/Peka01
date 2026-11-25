#!/usr/bin/env node
const ROOT = process.env.PEKA_ROOT || require('path').resolve(__dirname, '../..');
/**
 * Isi asn.nama_lengkap dari snapshot Simegilan (document/november-2026.xlsx).
 * File Excel memuat gelar pada kolom NAMA, mis.
 *   "FARAH DAMAYANTI ZUBAIDAH, S.Sos., M.Si."
 * sedangkan asn.nama hasil sinkronisasi API hanya "FARAH DAMAYANTI ZUBAIDAH".
 *
 * Usage:
 *   node apps/db/import-gelar-nama-lengkap.js --dry-run
 *   node apps/db/import-gelar-nama-lengkap.js --apply
 */
const XLSX = require('xlsx');
const { Pool } = require('pg');

const APPLY = process.argv.includes('--apply');
const FILE = `${ROOT}/document/november-2026.xlsx`;
const db = new Pool({
  host: '127.0.0.1', port: 5432, user: 'postgres',
  password: 'Bismillah29', database: 'sipeka',
});

const wb = XLSX.readFile(FILE, { cellDates: true });
const ws = wb.Sheets[wb.SheetNames[0]];
const grid = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
const header = (grid[0] || []).map((h) => String(h).trim().toUpperCase());
const iNip = header.indexOf('NIP_BARU');
const iNama = header.indexOf('NAMA');
if (iNip < 0 || iNama < 0) {
  console.error('Kolom NIP_BARU / NAMA tidak ditemukan');
  process.exit(1);
}

const rows = [];
for (const r of grid.slice(1)) {
  const nip = String(r[iNip] || '').trim();
  const namaLengkap = String(r[iNama] || '').trim();
  if (/^\d{15,18}$/.test(nip) && namaLengkap) rows.push({ nip, namaLengkap });
}

(async () => {
  console.log(`Baris snapshot dengan NIP + nama: ${rows.length}`);
  let updated = 0;
  for (const row of rows) {
    if (!APPLY) continue;
    const res = await db.query(
      'UPDATE asn SET nama_lengkap=$1 WHERE nip=$2 AND (nama_lengkap IS DISTINCT FROM $1)',
      [row.namaLengkap, row.nip]
    );
    updated += res.rowCount || 0;
  }
  console.log(APPLY ? `Tersimpan: ${updated} ASN` : 'DRY RUN — tidak ada perubahan database');
  if (APPLY) {
    const r = await db.query(
      "select count(*)::int as total, count(nama_lengkap)::int as terisi from asn"
    );
    console.log('Total ASN:', r.rows[0].total, '| nama_lengkap terisi:', r.rows[0].terisi);
  }
  await db.end();
})().catch(async (e) => {
  console.error(e.message);
  await db.end();
  process.exit(1);
});
