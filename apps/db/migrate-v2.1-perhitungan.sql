-- ============================================================================
-- Migration: migrate-v2.1-perhitungan.sql
-- SIPEKA v2.1 — Perbaikan perhitungan, ASN, integrasi SimPEG
-- ============================================================================
BEGIN;

-- 1. Hapus FK simpeg_sync_queue.nip -> asn.nip (queue harus menerima NIP sebelum ASN ada)
ALTER TABLE simpeg_sync_queue DROP CONSTRAINT IF EXISTS simpeg_sync_queue_nip_fkey;

-- 2. Tambah kolom baru ke asn untuk integrasi & matching
ALTER TABLE asn
  ADD COLUMN IF NOT EXISTS raw_data      jsonb,
  ADD COLUMN IF NOT EXISTS kelas_jabatan varchar(20),
  ADD COLUMN IF NOT EXISTS bup_umur      int,
  ADD COLUMN IF NOT EXISTS sync_status   varchar(20) DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS last_synced_at timestamptz,
  ADD COLUMN IF NOT EXISTS match_note    text;

-- Index untuk pencarian cepat
CREATE INDEX IF NOT EXISTS idx_asn_js ON asn(jabatan_satuan_id);
CREATE INDEX IF NOT EXISTS idx_asn_lahir ON asn(tgl_lahir);
CREATE INDEX IF NOT EXISTS idx_asn_sync ON asn(sync_status);

-- 3. Fallback bezetting CPNS (kolom legacy jabatan_satuan hanya punya pns/pppk)
ALTER TABLE jabatan_satuan ADD COLUMN IF NOT EXISTS bezetting_cpns int DEFAULT 0;

-- 4. Alias jabatan Simegilan (nama di API -> jabatan.id master)
CREATE TABLE IF NOT EXISTS jabatan_alias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nama_simegilan text NOT NULL,
  jabatan_id uuid REFERENCES jabatan(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  UNIQUE (nama_simegilan)
);

-- 5. Formula config versi 2.1 (untuk audit & referensi)
INSERT INTO formula_config(config_key, value, updated_at)
VALUES ('default', '{
  "versi": "2.1",
  "pensiun_usia": {
    "pelaksana": 58,
    "struktural_klas_14_k+": 60,
    "struktural_klas_b14": 58,
    "fungsional_guru": 60,
    "fungsional_nakes": 60,
    "fungsional_madya": 60,
    "fungsional_lainnya": 58
  },
  "pensiun_cap": "bezetting(cpns+pns+pppk)",
  "kebutuhan": "max(0, abk - bezetting_total + cumulative_pensiun)",
  "kebutuhan_kumulatif": true,
  "prioritas": "tahun_awal_only"
}', now())
ON CONFLICT (config_key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

-- 6. (Opsional) Tambah unique constraint pada jabatan_satuan natural key untuk mencegah duplikat
-- ALTER TABLE jabatan_satuan ADD CONSTRAINT uniq_js_natural UNIQUE (opd_id, unit_id, jabatan_id);
-- Komentari jika sudah ada duplikat di data lama.

COMMIT;