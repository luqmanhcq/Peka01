-- v3.6: nama ASN lengkap beserta gelar (sumber: snapshot Simegilan november-2026.xlsx)
-- Kolom lama `asn.nama` sudah terpakai untuk matching, jadi gelar disimpan terpisah.
ALTER TABLE asn ADD COLUMN IF NOT EXISTS nama_lengkap text;
CREATE INDEX IF NOT EXISTS idx_asn_nama_lengkap ON asn (nip) WHERE nama_lengkap IS NOT NULL;
