#!/usr/bin/env bash
# Setup server target untuk SIPEKA
# Jalankan sebagai user dengan sudo access (bukan root)
# Ubuntu 24.04 LTS

set -euo pipefail

echo "=== Setup Server SIPEKA ==="
echo "Ubuntu 24.04 + PostgreSQL 18 + Node.js 24 + PM2 + Nginx"
echo ""

# Update sistem
echo "Update package list..."
sudo apt update && sudo apt upgrade -y

# Install dependencies dasar
echo "Install dependencies dasar..."
sudo apt install -y curl wget git gnupg2 ca-certificates lsb-release build-essential

# ============================
# PostgreSQL 18 (dari PGDG - wajib karena dump dari PG 18)
# ============================
echo ""
echo "=== Install PostgreSQL 18 ==="
# Tambah repo PGDG
sudo install -d /usr/share/postgresql-common/pgdg
sudo curl -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc --fail https://www.postgresql.org/media/keys/ACCC4CF8.asc
sudo sh -c 'echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" > /etc/apt/sources.list.d/pgdg.list'
sudo apt update
sudo apt install -y postgresql-18 postgresql-client-18 postgresql-contrib-18

# Konfigurasi PostgreSQL
echo "Konfigurasi PostgreSQL..."
sudo systemctl enable postgresql
sudo systemctl start postgresql

# Hanya listen localhost, auth scram-sha-256
sudo sed -i "s/^#listen_addresses = 'localhost'/listen_addresses = '127.0.0.1'/" /etc/postgresql/18/main/postgresql.conf
sudo sed -i "s/^#password_encryption = scram-sha-256/password_encryption = scram-sha-256/" /etc/postgresql/18/main/postgresql.conf
sudo systemctl restart postgresql

echo "PostgreSQL versi: $(sudo -u postgres psql -c 'SELECT version();' | head -3 | tail -1)"

# ============================
# Node.js 24 via nvm
# ============================
echo ""
echo "=== Install Node.js 24 via nvm ==="
export NVM_DIR="$HOME/.nvm"
if [[ ! -d "$NVM_DIR" ]]; then
    curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.0/install.sh | bash
fi
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
nvm install 24
nvm use 24
nvm alias default 24
echo "Node: $(node --version)"
echo "NPM: $(npm --version)"

# ============================
# PM2
# ============================
echo ""
echo "=== Install PM2 ==="
npm install -g pm2
pm2 completion install 2>/dev/null || true

# ============================
# Nginx
# ============================
echo ""
echo "=== Install Nginx ==="
sudo apt install -y nginx
sudo systemctl enable nginx
sudo systemctl start nginx

# ============================
# Certbot (untuk HTTPS)
# ============================
echo ""
echo "=== Install Certbot ==="
sudo apt install -y certbot python3-certbot-nginx

# ============================
# Firewall (UFW) - hanya 22, 80, 443
# ============================
echo ""
echo "=== Konfigurasi Firewall ==="
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
# JANGAN buka 3000 (API) atau 5432 (Postgres) ke publik
echo "y" | sudo ufw enable 2>/dev/null || sudo ufw --force enable

# ============================
# Swap (jika RAM < 4GB, build Vite butuh memori)
# ============================
TOTAL_MEM_KB=$(grep MemTotal /proc/meminfo | awk '{print $2}')
if [[ $TOTAL_MEM_KB -lt 4000000 ]]; then
    echo ""
    echo "RAM < 4GB terdeteksi, membuat swap 2GB..."
    if ! swapon --show | grep -q '^/swapfile'; then
        sudo fallocate -l 2G /swapfile
        sudo chmod 600 /swapfile
        sudo mkswap /swapfile
        sudo swapon /swapfile
        echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
    fi
fi

# ============================
# Direkotri aplikasi
# ============================
echo ""
echo "=== Siapkan direktori aplikasi ==="
sudo mkdir -p /var/www/peka
sudo chown -R "$USER:$USER" /var/www/peka

echo ""
echo "=== Setup server selesai ==="
echo ""
echo "Langkah selanjutnya:"
echo "1. Clone repo: git clone <repo_url> /var/www/peka"
echo "2. Copy .env.example ke .env dan isi kredensial produksi"
echo "3. Restore database: ./scripts/restore-db.sh <dump_file> sipeka peka 'password_kuat'"
echo "4. Deploy aplikasi: ./scripts/deploy.sh <repo_url> <tag> /var/www/peka"
echo "5. Tambah config Nginx dari scripts/nginx-peka.conf ke server block Simegilan"
echo "6. sudo nginx -t && sudo systemctl reload nginx"
echo "7. HTTPS: sudo certbot --nginx -d simegilan.lamongankab.go.id"
echo ""
echo "Versi terpasang:"
echo "  PostgreSQL: $(sudo -u postgres psql -c 'SELECT version();' | head -3 | tail -1)"
echo "  Node.js: $(node --version)"
echo "  NPM: $(npm --version)"
echo "  PM2: $(pm2 --version)"
echo "  Nginx: $(nginx -v 2>&1)"