-- 0037: Penguatan mapping (Fase 4)
-- 1) Tabel unit_alias: fallback resolve nama unit ternormalisasi (pengganti fuzzy substring).
-- 2) Unique index slot jabatan_satuan (opd_id, unit_id, jabatan_id) — setelah dedupe 110 grup.
-- 3) View mapping_health per OPD.
-- 4) Rename unit SD/SMP negeri & swasta tanpa akhiran kecamatan -> "... KEC. <KECAMATAN>"
--    agar selaras Simegilan/SIASN. Kecamatan SMP = token terakhir nama sekolah;
--    SD ALAM CITRA INSANI & SD KEMALA BHAYANGKARI 5 = KEC. LAMONGAN (terverifikasi Kemendikdasmen).
-- Idempotent: rename hanya menyentuh nama yang belum berakhiran KEC.

-- 1) unit_alias
CREATE TABLE IF NOT EXISTS unit_alias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opd_id uuid NOT NULL REFERENCES opd(id) ON DELETE CASCADE,
  unit_id uuid NOT NULL REFERENCES unit(id) ON DELETE CASCADE,
  alias text NOT NULL,
  alias_norm text NOT NULL,
  sumber text NOT NULL DEFAULT 'manual',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_unit_alias_unit_norm ON unit_alias(unit_id, alias_norm);
CREATE INDEX IF NOT EXISTS idx_unit_alias_norm ON unit_alias(alias_norm);
CREATE INDEX IF NOT EXISTS idx_unit_alias_opd_norm ON unit_alias(opd_id, alias_norm);

-- 2) Integritas slot
CREATE UNIQUE INDEX IF NOT EXISTS uq_jabatan_satuan_opd_unit_jab
  ON jabatan_satuan(opd_id, unit_id, jabatan_id) NULLS NOT DISTINCT;

-- 3) View kesehatan mapping per OPD
CREATE OR REPLACE VIEW mapping_health AS
SELECT
  o.id AS opd_id,
  o.nama AS opd_nama,
  (SELECT count(*) FROM unit u WHERE u.opd_id = o.id) AS total_unit,
  (SELECT count(*) FROM jabatan_satuan js WHERE js.opd_id = o.id) AS total_slot,
  (SELECT count(*) FROM jabatan_satuan js WHERE js.opd_id = o.id AND js.abk = 0) AS slot_abk0,
  (SELECT count(*) FROM jabatan_satuan js WHERE js.opd_id = o.id AND js.abk = 0
     AND EXISTS (SELECT 1 FROM asn a WHERE a.jabatan_satuan_id = js.id)) AS slot_abk0_terisi,
  (SELECT count(*) FROM jabatan_satuan js WHERE js.opd_id = o.id
     AND (SELECT count(*) FROM asn a WHERE a.jabatan_satuan_id = js.id) > js.abk) AS slot_melebihi_abk,
  (SELECT count(*) FROM asn a JOIN jabatan_satuan js ON js.id = a.jabatan_satuan_id WHERE js.opd_id = o.id) AS asn_terlink,
  (SELECT count(*) FROM asn a WHERE a.unit_id IN (SELECT u.id FROM unit u WHERE u.opd_id = o.id)) AS asn_di_unit_opd,
  (SELECT count(*) FROM asn a WHERE a.unit_id IN (SELECT u.id FROM unit u WHERE u.opd_id = o.id) AND a.tgl_lahir IS NULL) AS asn_tgl_lahir_null,
  (SELECT count(*) FROM asn a WHERE a.unit_id IN (SELECT u.id FROM unit u WHERE u.opd_id = o.id) AND a.tmt_pensiun IS NULL) AS asn_pensiun_null,
  (SELECT count(*) FROM asn a WHERE a.unit_id IN (SELECT u.id FROM unit u WHERE u.opd_id = o.id) AND a.mapping_status = 'exception') AS asn_exception,
  (SELECT count(*) FROM asn a WHERE a.unit_id IN (SELECT u.id FROM unit u WHERE u.opd_id = o.id) AND a.mapping_status = 'review') AS asn_review
FROM opd o;

-- 4) Isi alias dari nama unit saat ini + nama Simegilan (simeg_map kind=unor)
INSERT INTO unit_alias(opd_id, unit_id, alias, alias_norm, sumber)
SELECT u.opd_id, u.id, u.nama, upper(regexp_replace(trim(u.nama),'\s+',' ','g')), 'unit-name'
FROM unit u WHERE u.nama IS NOT NULL AND trim(u.nama) <> ''
ON CONFLICT (unit_id, alias_norm) DO NOTHING;

INSERT INTO unit_alias(opd_id, unit_id, alias, alias_norm, sumber)
SELECT u.opd_id, m.sipeka_id, m.nama, upper(regexp_replace(trim(m.nama),'\s+',' ','g')), 'simeg-map'
FROM simeg_map m JOIN unit u ON u.id = m.sipeka_id
WHERE m.kind = 'unor' AND m.nama IS NOT NULL AND trim(m.nama) <> ''
ON CONFLICT (unit_id, alias_norm) DO NOTHING;

-- 5) Rename SD/SMP tanpa akhiran kecamatan
CREATE TEMP TABLE rename_map_0037 AS
SELECT u.id, u.opd_id, u.nama AS old_nama,
  CASE
    WHEN u.nama = 'SD ALAM CITRA INSANI' THEN 'SD ALAM CITRA INSANI KEC. LAMONGAN'
    WHEN u.nama = 'SD KEMALA BHAYANGKARI 5' THEN 'SD KEMALA BHAYANGKARI 5 KEC. LAMONGAN'
    ELSE u.nama || ' KEC. ' || upper(substring(u.nama from '(\S+)\s*$'))
  END AS new_nama
FROM unit u
WHERE (upper(u.nama) LIKE 'SD%' OR upper(u.nama) LIKE 'SMP%')
  AND upper(u.nama) NOT LIKE '%KEC._%'
  AND upper(u.nama) NOT LIKE '%KEC %';

-- nama lama disimpan sebagai alias (resolve nama lama tetap jalan)
INSERT INTO unit_alias(opd_id, unit_id, alias, alias_norm, sumber)
SELECT opd_id, id, old_nama, upper(regexp_replace(trim(old_nama),'\s+',' ','g')), 'rename-0037'
FROM rename_map_0037
ON CONFLICT (unit_id, alias_norm) DO NOTHING;

UPDATE unit u SET nama = r.new_nama, kode = r.new_nama
FROM rename_map_0037 r WHERE u.id = r.id;

-- alias nama baru
INSERT INTO unit_alias(opd_id, unit_id, alias, alias_norm, sumber)
SELECT u.opd_id, u.id, u.nama, upper(regexp_replace(trim(u.nama),'\s+',' ','g')), 'rename-0037'
FROM unit u JOIN rename_map_0037 r ON r.id = u.id
ON CONFLICT (unit_id, alias_norm) DO NOTHING;

-- samakan label scope submission yang memuat nama lama
UPDATE planning_submission ps SET scope_label = replace(ps.scope_label, r.old_nama, r.new_nama)
FROM rename_map_0037 r
WHERE ps.scope_label LIKE '%' || r.old_nama || '%';

DROP TABLE rename_map_0037;
