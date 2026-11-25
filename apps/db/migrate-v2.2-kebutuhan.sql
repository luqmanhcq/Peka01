BEGIN;
INSERT INTO formula_config(config_key, value, updated_at)
VALUES ('default', '{
  "versi": "2.2",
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
  "kebutuhan": "incremental: need(t)=max(0,ABK-staff(t)); kebutuhan(t)=max(0,need(t)-need(t-1))",
  "kebutuhan_total_maks": "abk",
  "prioritas": "tahun_awal_only"
}', now())
ON CONFLICT (config_key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
COMMIT;
