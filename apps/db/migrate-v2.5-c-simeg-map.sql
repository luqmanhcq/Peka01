-- SIPEKA v2.5-C: Cross-mapping Sipeka <-> Simegilan + Pohon UNOR
-- Run: psql -h 127.0.0.1 -U postgres -d sipeka -f migrate-v2.5-c-simeg-map.sql

-- 1. Tabel simeg_map (ID-mapping, 4 jenis)
CREATE TABLE IF NOT EXISTS simeg_map (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind         text NOT NULL CHECK (kind IN ('jabatan','unor','unorinduk','parent-unit')),
    simeg_id     text NOT NULL,             -- hex panjang / uuid -> text
    sipeka_id    uuid NOT NULL,             -- jabatan.id / unit.id / opd.id
    nama         text,                     -- snapshot nama (audit)
    sumber       text NOT NULL DEFAULT 'manual' CHECK (sumber IN ('manual','auto','import','fuzzy')),
    review       boolean NOT NULL DEFAULT false,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_simeg_map_kind_simeg ON simeg_map(kind, simeg_id);
CREATE INDEX IF NOT EXISTS idx_simeg_map_sipeka ON simeg_map(sipeka_id);
CREATE INDEX IF NOT EXISTS idx_simeg_map_kind_review ON simeg_map(kind, review);

-- 2. Tabel simeg_unor (pohon UNOR Simegilan dari export_tree_unor.xlsx)
CREATE TABLE IF NOT EXISTS simeg_unor (
    unor_id        text PRIMARY KEY,
    nama_unor      text NOT NULL,
    nama_unor_induk text,
    nama_atasan    text,
    pemimpin_nama  text,
    pemimpin_nip   text,
    pemimpin_jabatan text,
    level          text,   -- 'opd' | 'unit' | 'sub' (diisi saat build)
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_simeg_unor_nama ON simeg_unor(upper(nama_unor));
CREATE INDEX IF NOT EXISTS idx_simeg_unor_induk ON simeg_unor(upper(nama_unor_induk));

-- 3. Tabel simeg_unor_parent (jembatan parent UNOR, dari nama induk)
CREATE TABLE IF NOT EXISTS simeg_unor_parent (
    unor_id         text NOT NULL,
    parent_unor_id  text,
    confidence      int NOT NULL DEFAULT 0,
    PRIMARY KEY (unor_id, parent_unor_id)
);

-- 4. Kolom audit di asn
ALTER TABLE asn ADD COLUMN IF NOT EXISTS simeg_jabatan_id   text;
ALTER TABLE asn ADD COLUMN IF NOT EXISTS simeg_unor_id      text;
ALTER TABLE asn ADD COLUMN IF NOT EXISTS simeg_unorinduk_id text;

-- 5. Index support resolve cepat
CREATE INDEX IF NOT EXISTS idx_asn_simeg_unorinduk ON asn(simeg_unorinduk_id);
CREATE INDEX IF NOT EXISTS idx_asn_simeg_unor ON asn(simeg_unor_id);
