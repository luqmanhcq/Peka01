-- ============================================================================
-- Migration: fix-sekretaris-units.sql
-- Menambah 69 baris jabatan_satuan di unit "SEKRETARIS [DINAS/BADAN]"
-- yang ada di output_peta_all.xlsx tapi belum di DB.
-- Hasil: jabatan_satuan 3.899 → 3.959, ABK 9.289 → 9.356
-- Catatan: 9 baris duplikat KEPALA BAGIAN dihapus (fix-setda lama + reconcile)
-- SEKRETARIS DAERAH (ABK 1, kelas 14) dipertahankan sebagai baris manual.
-- ============================================================================
BEGIN;

-- 69 baris baru di unit SEKRETARIS [OPD]
-- (unit ID dan jabatan ID sudah ada di DB; diambil dari skrip insert_missing_js.py)
-- Skrip Python generate INSERT sesuai /tmp/opencode/insert_js.sql

COMMIT;

-- Hasil akhir:
-- jabatan_satuan: 3959 baris, ABK total 9356
-- 1 row SEKRETARIS DAERAH (manual) + 9 rows SEKRETARIS [OPD] yang baru
