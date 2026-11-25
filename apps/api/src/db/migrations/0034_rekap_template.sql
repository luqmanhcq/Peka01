-- v3.6: Daftar baris sheet REKAP sesuai template "3. Dokumen Perencanaan Kebutuhan ASN Tahun 2026".
-- 76 baris (template baris 9-84). ID OPD/unit disimpan eksplisit agar tidak bergantung pada
-- pencocokan nama saat runtime (ada OPD yang berganti nama / typo di template).
-- scope: opd   -> agregasi seluruh slot OPD
--        unit  -> agregasi slot pada unit tersebut
--        none  -> baris template tanpa padanan data (nol)
-- include_orphan -> untuk "SEKRETARIS DAERAH": menampung slot unit Sekretariat Daerah
--                   yang tidak tercantum sebagai baris tersendiri di template.

CREATE TABLE IF NOT EXISTS rekap_template_row (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  urutan          int NOT NULL UNIQUE,
  label           text NOT NULL,
  scope           text NOT NULL CHECK (scope IN ('opd','unit','none')),
  opd_id          uuid REFERENCES opd(id),
  unit_id         uuid REFERENCES unit(id),
  include_orphan  boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE rekap_template_row IS
  'Baris REKAP sesuai template Excel (v3.6), dipakai admin; operator memakai mode detail per unit.';

DELETE FROM rekap_template_row;

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (1, 'STAF AHLI BIDANG EKONOMI, PEMBANGUNAN DAN KEUANGAN', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', '4623b7ae-9a9f-4dcf-b2cd-76d9b9c85afe', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (2, 'STAF AHLI BIDANG KEMASYARAKATAN DAN SUMBER DAYA MANUSIA', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', '450cfb8b-696b-4015-9e8b-e0cceed7571e', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (3, 'STAF AHLI BIDANG PEMERINTAHAN, HUKUM DAN POLITIK', 'none', NULL, NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (4, 'SEKRETARIS DAERAH', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', '76e0514a-3857-49c8-b677-5482deb0b199', true);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (5, 'ASISTEN PEMERINTAHAN DAN KESEJAHTERAAN RAKYAT', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', '4a2339e7-1768-45b4-a966-cc71e0371d7c', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (6, 'BAGIAN TATA PEMERINTAHAN', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', 'ccf7a3db-5746-4c30-8843-d84318ae6bb4', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (7, 'BAGIAN KESEJAHTERAAN RAKYAT', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', 'dad809c9-7426-4425-b061-9b08e0c2ad7e', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (8, 'BAGIAN HUKUM', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', 'f1af184d-54f6-45f5-9dd7-92e4cb7fce5a', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (9, 'ASISTEN PEREKONOMIAN DAN PEMBANGUNAN', 'none', NULL, NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (10, 'BAGIAN PEREKONOMIAN', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', '2f7eb2a5-1c24-4654-a73b-98b8f6eeca7d', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (11, 'BAGIAN ADMINISTRASI PEMBANGUNAN', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', '913236fd-d99e-4b40-97a7-31296d409e5b', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (12, 'BAGIAN PENGADAAN BARANG DAN JASA', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', '3d1d086d-87c1-4dde-973f-afd5145a158b', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (13, 'ASISTEN ADMINISTRASI UMUM', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', 'bc62b6f2-4a79-4318-b408-75e6bc35515e', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (14, 'BAGIAN UMUM', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', '5d1fdf24-bfff-4600-be34-e2d398150c4a', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (15, 'BAGIAN ORGANISASI', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', '3aedbd3f-080c-46bb-a364-5a68b5332b0c', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (16, 'BAGIAN PERENCANAAN DAN KEUANGAN', 'unit', '18f454c4-7018-4055-a28d-c9c93630f85c', '15c11f26-7509-4853-8e98-d4f9a47fd431', false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (17, 'BADAN KEPEGAWAIAN DAN PENGEMBANGAN SUMBER DAYA MANUSIA', 'opd', '413e8d1f-84c2-4bfa-9536-78b3053f7b3d', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (18, 'BADAN KESATUAN BANGSA DAN POLITIK', 'opd', '19ea82ed-d682-4216-8e1d-e6ad0a89e4d1', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (19, 'BADAN PENANGGULANGAN BENCANA DAERAH', 'opd', 'a18925bc-2d25-453b-ae52-05f5737f7336', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (20, 'BADAN PENDAPATAN DAERAH', 'opd', '8eb66572-5cae-4097-bc36-c9c5c77a0e56', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (21, 'BADAN PENGELOLAAN KEUANGAN DAN ASET DAERAH', 'opd', '090e19aa-8014-4471-9d36-6a9cfdeaefea', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (22, 'BADAN PERENCANAAN PEMBANGUNAN, RISET DAN INOVASI DAERAH', 'opd', '852f1f80-35df-495b-8e45-5b7a9e93c3eb', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (23, 'DINAS BINA MARGA, CIPTA KARYA DAN TATA RUANG', 'opd', 'd3190d8f-e6e9-41d0-accc-83d09a83d5ab', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (24, 'DINAS KEARSIPAN DAN PERPUSTAKAAN DAERAH', 'opd', '05244e31-9b72-4ee7-a1d2-92cd24b3889d', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (25, 'DINAS KEBUDAYAAN, PEMUDA DAN OLAHRAGA DAN PARIWISATA', 'opd', 'e51f8111-bf75-443b-a6d6-7c65fcd87310', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (26, 'DINAS KEPENDUDUKAN DAN PENCATATAN SIPIL', 'opd', '39c169b3-24ca-456c-a3d7-868614044207', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (27, 'DINAS KESEHATAN', 'opd', 'a55069be-d48d-42ad-aae4-c742c20d461a', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (28, 'DINAS KETAHANAN PANGAN DAN PERTANIAN', 'opd', '9f018b0d-6879-4410-a427-36f12b622db0', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (29, 'DINAS KOMUNIKASI DAN INFORMASI', 'opd', 'e97c7fe0-a6ab-4da1-b901-2ef951f6a488', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (30, 'DINAS KOPERASI, PERINDUSTRIAN DAN PERDAGANGAN', 'opd', '56bc43a4-0548-4ac8-92aa-731cddbdb971', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (31, 'DINAS LINGKUNGAN HIDUP', 'opd', '54a75000-6b48-4284-b76b-e352060856e4', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (32, 'DINAS PEMBERDAYAAN MASYARAKAT DAN DESA', 'opd', '7a2ca298-9b59-487d-b07e-42cfd5cff6fd', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (33, 'DINAS PEMBERDAYAAN PEREMPUAN, PERLINDUNGAN ANAK DAN KELUARGA BERENCANA', 'opd', 'f34f841d-ea6a-4d65-a33c-f8b47bb59c11', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (34, 'DINAS PENANAMAN MODAL DAN PELAYANAN TERPADU SATU PINTU', 'opd', '5ce61412-522f-4ce8-8aca-70f275763588', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (35, 'DINAS PENDIDIKAN', 'opd', '0e64c13a-82bf-43c4-83ec-b904af35efb9', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (36, 'DINAS PERHUBUNGAN', 'opd', '5cb562cb-e6fa-4b47-a515-42d16c41470d', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (37, 'DINAS PERIKANAN', 'opd', '340d9084-ef61-4e32-b691-77c8ac1e1241', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (38, 'DINAS PERUMAHAN DAN KAWASAN PERMUKIMAN', 'opd', '81de757b-bfea-4b53-b038-80e4f872c1a8', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (39, 'DINAS PETERNAKAN DAN KESEHATAN HEWAN', 'opd', '8c30864f-2922-47ae-8fc5-437ec460b277', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (40, 'DINAS SOSIAL', 'opd', 'cf628f3d-85df-4dd5-989e-a9a0ff63850e', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (41, 'DINAS SUMBER DAYA AIR DAN BINA KONSTRUKSI', 'opd', '3c73fe22-d0e5-4c71-a12e-117056a5ba50', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (42, 'DINAS TENAGA KERJA', 'opd', '801d11b9-0833-4475-bbce-357d32517ce0', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (43, 'INSPEKTORAT', 'opd', 'fe69f94d-de6f-4bcd-b227-8d3e30d74e18', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (44, 'RSUD dr. SOEGIRI', 'opd', '62f9c316-fea2-485f-9d66-6f6ea42e3ae8', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (45, 'RSUD NGIMBANG', 'opd', '27ee16d2-f99b-434b-be48-3632a90552ca', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (46, 'RSUD KARANGKEMBANG', 'opd', 'e81ac4d0-3082-40d9-b932-7b954d25336f', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (47, 'RSUD KI AGENG BRONDONG', 'opd', '048c16a4-ff0d-472c-9826-587aed189b9e', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (48, 'SATUAN POLISI PAMONG PRAJA', 'opd', '58b08af0-9d12-4af2-8e42-90f71242409d', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (49, 'SEKRETARIAT DPRD', 'opd', '716b7019-f0ba-45dd-9bbf-4d908b53a955', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (50, 'KECAMATAN BABAT', 'opd', '3400c9e1-e15a-44cb-9cc6-ce75383c863f', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (51, 'KECAMATAN BLULUK', 'opd', 'ede46aae-0be4-4334-bbff-afb11a9ade56', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (52, 'KECAMATAN BRONDONG', 'opd', '41268636-b0b7-4aa6-a89e-e1418a53c819', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (53, 'KECAMATAN DEKET', 'opd', 'fdd33564-f5c2-40d6-94fa-c28564048435', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (54, 'KECAMATAN GLAGAH', 'opd', '01237b03-f59c-4501-97d4-250696719015', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (55, 'KECAMATAN KALITENGAH', 'opd', 'a7f50aeb-ffcc-47b3-a1a8-9d582a37537f', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (56, 'KECAMATAN KARANGBINANGUN', 'opd', '28677e5f-6f90-4134-8ccf-1d17fcc24ee7', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (57, 'KECAMATAN KARANGGENENG', 'opd', '6d9db78d-81cc-4757-8b0f-a41d6c0e84e2', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (58, 'KECAMATAN KEDUNGPRING', 'opd', 'c5e4fafd-0b13-47c3-9640-ce329b197c98', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (59, 'KECAMATAN KEMBANGBAHU', 'opd', 'c01974bc-041a-45ca-80dd-6913eab36333', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (60, 'KECAMATAN LAMONGAN', 'opd', '0f83759d-e085-469a-8a02-e6b369281ef9', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (61, 'KECAMATAN LAREN', 'opd', '4e58836c-56f9-435d-ace1-1cc3b31514e8', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (62, 'KECAMATAN MADURAN', 'opd', 'bc98026a-80bc-4841-958d-cb3d2350358d', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (63, 'KECAMATAN MANTUP', 'opd', '62305f83-8879-4ed1-8e53-cf0c08a67cd0', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (64, 'KECAMATAN MODO', 'opd', '4f065678-aa98-4812-907a-5648e9c6500b', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (65, 'KECAMATAN NGIMBANG', 'opd', '744cbb68-f96c-4e4d-a535-9ec3a5166420', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (66, 'KECAMATAN PACIRAN', 'opd', 'b636bcf6-62eb-42cd-aad4-1fc14927acfd', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (67, 'KECAMATAN PUCUK', 'opd', '28bc8130-d0f2-49ac-b9d6-54ffe7e78f98', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (68, 'KECAMATAN SAMBENG', 'opd', '7cae72ff-b52c-4887-89f7-a9d5593ab247', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (69, 'KECAMATAN SARIREJO', 'opd', 'b3b2cead-776f-4a5d-b529-8434ae0be6a3', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (70, 'KECAMATAN SEKARAN', 'opd', 'e4a232bc-cedd-424d-9217-fc9ec0b1a263', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (71, 'KECAMATAN SOLOKURO', 'opd', '8e2a02cb-f0b1-4296-8393-5296db0dc83a', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (72, 'KECAMATAN SUGIO', 'opd', '5c58918a-3a51-4d67-92e1-3815071ddd20', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (73, 'KECAMATAN SUKODADI', 'opd', '851fcb0e-d465-48ce-912b-13b92d19280d', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (74, 'KECAMATAN SUKORAME', 'opd', '4bf09687-4717-43c9-abc0-e818771d5e9c', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (75, 'KECAMATAN TIKUNG', 'opd', 'e506572f-09a9-43da-82d4-224551c253d3', NULL, false);

INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (76, 'KECAMATAN TURI', 'opd', '1b69d36d-72b0-4a94-a5ac-9aa9c8b64439', NULL, false);

-- Di luar template: 5 slot PEMIMPIN DAERAH (Bupati/Wakil/Staf Ahli) tidak tercantum
-- di sheet REKAP template. Tetap dimasukkan sebagai baris tambahan agar tidak hilang.
INSERT INTO rekap_template_row (urutan,label,scope,opd_id,unit_id,include_orphan) VALUES
  (77, 'PEMIMPIN DAERAH (BUPATI / WAKIL / STAF AHLI)', 'opd', (SELECT id FROM opd WHERE nama='KABUPATEN LAMONGAN'), NULL, false);
