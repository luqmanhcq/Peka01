-- ============================================================================
-- SIPEKA v3.0: Modul Profil Daerah + Arsip Dokumen Perencanaan (PDF operator)
-- Run: psql -h 127.0.0.1 -U postgres -d sipeka -f migrate-v3.0-profil-dok.sql
--
-- 1. profil_daerah : data profil per tahun perencanaan (admin-only edit).
-- 2. planning_doc_archive : arsip PDF hasil tanda tangan operator per OPD+tahun.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. profil_daerah (1 baris per tahun perencanaan)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS profil_daerah (
    tahun              int NOT NULL UNIQUE,
    nama_daerah        text,
    kondisi_geografis  text,
    luas_daratan       numeric(12,1),   -- Km²
    luas_perairan      numeric(12,1),   -- Km²
    jumlah_kecamatan   int,
    jumlah_kelurahan_desa text,
    pad                text,
    belanja_aparatur   text,
    belanja_publik     text,
    pdrb               text,
    jumlah_penduduk    text,
    jml_kebutuhan      int,
    jml_pns            int,
    jml_cpns           int,
    jml_pppk           int,
    jml_pns_maret      int,
    bup_ta             int,
    updated_by         uuid,
    updated_at         timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tahun)
);

COMMENT ON TABLE profil_daerah IS 'Profil daerah per tahun perencanaan (admin edit)';

-- ----------------------------------------------------------------------------
-- 2. planning_doc_archive (PDF hasil tanda tangan operator per OPD)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS planning_doc_archive (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tahun           int NOT NULL,
    opd_id          uuid NOT NULL,
    file_name       text NOT NULL,
    file_buffer     bytea NOT NULL,
    mime_type       text NOT NULL DEFAULT 'application/pdf',
    size_bytes      int NOT NULL,
    status          text NOT NULL DEFAULT 'ditandatangani',
      -- 'ditandatangani' -> 'diajukan' -> 'diterima'
    keterangan      text,
    uploaded_by     uuid NOT NULL,
    uploaded_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tahun, opd_id, uploaded_at)
);

CREATE INDEX IF NOT EXISTS idx_planning_doc_tahun_opd
  ON planning_doc_archive (tahun, opd_id, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_planning_doc_status
  ON planning_doc_archive (status, tahun);

COMMENT ON TABLE planning_doc_archive IS
  'Arsip PDF hasil tanda tangan operator OPD per tahun perencanaan';

-- ----------------------------------------------------------------------------
-- 3. Backfill: profile dasar utk tahun 2026 (sesuai Excel PROFIL DAERAH)
-- ----------------------------------------------------------------------------
INSERT INTO profil_daerah (tahun, nama_daerah, kondisi_geografis,
    luas_daratan, luas_perairan,
    jumlah_kecamatan, jumlah_kelurahan_desa,
    pad, belanja_aparatur, belanja_publik, pdrb,
    jumlah_penduduk,
    jml_kebutuhan, jml_pns, jml_cpns, jml_pppk, jml_pns_maret, bup_ta)
VALUES
  (2026, 'LAMONGAN', 'Daratan & Kelautan',
   1812.8, 902.4,
   27, '474 (12 Kelurahan dan 462 Desa)',
   '693.064.658.100,00', '1.216.061.376.761,24', '', '100,00',
   '1.367.503 jiwa',
   18080, 14423, 512, 7749, 14423, 403)
ON CONFLICT (tahun) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 4. VERIFIKASI
-- ----------------------------------------------------------------------------
SELECT
  (SELECT count(*) FROM profil_daerah)                          AS profil_rows,
  (SELECT count(*) FROM planning_doc_archive)                   AS doc_rows;
