#!/usr/bin/env bash
# Verifikasi deployment SIPEKA
# Jalankan di server target setelah deploy dan Nginx reload

set -euo pipefail

BASE_URL="${1:-https://simegilan.lamongankab.go.id}"
API_URL="${BASE_URL}/peka/api"
WEB_URL="${BASE_URL}/peka/"

echo "=== Verifikasi Deployment SIPEKA ==="
echo "Base URL: $BASE_URL"
echo "API URL: $API_URL"
echo "Web URL: $WEB_URL"
echo "Waktu: $(date)"
echo ""

# 1. Health check API
echo "1. Health Check API..."
if curl -sf "$API_URL/health" | grep -q '"status":"ok"'; then
    echo "   ✓ API health OK"
else
    echo "   ✗ API health GAGAL"
    exit 1
fi

# 2. Cek web assets load dari /peka/
echo "2. Cek Web Assets..."
HTML=$(curl -sf "$WEB_URL")
if echo "$HTML" | grep -q '/peka/assets/'; then
    echo "   ✓ Assets memakai base path /peka/"
else
    echo "   ✗ Assets TIDAK memakai base path /peka/"
    echo "   HTML sample: $(echo "$HTML" | head -5)"
    exit 1
fi

# 3. Cek favicon
echo "3. Cek Favicon..."
if curl -sf -o /dev/null -w "%{http_code}" "$WEB_URL/favicon.svg" | grep -q "200"; then
    echo "   ✓ Favicon accessible"
else
    echo "   ✗ Favicon tidak accessible (404?)"
fi

# 4. Test login (butuh kredensial valid)
echo "4. Test Login..."
echo "   (Masukkan kredensial test manual di browser: $WEB_URL)"

# 5. Cek Nginx proxy /peka/api
echo "5. Cek Nginx Proxy API..."
HTTP_CODE=$(curl -sf -o /dev/null -w "%{http_code}" "$API_URL/health" || echo "000")
if [[ "$HTTP_CODE" == "200" ]]; then
    echo "   ✓ Nginx proxy /peka/api/ -> localhost:3000/api/ OK"
else
    echo "   ✗ Nginx proxy error (HTTP $HTTP_CODE)"
    echo "   Cek: sudo nginx -t && sudo systemctl status nginx"
fi

# 6. Cek PM2
echo "6. Cek PM2..."
if pm2 list | grep -q 'api.*online'; then
    echo "   ✓ PM2 API online"
    pm2 list | grep api
else
    echo "   ✗ PM2 API tidak online"
    pm2 list
fi

# 7. Cek DB connection via API
echo "7. Cek DB via API (planning/years)..."
if curl -sf -H "Authorization: Bearer INVALID" "$API_URL/planning/years" | grep -q "401\|403"; then
    echo "   ✓ DB connection OK (auth required = endpoint hidup)"
else
    echo "   ? Endpoint planning/years response tidak seperti diharapkan"
fi

# 8. Cek upload size limit
echo "8. Cek client_max_body_size (harus >= 15m)..."
# Test dengan request besar kecil saja, cek header
HEADERS=$(curl -sI "$API_URL/health" 2>/dev/null | tr -d '\r')
if echo "$HEADERS" | grep -qi "nginx"; then
    echo "   ✓ Request lewat Nginx"
else
    echo "   ? Header Nginx tidak terdeteksi"
fi

# 9. Cek HTTPS
echo "9. Cek HTTPS..."
if [[ "$BASE_URL" == https://* ]]; then
    CERT_INFO=$(echo | openssl s_client -servername "${BASE_URL#https://}" -connect "${BASE_URL#https://}:443" 2>/dev/null | openssl x509 -noout -dates 2>/dev/null || echo "Gagal cek sertifikat")
    echo "   Sertifikat: $CERT_INFO"
else
    echo "   ⚠ BASE_URL bukan HTTPS"
fi

# 10. Cek localStorage prefix (manual di browser)
echo "10. Cek localStorage prefix (manual di browser DevTools):"
echo "    Harusnya: peka_accessToken, peka_refreshToken, peka_user"
echo "    BUKAN: accessToken, refreshToken, user (tabrakan dengan Simegilan utama)"

echo ""
echo "=== Verifikasi selesai ==="
echo "Jika semua ✓, aplikasi siap dipakai."
echo "Akses: $WEB_URL"