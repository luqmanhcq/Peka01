const ROOT = process.env.PEKA_ROOT || require('path').resolve(__dirname, '../..');
const XLSX = require('xlsx');
const pg = require('pg');

(async () => {
  const db = new pg.Pool({
    host: '127.0.0.1', port: 5432, user: 'postgres',
    password: 'Bismillah29', database: 'sipeka'
  });
  const client = await db.connect();

  const xlsxPath = `${ROOT}/document/output_peta_all.xlsx`;
  const wb = XLSX.readFile(xlsxPath);

  const opdMap = new Map();
  let jsCount = 0, jabCount = 0;

  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 });

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.length < 8) continue;

      const [No, Jabatan, KelasJabatan, JenisJabatan, ABK, Keterangan, UnorInduk, Unor] = row;

      let opdName;
      if (!UnorInduk || UnorInduk === 'KABUPATEN LAMONGAN') opdName = Unor;
      else if (sheetName.toUpperCase().startsWith('BAGIAN')) opdName = 'SEKRETARIAT DAERAH';
      else opdName = UnorInduk;

      const opdCode = (opdName || 'TIDAK_TERRUNGKIN').trim().toUpperCase();

      if (!opdMap.has(opdCode)) {
        let r = await client.query(`SELECT id FROM opd WHERE kode=$1`, [opdCode]);
        if (!r.rows[0]) {
          const ins = await client.query(
            `INSERT INTO opd(kode,nama,unor_induk) VALUES($1,$2,$3) RETURNING id`,
            [opdCode, opdName, UnorInduk]
          );
          opdMap.set(opdCode, ins.rows[0].id);
        } else {
          opdMap.set(opdCode, r.rows[0].id);
        }
      }
      const opdId = opdMap.get(opdCode);

      const unitCode = Unor ? Unor.trim() : opdCode;
      let unitId;
      let ur = await client.query(`SELECT id FROM unit WHERE opd_id=$1 AND kode=$2`, [opdId, unitCode]);
      if (ur.rows[0]) unitId = ur.rows[0].id;
      else {
        ur = await client.query(`INSERT INTO unit(opd_id,kode,nama,level) VALUES($1,$2,$3,1) RETURNING id`,
          [opdId, unitCode, Unor]);
        unitId = ur.rows[0].id;
      }

      const jabCode = `${Jabatan.trim()}_${KelasJabatan}`;
      let jabatanId;
      let jr = await client.query(`SELECT id FROM jabatan WHERE kode=$1`, [jabCode]);
      if (jr.rows[0]) jabatanId = jr.rows[0].id;
      else {
        jr = await client.query(
          `INSERT INTO jabatan(kode,nama,kelas,jenis) VALUES($1,$2,$3,$4) RETURNING id`,
          [jabCode, Jabatan, KelasJabatan, JenisJabatan || null]
        );
        jabatanId = jr.rows[0].id;
        jabCount++;
      }

      const abk = parseInt(ABK) || 0;
      let js = await client.query(`SELECT id FROM jabatan_satuan WHERE jabatan_id=$1 AND unit_id=$2`,
        [jabatanId, unitId]);
      if (js.rows[0]) {
        await client.query(`UPDATE jabatan_satuan SET abk=abk+$1 WHERE id=$2`, [abk, js.rows[0].id]);
      } else {
        await client.query(`INSERT INTO jabatan_satuan(jabatan_id,unit_id,opd_id,abk) VALUES($1,$2,$3,$4)`,
          [jabatanId, unitId, opdId, abk]);
      }
      jsCount++;
    }
  }

  await client.release();
  await db.end();
  console.log(`✅ IMPORT OK: OPD=${opdMap.size}, JabatanMaster=${jabCount}, JS=${jsCount}`);
})().catch(e => { console.error(e.message); process.exit(1); });
