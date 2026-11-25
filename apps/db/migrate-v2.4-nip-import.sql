-- ============================================================================ 
-- migrate-v2.4-nip-import.sql
-- v2.4: Bezetting dari Excel NIP + API Simegilan
-- Menambah kolom baru di `asn` + tabel `nip_import_log`
-- ============================================================================

BEGIN;

-- 1. Tambah kolom baru di `asn`
ALTER TABLE asn
  ADD COLUMN IF NOT EXISTS sumber              varchar(20) DEFAULT 'simpeg',
  ADD COLUMN IF NOT EXISTS keterangan          text,
  ADD COLUMN IF NOT EXISTS thn_pensiun_excel   int,
  ADD COLUMN IF NOT EXISTS bup_excel           int;

-- 2. Tambah tabel log import
CREATE TABLE IF NOT EXISTS nip_import_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_name   text NOT NULL,
  import_at   timestamptz NOT NULL DEFAULT now(),
  total_rows  int,
  matched     int,
  unresolved  int,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL
);

COMMIT;

-- Verifikasi
SELECT 'asn columns' AS t, column_name, data_type, is_nullable
FROM information_schema.columns WHERE table_name='asn' AND column_name LIKE 'sumber%';
SELECT 'nip_import_log' AS t, column_name, data_type FROM information_schema.columns WHERE table_name='nip_import_log';
