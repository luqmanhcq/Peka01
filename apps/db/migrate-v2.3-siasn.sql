-- ============================================================================
-- Migration: migrate-v2.3-siasn.sql
-- SIPEKA v2.3 — Mapping SIASN (fungsional & pelaksana) untuk bezetting
-- + rubah rumus kebutuhan (lihat migrate-v2.3-kebutuhan.sql terpisah)
--
-- Isi:
--   1. Tabel jabatan_siasn        (referensi SIASN dari JSON)
--   2. Tabel jabatan_mapping       (jabatan_id <-> siasn_id, metode/confidence)
--   3. Port baris jabatan_alias lama -> jabatan_mapping (metode='alias')
--   4. Index
--
-- CATATAN:
--   - jabatan_alias (v2.1) tetap ada & dipakai resolveJsId lama sampai semua
--     alur dipindah; di sini hanya diport ke jabatan_mapping untuk audit.
--   - Jabatan referensi SIASN di-upsert oleh import-siasn-ref.js (Node), bukan SQL.
-- ============================================================================
BEGIN;

-- 1. Tabel referensi SIASN
CREATE TABLE IF NOT EXISTS jabatan_siasn (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  jenis        varchar(20) NOT NULL,          -- 'Fungsional' | 'Pelaksana'
  nama_asli    text NOT NULL,                 -- persis dari JSON
  nama_norm    text NOT NULL,                 -- normalize: strip JF/JP, upper, non-alnum
  jenjang      varchar(4),                    -- F: TR/MH/PY/PM/PT/MU/MA/UT
  bup_usai     int,                           -- dari JSON bupUsia
  cepat_kode   varchar(20),
  kode_menpan  varchar(20),
  status       varchar(2),
  created_at   timestamptz DEFAULT now(),
  updated_at   timestamptz DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_siasn_norm ON jabatan_siasn(nama_norm);
CREATE INDEX IF NOT EXISTS idx_siasn_jenis ON jabatan_siasn(jenis);

-- 2. Tabel mapping dua sisi
CREATE TABLE IF NOT EXISTS jabatan_mapping (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  jabatan_id  uuid NOT NULL REFERENCES jabatan(id) ON DELETE CASCADE,
  siasn_id    uuid NOT NULL REFERENCES jabatan_siasn(id) ON DELETE CASCADE,
  metode      varchar(20) NOT NULL,           -- 'auto' | 'alias' | 'manual' | 'fuzzy'
  confidence  int,
  created_at  timestamptz DEFAULT now(),
  UNIQUE (jabatan_id, siasn_id),
  UNIQUE (siasn_id)
);
CREATE INDEX IF NOT EXISTS idx_mapping_jabatan ON jabatan_mapping(jabatan_id);

-- 3. Port jabatan_alias lama (nama_simegilan -> jabatan_id) ke jabatan_mapping
--    siasn_id diset NULL tidak boleh (FK), jadi: buat siasn placeholder per alias
--    jika belum ada, metode='alias'. Hanya jika jabatan_siasn sudah terisi.
DO $$
DECLARE
  alias_row RECORD;
  placeholder_id uuid;
BEGIN
  FOR alias_row IN SELECT jabatan_id, nama_simegilan FROM jabatan_alias LOOP
    -- cari siasn by normalized name
    SELECT id INTO placeholder_id FROM jabatan_siasn
     WHERE nama_norm = upper(alias_row.nama_simegilan) LIMIT 1;
    IF placeholder_id IS NOT NULL THEN
      INSERT INTO jabatan_mapping(jabatan_id, siasn_id, metode, confidence)
      VALUES (alias_row.jabatan_id, placeholder_id, 'alias', 90)
      ON CONFLICT (jabatan_id, siasn_id) DO NOTHING;
    END IF;
  END LOOP;
END $$;

COMMIT;

-- Verifikasi
-- SELECT count(*) FROM jabatan_siasn;   => 0 (belum import)
-- SELECT count(*) FROM jabatan_mapping;  => N (sama dgn alias lama)
