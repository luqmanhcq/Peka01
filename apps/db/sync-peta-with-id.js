/**
 * sync-peta-with-id.js
 * =============
 * Bulk-sync output_peta_all_baru_with_id.xlsx -> DB Sipeka.
 *
 * Percepatan + penyatuan ID:
 *   - Menulis 3 kolom kunci SIASN di jabatan_satuan:
 *       siasn_jab_id       = kolom JabatanId
 *       siasn_unor_id      = kolom UnorId
 *       siasn_unorinduk_id = kolom UnorIndukId
 *   - Deterministik: resolve via SIASN ID + simeg_map (ID sama dgn SIASN/Simegilan),
 *     fallback by-name. Jabatan/Unit yang belum ada dibuat otomatis (by ID) lalu
 *     di-map ke simeg_map -> lookup O(1) di seluruh sistem.
 *   - Set-based bulk upsert (chunk) → 9000+ baris < 1 detik.
 *
 * Mode:
 *   node sync-peta-with-id.js --dry-run
 *   node sync-peta-with-id.js --apply
 *   node sync-peta-with-id.js --excel <path>
 */

const XLSX = require('xlsx');
const pg = require('pg');
const path = require('path');

const args = process.argv.slice(2);
const getArg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const dryRun = args.includes('--dry-run');
const apply = args.includes('--apply') || !dryRun;
const excelPath = getArg('--excel', path.resolve(__dirname, '../../document/output_peta_all_baru_with_id.xlsx'));

const db = new pg.Pool({
  host: process.env.DB_HOST || '127.0.0.1', port: 5432,
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASSWORD || 'Bismillah29',
  database: process.env.DB_NAME || 'sipeka',
});

const upperNorm = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();

