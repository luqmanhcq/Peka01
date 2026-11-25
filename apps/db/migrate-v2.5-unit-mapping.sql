-- ============================================================================
-- migrate-v2.5-unit-mapping.sql
-- v2.5: Mapping bezetting per unit (UNOR/UNOR induk) + hasil sinkron per NIP
-- ============================================================================

BEGIN;

-- 19.3.1 Kolom audit unit-aware di `asn`
ALTER TABLE asn
  ADD COLUMN IF NOT EXISTS match_unit varchar(12) DEFAULT 'exact',
  ADD COLUMN IF NOT EXISTS unit_id    uuid;

-- 19.3.2 Prioritas unit-aware di `simpeg_sync_queue`
ALTER TABLE simpeg_sync_queue
  ADD COLUMN IF NOT EXISTS scope varchar(20) DEFAULT 'nip';

-- 19.3.3 Tabel hasil per NIP (denormalisasi, untuk panel UI)
CREATE TABLE IF NOT EXISTS simpeg_result (
  nip             varchar(18) PRIMARY KEY,
  status          varchar(20) NOT NULL,
  nama            text,
  last_error      text,
  last_synced_at  timestamptz,
  opd_id          uuid,
  unit_id         uuid,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_simpeg_result_status ON simpeg_result(status);
CREATE INDEX IF NOT EXISTS idx_simpeg_result_opd    ON simpeg_result(opd_id);

COMMIT;

SELECT 'asn' t, column_name FROM information_schema.columns
  WHERE table_name='asn' AND column_name IN ('match_unit','unit_id');
SELECT 'queue' t, column_name FROM information_schema.columns
  WHERE table_name='simpeg_sync_queue' AND column_name='scope';
SELECT 'result' t, count(*) cols FROM information_schema.columns
  WHERE table_name='simpeg_result';
