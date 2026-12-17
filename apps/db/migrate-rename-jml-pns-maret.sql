-- ============================================================================
-- Rename jml_pns_maret -> jml_asn di tabel profil_daerah
-- Run: psql -h 127.0.0.1 -U postgres -d sipeka -f migrate-rename-jml-pns-maret.sql
-- ============================================================================

-- 1. Rename column
ALTER TABLE profil_daerah RENAME COLUMN jml_pns_maret TO jml_asn;

-- 2. Update comment
COMMENT ON COLUMN profil_daerah.jml_asn IS 'Jumlah ASN (PNS + CPNS + PPPK)';

-- 3. Verifikasi
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_name = 'profil_daerah'
ORDER BY ordinal_position;