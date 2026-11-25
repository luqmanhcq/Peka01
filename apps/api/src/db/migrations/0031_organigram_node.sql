-- v3.1: Pohon organisasi perencanaan yang dibangun dari excel-to-json.json.
-- Node jabatan struktural memakai JabatanId, node unit memakai UnorId.
-- Aman dijalankan berulang (idempotent).

CREATE TABLE IF NOT EXISTS organigram_node (
  node_key     text PRIMARY KEY,
  opd_id       uuid NOT NULL REFERENCES opd(id) ON DELETE CASCADE,
  node_id      text NOT NULL,
  node_kind    text NOT NULL CHECK (node_kind IN ('root','jabatan','unit')),
  nama         text NOT NULL,
  parent_key   text,
  level        smallint NOT NULL CHECK (level BETWEEN 1 AND 5),
  abk_total    integer NOT NULL DEFAULT 0,
  sort_order   integer NOT NULL DEFAULT 0,
  source       text,
  opd_nama     text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_organigram_opd_level ON organigram_node(opd_id, level);
CREATE INDEX IF NOT EXISTS idx_organigram_parent ON organigram_node(parent_key);
CREATE INDEX IF NOT EXISTS idx_organigram_node_id ON organigram_node(node_id);
CREATE INDEX IF NOT EXISTS idx_organigram_opd_parent ON organigram_node(opd_id, parent_key);

COMMENT ON TABLE organigram_node IS 'Pohon organisasi 5 tingkat hasil rebuild dari excel-to-json.json (v3.1)';
