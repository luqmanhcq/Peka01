-- ============================================================================
-- SIPEKA v2.6: Penyatuan ID SIASN (UnorIndukId / UnorId / JabatanId)
--              + percepatan perhitungan bezetting/pensiun/kebutuhan
-- Run: psql -h 127.0.0.1 -U postgres -d sipeka -f migrate-v2.6-siasn-id.sql
--
-- Goal:
--  1. Satu model kunci: 3 kolom SIASN di jabatan_satuan (deterministik, O(1) join).
--  2. bezetting_total materialized -> hapus N+1 di planning.service.
--  3. planning_snapshot -> cache hasil hitung per OPD+tahun.
--  4. Indeks performa untuk query hot-path.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Kolom kunci SIASN di jabatan_satuan
-- ----------------------------------------------------------------------------
ALTER TABLE jabatan_satuan
  ADD COLUMN IF NOT EXISTS siasn_jab_id       text,   -- = kolom JabatanId  di Excel/SIASN
  ADD COLUMN IF NOT EXISTS siasn_unor_id      text,   -- = kolom UnorId
  ADD COLUMN IF NOT EXISTS siasn_unorinduk_id text;  -- = kolom UnorIndukId

-- Kunci definitif 1 baris jabatan_satuan (jabatan+unor). UNIQUE composite.
-- Jika baris lama belum punya nilai, NULL diperbolehkan di UNIQUE (Postgres:
-- beberapa baris dengan NULL tidak dianggap duplikat).
-- SIASN IDs are reference columns, not a uniqueness constraint.
-- A jabatan (SIASN JabatanId) can appear in multiple Unor (UnorId),
-- and the same Unor can host multiple jabatan.
-- The Sipeka key is (opd_id, unit_id, jabatan_id) — already enforced by
-- the natural composite key on jabatan_satuan.
-- We add a non-unique index on the SIASN columns for fast lookup.
CREATE INDEX IF NOT EXISTS idx_js_siasn_composite
  ON jabatan_satuan (siasn_jab_id, siasn_unor_id, siasn_unorinduk_id);

CREATE INDEX IF NOT EXISTS idx_js_siasn_jab      ON jabatan_satuan (siasn_jab_id);
CREATE INDEX IF NOT EXISTS idx_js_siasn_unorinduk ON jabatan_satuan (siasn_unorinduk_id);

-- ----------------------------------------------------------------------------
-- 2. Kolom materialized bezetting_total
--    (STORED generated agar selalu konsisten saat bezetting_* berubah)
-- ----------------------------------------------------------------------------
ALTER TABLE jabatan_satuan
  ADD COLUMN IF NOT EXISTS bezetting_total integer
    GENERATED ALWAYS AS
      (COALESCE(bezetting_cpns,0) + COALESCE(bezetting_pns,0) + COALESCE(bezetting_pppk,0))
    STORED;

CREATE INDEX IF NOT EXISTS idx_js_bezetting_total ON jabatan_satuan (bezetting_total);

-- Backfill: bezetting_* di DB bisa lebih dari 0; STORED otomatis terisi saat kolom ada.
-- Kalau generated column gagal (Postgres lama), fallback:
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name='jabatan_satuan' AND column_name='bezetting_total') THEN
    ALTER TABLE jabatan_satuan ADD COLUMN bezetting_total integer;
    UPDATE jabatan_satuan
       SET bezetting_total = COALESCE(bezetting_cpns,0)+COALESCE(bezetting_pns,0)+COALESCE(bezetting_pppk,0);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Tabel planning_snapshot (cache hasil hitung per OPD+tahun)
--    computed_from: max(updated_at) ASN + max(updated_at) jabatan_satuan saat hitung
--    Fresh check: bila ada perubahan di atas -> hitung ulang.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS planning_snapshot (
    planning_year_id  uuid NOT NULL,
    opd_id            uuid,
    computed_at       timestamptz NOT NULL DEFAULT now(),
    computed_from     timestamptz,   -- watermark: max(updated_at) asn & jabatan_satuan
    data              jsonb NOT NULL,
    PRIMARY KEY (planning_year_id, opd_id)
);
CREATE INDEX IF NOT EXISTS idx_snapshot_year ON planning_snapshot (planning_year_id);

-- ----------------------------------------------------------------------------
-- 4. Indeks performa hot-path
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_asn_js          ON asn (jabatan_satuan_id);
CREATE INDEX IF NOT EXISTS idx_pc_year_js      ON planning_cell (planning_year_id, jabatan_satuan_id, tahun_target);
CREATE INDEX IF NOT EXISTS idx_pp_year_js      ON planning_prioritas (planning_year_id, jabatan_satuan_id);

-- ----------------------------------------------------------------------------
-- 5. Trigger keep bezetting_total fresh (jika kolom non-generated)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_js_bezetting_total() RETURNS trigger AS $$
BEGIN
  NEW.bezetting_total := COALESCE(NEW.bezetting_cpns,0)
                       + COALESCE(NEW.bezetting_pns,0)
                       + COALESCE(NEW.bezetting_pppk,0);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Non-generated: pasang trigger. Bila generated, trigger tidak boleh jalan 2x -> skip bila STORED.
DO $$
BEGIN
  IF (SELECT count(*) FROM information_schema.columns
      WHERE table_name='jabatan_satuan' AND column_name='bezetting_total'
        AND is_generated = 'N') = 1 THEN
    DROP TRIGGER IF EXISTS trg_js_bezetting_total ON jabatan_satuan;
    CREATE TRIGGER trg_js_bezetting_total
      BEFORE UPDATE OF bezetting_cpns, bezetting_pns, bezetting_pppk
      ON jabatan_satuan FOR EACH ROW
      EXECUTE FUNCTION fn_js_bezetting_total();
  END IF;
END $$;

-- ============================================================================
-- VERIFIKASI
-- ============================================================================
SELECT
  (SELECT count(*) FROM jabatan_satuan WHERE siasn_jab_id IS NOT NULL)   AS js_with_siasn,
  (SELECT count(*) FROM jabatan_satuan WHERE bezetting_total > 0)        AS js_bez_positive,
  (SELECT COALESCE(SUM(abk),0) FROM jabatan_satuan)                     AS total_abk,
  (SELECT COALESCE(SUM(bezetting_total),0) FROM jabatan_satuan)         AS total_bez;
