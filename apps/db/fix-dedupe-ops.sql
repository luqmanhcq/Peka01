-- ============================================================================
-- fix-dedupe-ops.sql
-- Pulihkan DB sipeka ke kondisi pre-sync
-- ============================================================================
BEGIN;

-- 1. Hapus duplikat unit (opd_id + kode sama, selain baris pertama)
DELETE FROM unit u
WHERE EXISTS (
  SELECT 1 FROM unit u2
  WHERE u2.opd_id = u.opd_id
    AND upper(u2.kode) = upper(u.kode)
    AND u2.id < u.id
);

-- 2. Hapus duplikat jabatan_satuan (opd_id+unit_id+jabatan_id sama)
DELETE FROM jabatan_satuan js
WHERE EXISTS (
  SELECT 1 FROM jabatan_satuan js2
  WHERE js2.opd_id = js.opd_id
    AND js2.unit_id = js.unit_id
    AND js2.jabatan_id = js.jabatan_id
    AND js2.id < js.id
);

COMMIT;
