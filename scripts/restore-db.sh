#!/usr/bin/env bash
# Restore script untuk database SIPEKA
# Jalankan di server TUJUAN setelah copy dump dari server sumber
# Usage: ./restore-db.sh <dump_file> [db_name] [app_user] [app_password]

set -euo pipefail

DUMP_FILE="${1:-}"
DB_NAME="${2:-sipeka}"
APP_USER="${3:-peka}"
APP_PASSWORD="${4:-}"

if [[ -z "$DUMP_FILE" ]]; then
    echo "Usage: $0 <dump_file> [db_name] [app_user] [app_password]"
    echo "Contoh: $0 sipeka_final_20261216_143000.dump sipeka peka 'password_kuat'"
    exit 1
fi

if [[ ! -f "$DUMP_FILE" ]]; then
    echo "ERROR: File dump tidak ditemukan: $DUMP_FILE"
    exit 1
fi

if [[ -z "$APP_PASSWORD" ]]; then
    echo "ERROR: Password untuk user aplikasi ($APP_USER) wajib diisi"
    exit 1
fi

# Verifikasi checksum jika ada
if [[ -f "$DUMP_FILE.sha256" ]]; then
    echo "Memverifikasi checksum..."
    sha256sum -c "$DUMP_FILE.sha256" || {
        echo "ERROR: Checksum tidak cocok!"
        exit 1
    }
    echo "Checksum OK"
fi

echo "=== SIPEKA Database Restore ==="
echo "Dump file: $DUMP_FILE"
echo "Database: $DB_NAME"
echo "App user: $APP_USER"
echo "Waktu: $(date)"
echo ""

# Cek PostgreSQL versi (harus >= 18)
PG_VERSION=$(psql -U postgres -At -c "SHOW server_version_num;")
if [[ "$PG_VERSION" -lt 180000 ]]; then
    echo "WARNING: PostgreSQL versi $PG_VERSION (< 18). Dump dari PG 18 mungkin tidak bisa restore."
    echo "Pastikan PostgreSQL 18+ terpasang (dari repo PGDG)."
    read -p "Lanjutkan tetap? (y/N): " -n 1 -r
    echo
    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        exit 1
    fi
fi

# Buat role aplikasi (bukan superuser)
echo "Membuat role $APP_USER..."
sudo -u postgres psql -c "CREATE ROLE $APP_USER WITH LOGIN PASSWORD '$APP_PASSWORD';" 2>/dev/null || {
    echo "Role $APP_USER sudah ada, update password..."
    sudo -u postgres psql -c "ALTER ROLE $APP_USER WITH PASSWORD '$APP_PASSWORD';"
}

# Buat database milik role aplikasi
echo "Membuat database $DB_NAME milik $APP_USER..."
sudo -u postgres psql -c "CREATE DATABASE $DB_NAME OWNER $APP_USER;" 2>/dev/null || {
    echo "Database $DB_NAME sudah ada, akan di-drop dan recreate..."
    sudo -u postgres psql -c "DROP DATABASE $DB_NAME;"
    sudo -u postgres psql -c "CREATE DATABASE $DB_NAME OWNER $APP_USER;"
}

# Restore sebagai postgres (superuser) karena ekstensi uuid-ossp butuh privilege
echo "Restore database (sebagai postgres)..."
sudo -u postgres pg_restore -U postgres -d "$DB_NAME" "$DUMP_FILE"

# Pindahkan kepemilikan semua objek ke role aplikasi
echo "Memindahkan kepemilikan objek ke $APP_USER..."
sudo -u postgres psql -d "$DB_NAME" -c "
    ALTER SCHEMA public OWNER TO $APP_USER;
    REASSIGN OWNED BY postgres TO $APP_USER;
    GRANT ALL ON SCHEMA public TO $APP_USER;
    GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO $APP_USER;
    GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO $APP_USER;
    GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO $APP_USER;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO $APP_USER;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO $APP_USER;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO $APP_USER;
"

# Verifikasi restore
echo ""
echo "=== Verifikasi Restore ==="
sudo -u postgres psql -d "$DB_NAME" -c "
    SELECT 'Extensions' AS check, string_agg(extname, ', ') AS val FROM pg_extension
    UNION ALL
    SELECT 'Views', string_agg(viewname, ', ') FROM pg_views WHERE schemaname='public'
    UNION ALL
    SELECT 'Tables', count(*)::text FROM information_schema.tables WHERE table_schema='public'
    UNION ALL
    SELECT 'Indexes', count(*)::text FROM pg_indexes WHERE schemaname='public'
    UNION ALL
    SELECT 'Functions', count(*)::text FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE nspname='public';
"

# Cek view penting
echo ""
echo "=== View penting ==="
sudo -u postgres psql -d "$DB_NAME" -c "
    SELECT viewname FROM pg_views WHERE schemaname='public' AND viewname IN ('js_bezetting', 'mapping_health', 'v_unit_kecamatan');
"

# Cek row count tabel kunci
echo ""
echo "=== Row count tabel kunci ==="
sudo -u postgres psql -d "$DB_NAME" -c "
    SELECT relname, n_live_tup
    FROM pg_stat_user_tables
    WHERE relname IN ('asn', 'jabatan_satuan', 'unit', 'unit_tree', 'organigram_node', 
                       'simeg_map', 'jabatan_siasn', 'jabatan', 'users', 'planning_year',
                       'planning_submission', 'planning_doc_archive', 'simpeg_sync_queue', 'simpeg_result')
    ORDER BY relname;
"

# ANALYZE
echo ""
echo "Menjalankan ANALYZE..."
sudo -u postgres psql -d "$DB_NAME" -c "ANALYZE;"

echo ""
echo "=== Restore selesai ==="
echo "Database $DB_NAME siap dipakai oleh user $APP_USER"
echo "Test koneksi: psql -U $APP_USER -h 127.0.0.1 -d $DB_NAME -c 'SELECT 1;'"