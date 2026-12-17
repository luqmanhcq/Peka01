-- v3.6: Jadwal edit & kirim per tahun perencanaan (diatur admin).
-- Aman dijalankan berulang (idempotent). NULL = tanpa batas.
ALTER TABLE planning_year ADD COLUMN IF NOT EXISTS edit_mulai timestamptz;
ALTER TABLE planning_year ADD COLUMN IF NOT EXISTS edit_selesai timestamptz;
ALTER TABLE planning_year ADD COLUMN IF NOT EXISTS kirim_mulai timestamptz;
ALTER TABLE planning_year ADD COLUMN IF NOT EXISTS kirim_selesai timestamptz;
