-- ============================================================================
-- Migration: fix-setda.sql
-- Merge 9 pseudo-OPD "BAGIAN ..." into SEKRETARIAT DAERAH
-- + add missing SEKRETARIS DAERAH structural row
-- Result: OPD count 70 -> 61
-- ============================================================================
BEGIN;

-- Step 1: Move "Kepala Bagian" jabatan_satuan rows from pseudo-OPD to SEKRETARIAT DAERAH
-- Match by unit name (unit.nama = 'BAGIAN X' already exists under SEKRETARIAT DAERAH)
UPDATE jabatan_satuan js
SET unit_id = u_setda.id,
    opd_id  = o_setda.id
FROM unit u_palsu,
     opd o_palsu,
     unit u_setda,
     opd o_setda
WHERE js.unit_id = u_palsu.id
  AND js.opd_id  = o_palsu.id
  AND o_palsu.nama ILIKE 'BAGIAN %'
  AND o_setda.nama = 'SEKRETARIAT DAERAH'
  AND u_setda.opd_id = o_setda.id
  AND u_setda.nama = u_palsu.nama;

-- Step 2: Delete 9 pseudo-OPD "BAGIAN ..." (unit rows auto-deleted via FK cascade)
DELETE FROM opd WHERE nama LIKE 'BAGIAN %';

-- Step 3: Insert SEKRETARIS DAERAH structural jabatan if missing
INSERT INTO jabatan(kode, nama, kelas, jenis)
VALUES ('SEKRETARIS-DAERAH', 'SEKRETARIS DAERAH', '14', 'Struktural')
ON CONFLICT (kode) DO NOTHING;

-- Insert jabatan_satuan for SEKRETARIS DAERAH (pick the first unit under SEKRETARIAT DAERAH)
INSERT INTO jabatan_satuan(jabatan_id, unit_id, opd_id, abk)
SELECT j.id, u0.id AS unit_id, o0.id AS opd_id, 1
FROM jabatan j
CROSS JOIN (SELECT id FROM opd WHERE nama='SEKRETARIAT DAERAH' LIMIT 1) o0
CROSS JOIN LATERAL (SELECT id FROM unit WHERE opd_id=o0.id ORDER BY nama LIMIT 1) u0
WHERE j.kode = 'SEKRETARIS-DAERAH'
ON CONFLICT DO NOTHING;

-- Step 4: Seed planning_cell rows for SEKRETARIS DAERAH (5 year columns)
WITH py AS (SELECT id, tahun FROM planning_year ORDER BY tahun DESC LIMIT 1)
INSERT INTO planning_cell(planning_year_id, jabatan_satuan_id, tahun_target, pensiun, kebutuhan, source)
SELECT py.id, js.id, py.tahun + g, 0, js.abk, 'sistem'
FROM py
CROSS JOIN generate_series(0,4) g
JOIN jabatan j ON j.kode = 'SEKRETARIS-DAERAH'
JOIN jabatan_satuan js ON js.jabatan_id = j.id
ON CONFLICT (planning_year_id, jabatan_satuan_id, tahun_target) DO NOTHING;

COMMIT;

-- Verify
-- SELECT count(*) FROM opd;  => 61
-- SELECT count(*) FROM planning_cell;
