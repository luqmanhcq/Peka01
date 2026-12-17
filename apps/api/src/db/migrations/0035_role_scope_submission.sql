-- v3.5: Role baru, scope unit/kecamatan, dan tabel usulan perencanaan
-- Aman dijalankan berulang (idempotent).

-- 1. Perlebar kolom role (sekarang 15, butuh 30)
ALTER TABLE users ALTER COLUMN role TYPE varchar(30);

-- Hapus constraint lama, buat baru
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('admin','operator','upt_kesehatan','operator_pendidikan'));

-- 2. Kolom scope pada users
ALTER TABLE users ADD COLUMN IF NOT EXISTS scope_unit_id uuid
  REFERENCES unit(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS scope_kecamatan text;

CREATE INDEX IF NOT EXISTS idx_users_scope_unit ON users(scope_unit_id);

-- 3. Tabel usulan perencanaan
CREATE TABLE IF NOT EXISTS planning_submission (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  planning_year_id uuid NOT NULL REFERENCES planning_year(id) ON DELETE CASCADE,
  opd_id          uuid NOT NULL REFERENCES opd(id) ON DELETE CASCADE,
  scope_type      varchar(20) NOT NULL CHECK (scope_type IN ('unit','kecamatan')),
  scope_key       text NOT NULL,
  scope_label     text NOT NULL,
  status          varchar(20) NOT NULL DEFAULT 'draf'
                  CHECK (status IN ('draf','dikirim','revisi','verifikasi_dinas')),
  submitted_by    uuid REFERENCES users(id),
  submitted_at    timestamptz,
  verified_by     uuid REFERENCES users(id),
  verified_at     timestamptz,
  catatan         text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (planning_year_id, opd_id, scope_type, scope_key)
);

CREATE INDEX IF NOT EXISTS idx_submission_year ON planning_submission(planning_year_id);
CREATE INDEX IF NOT EXISTS idx_submission_opd ON planning_submission(opd_id);
CREATE INDEX IF NOT EXISTS idx_submission_status ON planning_submission(status);
CREATE INDEX IF NOT EXISTS idx_submission_user ON planning_submission(submitted_by);

-- 4. View v_unit_kecamatan: memetakan unit SD tanpa suffix KEC. ke kecamatan
--    berdasarkan unit SD yang punya suffix KEC. yang sama (nama dasar mirip).
CREATE OR REPLACE VIEW v_unit_kecamatan AS
SELECT p.id AS unit_id, p.opd_id,
       upper(trim(split_part(s.nama, 'KEC.', 2))) AS kecamatan,
       'suffix' AS source
FROM unit p
JOIN unit s ON s.opd_id = p.opd_id
  AND upper(regexp_replace(s.nama, '\s+KEC\..*$', '')) =
      upper(regexp_replace(p.nama, '\s+KEC\..*$', ''))
  AND s.nama ILIKE '%KEC.%'
WHERE p.nama ILIKE 'SD%' AND p.nama NOT ILIKE '%KEC.%'
UNION ALL
SELECT p.id, p.opd_id, 'LAINNYA', 'fallback'
FROM unit p
WHERE p.nama ILIKE 'SD%' AND p.nama NOT ILIKE '%KEC.%'
  AND NOT EXISTS (
    SELECT 1 FROM unit s
    WHERE s.opd_id = p.opd_id
      AND upper(regexp_replace(s.nama, '\s+KEC\..*$', '')) =
          upper(regexp_replace(p.nama, '\s+KEC\..*$', ''))
      AND s.nama ILIKE '%KEC.%'
  );

-- 5. Audit log untuk usulan (opsional, pakai tabel audit_log existing)
-- Tidak perlu tabel baru, akan pakai audit_log yang sudah ada.