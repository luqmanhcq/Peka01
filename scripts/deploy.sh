#!/usr/bin/env bash
# Deploy script untuk aplikasi SIPEKA (API + Web) ke server produksi
# Jalankan di server TUJUAN setelah database direstore
# Usage: ./deploy.sh [repo_url] [branch_or_tag] [install_dir]

set -euo pipefail

REPO_URL="${1:-}"
BRANCH="${2:-main}"
INSTALL_DIR="${3:-/var/www/peka}"

if [[ -z "$REPO_URL" ]]; then
    echo "Usage: $0 <repo_url> [branch_or_tag] [install_dir]"
    echo "Contoh: $0 git@github.com:user/peka.git v3.6-prod /var/www/peka"
    exit 1
fi

echo "=== SIPEKA Application Deploy ==="
echo "Repo: $REPO_URL"
echo "Branch/Tag: $BRANCH"
echo "Install dir: $INSTALL_DIR"
echo "Waktu: $(date)"
echo ""

# Pastikan direktori install ada
sudo mkdir -p "$INSTALL_DIR"
sudo chown -R "$USER:$USER" "$INSTALL_DIR"

# Clone atau update repo
if [[ -d "$INSTALL_DIR/.git" ]]; then
    echo "Repo sudah ada, update..."
    cd "$INSTALL_DIR"
    git fetch --all --tags
    git checkout "$BRANCH"
    git pull origin "$BRANCH"
else
    echo "Clone repo..."
    git clone -b "$BRANCH" "$REPO_URL" "$INSTALL_DIR"
    cd "$INSTALL_DIR"
fi

# Verifikasi tag/commit
echo "Commit: $(git rev-parse --short HEAD) ($(git log -1 --pretty=%s))"

# ===== API =====
echo ""
echo "=== Build API ==="
cd "$INSTALL_DIR/apps/api"

# Cek .env
if [[ ! -f .env ]]; then
    echo "ERROR: .env tidak ditemukan. Copy dari .env.example dan isi kredensial produksi."
    echo "  cp .env.example .env"
    echo "  nano .env"
    exit 1
fi

# Validasi .env minimal
source .env
if [[ -z "${JWT_SECRET:-}" || ${#JWT_SECRET} -lt 32 ]]; then
    echo "ERROR: JWT_SECRET minimal 32 karakter"
    exit 1
fi
if [[ -z "${DB_PASSWORD:-}" ]]; then
    echo "ERROR: DB_PASSWORD tidak diisi"
    exit 1
fi
if [[ -z "${SIMPEG_PASS:-}" ]]; then
    echo "ERROR: SIMPEG_PASS tidak diisi"
    exit 1
fi

echo "Install dependencies..."
npm ci

echo "Build TypeScript..."
npm run build

# Pastikan logs folder ada
mkdir -p logs

# ===== Web =====
echo ""
echo "=== Build Web ==="
cd "$INSTALL_DIR/apps/web"

echo "Install dependencies..."
npm ci

echo "Build production..."
npm run build

# Verifikasi build output
if [[ ! -f dist/index.html ]]; then
    echo "ERROR: Build web gagal - dist/index.html tidak ada"
    exit 1
fi

# Cek base path di index.html
if ! grep -q '/peka/' dist/index.html; then
    echo "WARNING: Base path /peka/ tidak ditemukan di index.html"
    echo "Pastikan vite.config.ts sudah: base: '/peka/'"
fi

# ===== PM2 =====
echo ""
echo "=== Setup PM2 ==="
cd "$INSTALL_DIR"

# Start API
if pm2 list | grep -q 'api'; then
    echo "Restart API..."
    pm2 restart apps/api/ecosystem.config.js
else
    echo "Start API..."
    pm2 start apps/api/ecosystem.config.js
fi

pm2 save
pm2 startup 2>/dev/null | tail -1 | grep -v '^$' | bash 2>/dev/null || true

echo ""
echo "=== Deploy selesai ==="
echo "API: http://127.0.0.1:3000/api"
echo "Web: $INSTALL_DIR/apps/web/dist"
echo ""
echo "Langkah selanjutnya:"
echo "1. Konfigurasi Nginx (lihat scripts/nginx-peka.conf)"
echo "2. Reload Nginx: sudo nginx -t && sudo systemctl reload nginx"
echo "3. Test: curl http://127.0.0.1:3000/api/health"
echo "4. Test web: https://simegilan.lamongankab.go.id/peka/"
echo ""
echo "PM2 status:"
pm2 status