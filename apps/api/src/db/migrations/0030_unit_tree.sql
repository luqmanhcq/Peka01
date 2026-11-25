-- v3.0: Peta struktur organisasi untuk bagan perencanaan.
-- Aman dijalankan berulang (idempotent). Tidak mengubah tabel unit / jabatan_satuan.

CREATE TABLE IF NOT EXISTS unit_tree (
  unit_id         uuid PRIMARY KEY REFERENCES unit(id) ON DELETE CASCADE,
  opd_id          uuid NOT NULL REFERENCES opd(id) ON DELETE CASCADE,
  simeg_unor_id   text,
  parent_unit_id  uuid REFERENCES unit(id) ON DELETE SET NULL,
  depth           smallint NOT NULL DEFAULT 0,
  source          varchar(20) NOT NULL DEFAULT 'auto',
  confidence      numeric(3,2) NOT NULL DEFAULT 0,
  unor_source     varchar(20),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_unit_tree_opd ON unit_tree(opd_id);
CREATE INDEX IF NOT EXISTS idx_unit_tree_parent ON unit_tree(parent_unit_id);
CREATE INDEX IF NOT EXISTS idx_unit_tree_unor ON unit_tree(simeg_unor_id);

COMMENT ON TABLE unit_tree IS 'Peta induk & unor unit untuk bagan organisasi perencanaan (v3.0)';
