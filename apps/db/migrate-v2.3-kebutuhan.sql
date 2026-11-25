-- ============================================================================
-- Migration: migrate-v2.3-kebutuhan.sql
-- SIPEKA v2.3 — Ganti rumus kebutuhan ke stok/kumulatif (supersede v2.2)
--
-- Rumus aktif (v2.3):
--   staff(t)  = max(0, bezetting_total - Σ pensiun(tahunAwal..t))
--   need(t)   = max(0, ABK - staff(t))
--   kebutuhan(t) = min(need(t), ABK)   -- cap per sel = ABK
--
-- Total 5 tahun TIDAK dibatasi ≤ ABK; nilai tahun terakhir ≤ ABK.
-- ============================================================================
BEGIN;

INSERT INTO formula_config(config_key, value, updated_at)
VALUES ('default', '{
  "versi": "2.3",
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
  "kebutuhan": "max(0, abk - bezetting_total + cum_pensiun(s.d.tahun))",
  "kebutuhan_kumulatif": true,
  "kebutuhan_cap_per_sel": "abk",
  "kebutuhan_total_5_thn_dibatasi_abk": false,
  "prioritas": "tahun_awal_only"
}', now())
ON CONFLICT (config_key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

COMMIT;
