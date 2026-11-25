-- Tambah kolom per-field source untuk pensiun & kebutuhan
ALTER TABLE planning_cell ADD COLUMN IF NOT EXISTS pensiun_source  varchar(10) NOT NULL DEFAULT 'sistem';
ALTER TABLE planning_cell ADD COLUMN IF NOT EXISTS kebutuhan_source varchar(10) NOT NULL DEFAULT 'sistem';

-- Kosongkan semua kebutuhan (kembali ke sistem/0)
UPDATE planning_cell SET kebutuhan = 0;

-- Reset source per-field
UPDATE planning_cell SET pensiun_source = 'sistem', kebutuhan_source = 'sistem';

-- Update formula_config dengan aturan BUP baru
INSERT INTO formula_config(config_key, value, updated_at)
VALUES ('default', '{"pensiun_usia":{"pelaksana":58,"struktural_klas_b14":58,"struktural_klas_14_k+":60,"fungsional_guru":60,"fungsional_nakes":60,"fungsional_madya":60,"fungsional_lainnya":58},"kebutuhan_sistem":0,"pensiun_cap":"bezetting(cpns+pns+pppk)"}', now())
ON CONFLICT (config_key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
