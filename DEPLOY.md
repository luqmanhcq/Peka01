# Deploy PEKA ke Server Live

## 1.GitHub

```bash
cd /var/www/peka
git init
git remote add origin <URL_REPO_PRIVATE>
git add .
git commit -m "Deploy PEKA"
git push -u origin main
```

Yang **tidak** masuk GitHub: `apps/api/.env`, `document/`, `*.dump`, `node_modules/`, `dist/`, log.

## 2. Server

```bash
sudo apt update
sudo apt install -y git postgresql postgresql-client nginx
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.0/install.sh | bash
source ~/.bashrc
nvm install 24
npm install -g pm2

sudo mkdir -p /var/www/peka
sudo chown -R $USER:$USER /var/www/peka
git clone <URL_REPO_PRIVATE> /var/www/peka
```

## 3.Database

```bash
# di server
sudo -u postgres psql -c "CREATE USER peka WITH PASSWORD 'PASSWORD_BARU';"
sudo -u postgres psql -c "CREATE DATABASE sipeka OWNER peka;"

# salin dump fresh dari source, lalu restore
pg_restore -U peka -h 127.0.0.1 -d sipeka sipeka_fresh.dump
```

Verifikasi: view `js_bezetting` ada; jumlah `asn` 14.208 dan `jabatan_satuan` 9.281.

## 4. Environment

```bash
cd /var/www/peka
cp apps/api/.env.example apps/api/.env
nano apps/api/.env
```

Wajib diganti: `DB_PASSWORD`, `JWT_SECRET` (`openssl rand -base64 48`), `SIMPEG_PASS`.

## 5. Build & jalankan

```bash
cd /var/www/peka/apps/api && npm ci && npm run build
cd /var/www/peka/apps/web && npm ci && npm run build

cd /var/www/peka
pm2 start apps/api/ecosystem.config.js
pm2 save
pm2 startup
```

`ecosystem.config.js` memakai `cwd: __dirname`, jadi tidak bergantung path lama.

## 6. Nginx + HTTPS

Contoh `/etc/nginx/sites-available/peka`:

```nginx
server {
    listen 80;
    server_name domain-anda.example;
    root /var/www/peka/apps/web/dist;
    index index.html;

    location /api/ {
        proxy_pass http://127.0.0.1:3000/api/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

Aktifkan HTTPS dengan `sudo certbot --nginx -d domain-anda.example`.

Firewall: buka 80/443; jangan expose 3000/5173.

## 7. File data (manual)

File Excel/JSON di `document/` **tidak ikut GitHub**. Salin manual ke `/var/www/peka/document/` hanya bila ingin menjalankan script import/sinkron.

## 8. Verifikasi

- `curl http://127.0.0.1:3000/api/health`
- Login admin & operator via HTTPS.
- `/planning/years`, detail perencanaan, rekap operator.
- Unduh Excel (admin), PDF (operator), upload dokumen.
- Cek log: `pm2 logs api`.
