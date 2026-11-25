-- v3.2: Watermark snapshot harus mendeteksi perubahan ABK/lock/finalize.
-- jabatan_satuan belum punya updated_at; tambahkan + trigger agar watermark
-- GREATEST() ikut berubah saat ABK diedit (baik lewat API maupun langsung di DB).

ALTER TABLE jabatan_satuan ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION set_jabatan_satuan_updated_at()
RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_js_updated_at ON jabatan_satuan;
CREATE TRIGGER trg_js_updated_at
  BEFORE UPDATE ON jabatan_satuan
  FOR EACH ROW EXECUTE FUNCTION set_jabatan_satuan_updated_at();

CREATE INDEX IF NOT EXISTS idx_js_updated_at ON jabatan_satuan(updated_at);
CREATE INDEX IF NOT EXISTS idx_planning_cell_updated ON planning_cell(planning_year_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_unit_tree_opd_depth ON unit_tree(opd_id, depth);
CREATE INDEX IF NOT EXISTS idx_unit_tree_opd_parent ON unit_tree(opd_id, parent_unit_id);
CREATE INDEX IF NOT EXISTS idx_js_opd_urut ON jabatan_satuan(opd_id, urut_grup, no);
CREATE INDEX IF NOT EXISTS idx_asn_js ON asn(jabatan_satuan_id);