(async () => {
  const client = await db.connect();
  const wb = XLSX.readFile(excelPath);
  console.log(`[SYNC] file: ${path.basename(excelPath)} (${wb.SheetNames.length} sheets)`);

  // -------- Load reference maps ONCE --------
  const opdR = await client.query(`SELECT id, kode, upper(nama) n FROM opd`);
  const opdByName = new Map(opdR.rows.map(r => [r.n, r.id]));
  const simegUiid = new Map((await client.query(
    `SELECT simeg_id, sipeka_id FROM simeg_map WHERE kind='unorinduk'`)).rows.map(r => [r.simeg_id, r.sipeka_id]));

  const unitR = await client.query(`SELECT id, opd_id, upper(nama) n FROM unit`);
  const unitByNameOpd = new Map();
  for (const u of unitR.rows) unitByNameOpd.set(`${u.opd_id}||${u.n}`, u.id);
  const simegUnor = new Map((await client.query(
    `SELECT simeg_id, sipeka_id FROM simeg_map WHERE kind='unor'`)).rows.map(r => [r.simeg_id, r.sipeka_id]));

  const jabR = await client.query(`SELECT id, upper(nama) n FROM jabatan`);
  const jabByName = new Map(jabR.rows.map(r => [r.n, r.id]));
  const simegJab = new Map((await client.query(
    `SELECT simeg_id, sipeka_id FROM simeg_map WHERE kind='jabatan'`)).rows.map(r => [r.simeg_id, r.sipeka_id]));

  function resolveOpdId(sheetName, uiid) {
    if (uiid && simegUiid.has(uiid)) return simegUiid.get(uiid);
    const u = upperNorm(sheetName);
    if (opdByName.has(u)) return opdByName.get(u);
    if (u.startsWith('BAGIAN')) return opdByName.get('SEKRETARIAT DAERAH') || null;
    for (const [n, id] of opdByName) {
      if (n.length > 3 && (n.startsWith(u) || u.startsWith(n))) return id;
    }
    return null;
  }

  // ---------- Collect rows + queue missing entities ----------
  const rows = [];
  const errs = [];
  const stats = { sheets: 0, parsed: 0, opdMiss: 0, undeterminable: 0 };
  const needUnit = new Map(); // uorid -> { nama, opdId, _created }
  const needJab  = new Map(); // jid   -> { nama, kelas, jenis, _created }

  for (const sheetName of wb.SheetNames) {
    stats.sheets++;
    const data = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1 });
    for (let i = 1; i < data.length; i++) {
      const r = data[i];
      if (!r || !r[1]) continue;
      const [ , jabatan, kelas, jenis, abk , , , unor , uiid , uorid , jid ] = r;
      const opdId = resolveOpdId(sheetName, uiid);
      if (!opdId) { stats.opdMiss++; errs.push(`"${sheetName}" no OPD (uiid=${uiid})`); continue; }

      // Unit: mapped -> by-name -> queue for creation
      let unitId = (uorid && simegUnor.has(uorid)) ? simegUnor.get(uorid) : null;
      if (!unitId && unor) unitId = unitByNameOpd.get(`${opdId}||${upperNorm(unor)}`) || null;
      if (!unitId && uorid) {
        const u = needUnit.get(uorid);
        if (u) { u.opdId = opdId; u.nama = unor || u.nama; }
        else needUnit.set(uorid, { nama: unor || `UNOR ${uorid}`, opdId });
        rows.push({ opdId, unitRef: uorid, unitId: null, jabRef: jid, abk: parseInt(abk) || 0,
                    siasn_jab: jid || null, siasn_unor: uorid || null, siasn_unorinduk: uiid || null });
        stats.parsed++; continue;
      }

      // Jabatan: mapped -> by-name -> queue for creation
      let jabId = (jid && simegJab.has(jid)) ? simegJab.get(jid) : null;
      if (!jabId && jabatan) jabId = jabByName.get(upperNorm(jabatan)) || null;
      if (!jabId && jid) {
        const j = needJab.get(jid);
        if (j) { j.nama = jabatan || j.nama; j.kelas = kelas || j.kelas; j.jenis = jenis || j.jenis; }
        else needJab.set(jid, { nama: jabatan || `JABATAN ${jid}`, kelas: kelas || null, jenis: jenis || null });
        rows.push({ opdId, unitRef: null, unitId, jabRef: jid, abk: parseInt(abk) || 0,
                    siasn_jab: jid || null, siasn_unor: uorid || null, siasn_unorinduk: uiid || null });
        stats.parsed++; continue;
      }

      if (!unitId || !jabId) { stats.undeterminable++; continue; }
      rows.push({ opdId, unitRef: null, unitId, jabRef: jabId, abk: parseInt(abk) || 0,
                  siasn_jab: jid || null, siasn_unor: uorid || null, siasn_unorinduk: uiid || null });
      stats.parsed++;
    }
  }

  console.log(`[SYNC] sheets=${stats.sheets} parsed=${stats.parsed} opdMiss=${stats.opdMiss} ` +
              `undeterminable=${stats.undeterminable} needUnit=${needUnit.size} needJab=${needJab.size}`);
  if (errs.length) console.log('  errors:', errs.slice(0, 10));

  if (dryRun) {
    console.log('[DRY-RUN] no write. rows ready:', rows.length);
    client.release(); await db.end(); return;
  }

  // ---------- Phase 1: create missing jabatan (by JabatanId) ----------
  let jabCreated = 0;
  for (const [jid, meta] of needJab) {
    let id = (await client.query(
      `SELECT id FROM jabatan WHERE upper(nama)=upper($1) AND coalesce(jenis,'')=coalesce($2,'') LIMIT 1`,
      [meta.nama, meta.jenis]
    )).rows[0]?.id;
    if (!id) {
      const ins = await client.query(
        `INSERT INTO jabatan(kode, nama, kelas, jenis) VALUES($1,$2,$3,$4) RETURNING id`,
        [`${meta.nama}_${meta.kelas}`, meta.nama, meta.kelas || null, meta.jenis || null]
      );
      id = ins.rows[0].id;
    }
    needJab.set(jid, { ...meta, _created: id });
    await client.query(
      `INSERT INTO simeg_map(kind, simeg_id, sipeka_id, nama, sumber)
       VALUES('jabatan',$1,$2,$3,'auto') ON CONFLICT(kind,simeg_id) DO NOTHING`,
      [jid, id, meta.nama]);
    jabCreated++;
  }

  // ---------- Phase 2: create missing units (by UnorId, per OPD) ----------
  let unitCreated = 0;
  for (const [uorid, meta] of needUnit) {
    if (!meta.opdId) continue;
    let id = (await client.query(
      `SELECT id FROM unit WHERE opd_id=$1 AND upper(nama)=upper($2) LIMIT 1`,
      [meta.opdId, meta.nama]
    )).rows[0]?.id;
    if (!id) {
      const ins = await client.query(
        `INSERT INTO unit(opd_id, kode, nama, level) VALUES($1,$2,$3,1) RETURNING id`,
        [meta.opdId, meta.nama, meta.nama]);
      id = ins.rows[0].id;
    }
    needUnit.set(uorid, { ...meta, _created: id });
    await client.query(
      `INSERT INTO simeg_map(kind, simeg_id, sipeka_id, nama, sumber)
       VALUES('unor',$1,$2,$3,'auto') ON CONFLICT(kind,simeg_id) DO NOTHING`,
      [uorid, id, meta.nama]);
    unitCreated++;
  }

  // ---------- Resolve deferred rows to concrete ids ----------
  const finalRows = [];
  let undecided = 0;
  for (const r of rows) {
    const unitId = r.unitRef ? (needUnit.get(r.unitRef)?._created || simegUnor.get(r.unitRef)) : r.unitId;
    let jabId;
    if (r.jabRef && simegJab.has(r.jabRef)) jabId = simegJab.get(r.jabRef);
    else if (r.jabRef && needJab.has(r.jabRef)) jabId = needJab.get(r.jabRef)._created;
    else jabId = r.jabRef; // already concrete
    if (!unitId || !jabId) { undecided++; continue; }
    finalRows.push({ opdId: r.opdId, unitId, jabId, abk: r.abk,
                     siasn_jab: r.siasn_jab, siasn_unor: r.siasn_unor, siasn_unorinduk: r.siasn_unorinduk });
  }

  // ---------- Deduplicate by (opd,unit,jabatan) AND by SIASN 3-tuple ----------
  const dedup = new Map();
  for (const r of finalRows) {
    const k = `${r.opdId}||${r.unitId}||${r.jabId}`;
    const prev = dedup.get(k);
    if (!prev || r.abk > prev.abk) dedup.set(k, r);
  }
  const deduped = [...dedup.values()];
  // Second pass: same SIASN 3-tuple can appear in different Sipeka units (shared jabatan).
  // The siasn UNIQUE constraint is (siasn_jab_id, siasn_unor_id, siasn_unorinduk_id).
  // For the same 3-tuple, keep only one Sipeka row (the one with max ABK).
  const siasnDedup = new Map();
  for (const r of deduped) {
    const sk = `${r.siasn_jab||''}||${r.siasn_unor||''}||${r.siasn_unorinduk||''}`;
    if (sk === '||') { siasnDedup.set('__none_' + r.opdId + '_' + r.unitId + '_' + r.jabId, r); continue; }
    const prev = siasnDedup.get(sk);
    if (!prev || r.abk > prev.abk) siasnDedup.set(sk, r);
  }
  const uniqueRows = [...siasnDedup.values()];
  console.log(`[SYNC] dedup: ${finalRows.length} -> ${deduped.length} (Sipeka key) -> ${uniqueRows.length} (SIASN 3-tuple)`);

  // ---------- Staging + set-based upsert into jabatan_satuan ----------
  await client.query(`
    DROP TABLE IF EXISTS _js_stage;
    CREATE TEMP TABLE _js_stage (
      opd_id uuid, unit_id uuid, jabatan_id uuid, abk int,
      siasn_jab_id text, siasn_unor_id text, siasn_unorinduk_id text,
      PRIMARY KEY (opd_id, unit_id, jabatan_id)
    )
  `);

  const US = 300;
  for (let i = 0; i < uniqueRows.length; i += US) {
    const chunk = uniqueRows.slice(i, i + US);
    const values = chunk.map((r, k) =>
      `($${k*7+1},$${k*7+2},$${k*7+3},$${k*7+4},$${k*7+5},$${k*7+6},$${k*7+7})`);
    const params = chunk.flatMap(r => [r.opdId, r.unitId, r.jabId, r.abk,
                                       r.siasn_jab, r.siasn_unor, r.siasn_unorinduk]);
    await client.query(
      `INSERT INTO _js_stage(opd_id, unit_id, jabatan_id, abk,
                             siasn_jab_id, siasn_unor_id, siasn_unorinduk_id)
       VALUES ${values.join(', ')}
       ON CONFLICT(opd_id, unit_id, jabatan_id) DO UPDATE SET
         abk = EXCLUDED.abk,
         siasn_jab_id       = COALESCE(_js_stage.siasn_jab_id,       EXCLUDED.siasn_jab_id),
         siasn_unor_id      = COALESCE(_js_stage.siasn_unor_id,      EXCLUDED.siasn_unor_id),
         siasn_unorinduk_id = COALESCE(_js_stage.siasn_unorinduk_id, EXCLUDED.siasn_unorinduk_id)`,
      params);
  }

  // Upsert into jabatan_satuan (match by Sipeka composite; stamp SIASN ids)
  const upRes = await client.query(`
    UPDATE jabatan_satuan js
       SET abk = st.abk,
           siasn_jab_id       = COALESCE(js.siasn_jab_id,       st.siasn_jab_id),
           siasn_unor_id      = COALESCE(js.siasn_unor_id,      st.siasn_unor_id),
           siasn_unorinduk_id = COALESCE(js.siasn_unorinduk_id, st.siasn_unorinduk_id)
      FROM _js_stage st
     WHERE js.opd_id = st.opd_id AND js.unit_id = st.unit_id AND js.jabatan_id = st.jabatan_id
    RETURNING 1
  `);
  const updated = upRes.rowCount;

  // Insert missing jabatan_satuan (any ABK) that don't exist yet
  const insRes = await client.query(`
    INSERT INTO jabatan_satuan (jabatan_id, unit_id, opd_id, abk,
                                siasn_jab_id, siasn_unor_id, siasn_unorinduk_id)
    SELECT st.jabatan_id, st.unit_id, st.opd_id, st.abk,
           st.siasn_jab_id, st.siasn_unor_id, st.siasn_unorinduk_id
      FROM _js_stage st
     WHERE NOT EXISTS (
       SELECT 1 FROM jabatan_satuan js
        WHERE js.opd_id = st.opd_id AND js.unit_id = st.unit_id AND js.jabatan_id = st.jabatan_id
     )
    ON CONFLICT DO NOTHING
    RETURNING 1
  `);
  const inserted = insRes.rowCount;

  // Seed planning_cell for new JS (last active year), 5 tahun
  const pyR = await client.query(`SELECT id, tahun FROM planning_year ORDER BY tahun DESC LIMIT 1`);
  let cellSeeded = 0;
  if (pyR.rows[0] && inserted > 0) {
    const py = pyR.rows[0];
    for (let g = 0; g < 5; g++) {
      const tTarget = py.tahun + g;
      const r = await client.query(`
        INSERT INTO planning_cell(planning_year_id, jabatan_satuan_id, tahun_target,
                                  pensiun, kebutuhan, prioritas, source,
                                  pensiun_source, kebutuhan_source)
        SELECT $1, js.id, $2, 0, 0, NULL, 'sistem', 'sistem', 'sistem'
          FROM _js_stage st
          JOIN jabatan_satuan js
            ON js.opd_id=st.opd_id AND js.unit_id=st.unit_id AND js.jabatan_id=st.jabatan_id
         WHERE NOT EXISTS (SELECT 1 FROM planning_cell pc
                           WHERE pc.planning_year_id=$1 AND pc.jabatan_satuan_id=js.id
                             AND pc.tahun_target=$2)
        ON CONFLICT (planning_year_id, jabatan_satuan_id, tahun_target) DO NOTHING
        RETURNING 1
      `, [py.id, tTarget]);
      cellSeeded += r.rowCount;
    }
  }

  console.log('================================================================');
  console.log(`[APPLY] updated=${updated} inserted=${inserted} jabCreated=${jabCreated} unitCreated=${unitCreated} undecided=${undecided} cellSeeded=${cellSeeded}`);
  const totalR = await client.query(`SELECT count(*) c, COALESCE(sum(abk),0) abk FROM jabatan_satuan`);
  console.log(`  jabatan_satuan total=${totalR.rows[0].c} ABK=${totalR.rows[0].abk}`);
  const withId = await client.query(`SELECT count(*) c FROM jabatan_satuan WHERE siasn_jab_id IS NOT NULL`);
  console.log(`  jabatan_satuan with siasn_jab_id=${withId.rows[0].c} (${totalR.rows[0].c ? Math.round(100*withId.rows[0].c/totalR.rows[0].c) : 0}%)`);
  console.log('================================================================');

  client.release();
  await db.end();
})().catch(e => { console.error('FATAL:', e.message, '\n', e.stack); db.end(); process.exit(1); });
