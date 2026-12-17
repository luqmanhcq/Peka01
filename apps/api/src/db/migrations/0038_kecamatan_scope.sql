-- 0038: Perbaiki view v_unit_kecamatan setelah rename SD ber-akhiran KEC (0037).
--
-- View lama (0035) hanya memetakan unit SD yang BELUM ber-akhiran "KEC. ...".
-- Setelah 0037 semua SD sudah ber-akhiran KEC, sehingga view lama kosong (0 baris)
-- dan daftar kecamatan di combobox form pengguna hanya berisi "LAINNYA".
--
-- View baru mengambil kecamatan dari akhiran "KEC. <nama>" untuk SEMUA unit SD,
-- dengan fallback 'LAINNYA' untuk SD tanpa akhiran. Khusus koreksi di level view:
-- suffix 'WARUWETAN' (bukan kecamatan; Waruwetan adalah desa di Kec. Pucuk)
-- dipetakan ke 'PUCUK'. Nama unit di tabel `unit` TIDAK diubah oleh migration ini.
--
-- Rollback: jalankan kembali definisi view di 0035 bagian 4.

CREATE OR REPLACE VIEW v_unit_kecamatan AS
SELECT u.id AS unit_id,
       u.opd_id,
       CASE
         WHEN upper(btrim(substr(u.nama, strpos(upper(u.nama), 'KEC.') + 4))) = 'WARUWETAN'
           THEN 'PUCUK'
         ELSE upper(btrim(substr(u.nama, strpos(upper(u.nama), 'KEC.') + 4)))
       END AS kecamatan,
       'suffix' AS source
  FROM unit u
 WHERE u.nama ILIKE 'SD %'
   AND u.nama ILIKE '%KEC.%'
UNION ALL
SELECT u.id AS unit_id,
       u.opd_id,
       'LAINNYA' AS kecamatan,
       'fallback' AS source
  FROM unit u
 WHERE u.nama ILIKE 'SD %'
   AND u.nama NOT ILIKE '%KEC.%';
