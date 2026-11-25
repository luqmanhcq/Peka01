-- ============================================================================
-- Migration: fix-abk-reconcile.sql
-- Selaraskan ABK jabatan_satuan ke output_peta_all.xlsx
-- Pertahankan SEKRETARIS DAERAH (ABK 1) sebagai baris manual
-- ============================================================================
BEGIN;

-- 1. JF ARSIPARIS AHLI MUDA (kelas 10, Fungsional) di BKPSDM → ABK = 1 (Excel)
UPDATE jabatan_satuan js
SET abk = 1
FROM jabatan j, opd o
WHERE js.jabatan_id = j.id
  AND js.opd_id = o.id
  AND j.nama = 'JF ARSIPARIS AHLI MUDA'
  AND j.kelas = '10'
  AND j.jenis = 'Fungsional'
  AND o.nama = 'BADAN KEPEGAWAIAN DAN PENGEMBANGAN SUMBER DAYA MANUSIA';

-- 2. JF PRANATA KOMPUTER AHLI PERTAMA (kelas 8, Fungsional) di Bidang Pengadaan BKPSDM → ABK = 0 (Excel)
UPDATE jabatan_satuan js
SET abk = 0
FROM jabatan j, opd o, unit u
WHERE js.jabatan_id = j.id
  AND js.opd_id = o.id
  AND js.unit_id = u.id
  AND j.nama = 'JF PRANATA KOMPUTER AHLI PERTAMA'
  AND j.kelas = '8'
  AND j.jenis = 'Fungsional'
  AND o.nama = 'BADAN KEPEGAWAIAN DAN PENGEMBANGAN SUMBER DAYA MANUSIA'
  AND u.nama = 'BIDANG PENGADAAN, PEMBERHENTIAN DAN INFORMASI KEPEGAWAIAN APARATUR SIPIL NEGARA';

-- 3. Verifikasi: total ABK harus 9289 (9288 Excel + 1 SEKRETARIS DAERAH)
DO $$
DECLARE
  total_abk int;
  js_count int;
BEGIN
  SELECT sum(abk), count(*) INTO total_abk, js_count FROM jabatan_satuan;
  RAISE NOTICE 'Total ABK: %, JS count: %', total_abk, js_count;
  IF total_abk != 9289 THEN
    RAISE EXCEPTION 'ABK mismatch: expected 9289, got %', total_abk;
  END IF;
  IF js_count != 3899 THEN
    RAISE EXCEPTION 'JS count mismatch: expected 3899, got %', js_count;
  END IF;
END $$;

COMMIT;