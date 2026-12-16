#!/usr/bin/env bash
# Backup script untuk database SIPEKA
# Jalankan di server SUMBER sebelum cutover
# Usage: ./backup-db.sh [output_dir]

set -euo pipefail

OUTPUT_DIR="${1:-/tmp/peka-backup-$(date +%Y%m%d-%H%M%S)}"
mkdir -p "$OUTPUT_DIR"

echo "=== SIPEKA Database Backup ==="
echo "Output: $OUTPUT_DIR"
echo "Waktu: $(date)"

# Cek koneksi DB
if ! PGPASSWORD="${DB_PASSWORD:-Bismillah29}" pg_isready -h 127.0.0.1 -p 5432 -U postgres -d sipeka; then
    echo "ERROR: Tidak bisa konek ke database sipeka"
    exit 1
fi

# Dump database penuh (custom format, compressed)
DUMP_FILE="$OUTPUT_DIR/sipeka_final_$(date +%Y%m%d_%H%M%S).dump"
echo "Membuat dump: $DUMP_FILE"
PGPASSWORD="${DB_PASSWORD:-Bismillah29}" pg_dump -U postgres -h 127.0.0.1 -Fc -f "$DUMP_FILE" sipeka

# Checksum
SHA256_FILE="$DUMP_FILE.sha256"
sha256sum "$DUMP_FILE" > "$SHA256_FILE"
echo "Checksum: $(cat "$SHA256_FILE")"

# Info database untuk verifikasi
INFO_FILE="$OUTPUT_DIR/db-info-$(date +%Y%m%d_%H%M%S).txt"
{
    echo "=== Database Info ==="
    echo "Waktu dump: $(date)"
    echo "Versi PG: $(PGPASSWORD="${DB_PASSWORD:-Bismillah29}" psql -U postgres -h 127.0.0.1 -d sipeka -At -c 'select version()')"
    echo "Ukuran DB: $(PGPASSWORD="${DB_PASSWORD:-Bismillah29}" psql -U postgres -h 127.0.0.1 -d sipeka -At -c "select pg_size_pretty(pg_database_size('sipeka'))")"
    echo ""
    echo "=== Extensions ==="
    PGPASSWORD="${DB_PASSWORD:-Bismillah29}" psql -U postgres -h 127.0.0.1 -d sipeka -At -c "select extname from pg_extension;"
    echo ""
    echo "=== Views ==="
    PGPASSWORD="${DB_PASSWORD:-Bismillah29}" psql -U postgres -h 127.0.0.1 -d sipeka -At -c "\dv"
    echo ""
    echo "=== Table row counts ==="
    PGPASSWORD="${DB_PASSWORD:-Bismillah29}" psql -U postgres -h 127.0.0.1 -d sipeka -At -c "
        select relname, 
               (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', schemaname, relname), false, true, '')))[1]::text::int as rows
        from pg_stat_user_tables 
        order by rows desc;"
    echo ""
    echo "=== Index count ==="
    PGPASSWORD="${DB_PASSWORD:-Bismillah29}" psql -U postgres -h 127.0.0.1 -d sipeka -At -c "select count(*) from pg_indexes where schemaname='public';"
    echo ""
    echo "=== Function count ==="
    PGPASSWORD="${DB_PASSWORD:-Bismillah29}" psql -U postgres -h 127.0.0.1 -d sipeka -At -c "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where nspname='public';"
} > "$INFO_FILE"

echo "Info database disimpan: $INFO_FILE"
echo ""
echo "=== Backup selesai ==="
echo "File dump: $DUMP_FILE"
echo "Checksum: $SHA256_FILE"
echo "Info: $INFO_FILE"
echo ""
echo "Salin folder $OUTPUT_DIR ke server tujuan via scp/rsync."