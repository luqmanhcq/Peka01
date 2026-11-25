-- v3.4: Urutan pengelompokan jabatan yang diatur admin (drag / naik-turun).
-- Disimpan terpisah dari jabatan_satuan.urut_grup (urutan asli Excel tetap utuh
-- sebagai fallback untuk grup yang belum pernah diatur).
-- Berlaku per OPD dan shared lintas tahun karena jabatan_satuan adalah master data.

CREATE TABLE IF NOT EXISTS planning_group_order (
  opd_id     uuid NOT NULL REFERENCES opd(id) ON DELETE CASCADE,
  group_key  text NOT NULL,              -- COALESCE(grup_unit_id, unit_id)::text
  group_nama text,                       -- label grup (grup_unor_nama)
  urutan     int NOT NULL,
  updated_by uuid,                       -- user.id (audit, tanpa FK agar tidak mengikat)
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (opd_id, group_key)
);

CREATE INDEX IF NOT EXISTS idx_group_order_opd_urutan
  ON planning_group_order (opd_id, urutan);

COMMENT ON TABLE planning_group_order IS
  'Urutan grup pengelompokan jabatan per OPD yang diatur admin (v3.4)';

-- Payload /planning/:tahun/detail kini menyertakan groupKey & groupUrutan dan
-- urutannya berubah. Snapshot lama tidak punya field itu → paksa rebuild.
DELETE FROM planning_snapshot;
