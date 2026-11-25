#!/usr/bin/env bash
# SIPEKA — jalankan/stop aplikasi (API NestJS :3000 + Web Vite :5173)
# Pemakaian:
#   ./jalankan-sipeka.sh            # mulai aplikasi
#   ./jalankan-sipeka.sh stop       # hentikan aplikasi
#   ./jalankan-sipeka.sh restart    # mulai ulang
#   ./jalankan-sipeka.sh status     # cek status
#   ./jalankan-sipeka.sh logs       # ikuti log API + web

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
API_DIR="$ROOT/apps/api"
WEB_DIR="$ROOT/apps/web"
PID_DIR="/tmp/sipeka-pids"
API_PID="$PID_DIR/api.pid"
WEB_PID="$PID_DIR/web.pid"
API_LOG="$API_DIR/api-run.log"
WEB_LOG="$WEB_DIR/web-run.log"

mkdir -p "$PID_DIR"

warna_info='\033[0;36m'; warna_ok='\033[0;32m'; warna_warn='\033[0;33m'; warna_err='\033[0;31m'; reset='\033[0m'
info() { echo -e "${warna_info}[INFO]${reset} $*"; }
ok()   { echo -e "${warna_ok}[ OK ]${reset} $*"; }
warn() { echo -e "${warna_warn}[WARN]${reset} $*"; }
err()  { echo -e "${warna_err}[ERR ]${reset} $*"; }

hidup() { local p="$1"; [[ -f "$p" ]] && kill -0 "$(cat "$p")" 2>/dev/null; }

cek_postgres() {
  if command -v pg_isready >/dev/null 2>&1 && pg_isready -q -h 127.0.0.1 -p 5432; then
    return 0
  fi
  warn "PostgreSQL belum jalan. Mencoba menyalakan..."
  if sudo -n service postgresql start 2>/dev/null || sudo -n pg_ctlcluster 18 main start 2>/dev/null; then
    ok "PostgreSQL berhasil dinyalakan"
  else
    err "Gagal menyalakan PostgreSQL. Jalankan manual: sudo service postgresql start"
    exit 1
  fi
}

build_api_jika_perlu() {
  local stamp="$API_DIR/dist/tsconfig.tsbuildinfo"
  if [[ ! -f "$API_DIR/dist/main.js" || ! -f "$stamp" ]] || \
     [[ -n "$(find "$API_DIR/src" -type f -newer "$stamp" -print -quit 2>/dev/null)" ]]; then
    info "Build API (source lebih baru / dist belum ada)..."
    (cd "$API_DIR" && npm run build) >/dev/null
    ok "Build API selesai"
  fi
}

mulai_api() {
  if hidup "$API_PID"; then info "API sudah jalan (PID $(cat "$API_PID"))"; return; fi
  if curl -fsS --max-time 2 http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    err "Port 3000 sudah dipakai proses lain. Hentikan dulu: $0 stop (atau matikan proses lama manual)"
    exit 1
  fi
  info "Menjalankan API di port 3000..."
  (cd "$API_DIR"; nohup node dist/main.js >>"$API_LOG" 2>&1 < /dev/null & echo $! > "$API_PID")
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1; then ok "API siap"; return; fi
    if ! hidup "$API_PID"; then err "API gagal start — cek $API_LOG"; exit 1; fi
    sleep 1
  done
  err "API timeout — cek $API_LOG"; exit 1
}

mulai_web() {
  if hidup "$WEB_PID"; then info "Web sudah jalan (PID $(cat "$WEB_PID"))"; return; fi
  if curl -fsS --max-time 2 http://127.0.0.1:5173/ >/dev/null 2>&1; then
    err "Port 5173 sudah dipakai proses lain. Hentikan dulu: $0 stop (atau matikan proses lama manual)"
    exit 1
  fi
  info "Menjalankan Web (Vite) di port 5173..."
  (cd "$WEB_DIR"; nohup ./node_modules/.bin/vite >>"$WEB_LOG" 2>&1 < /dev/null & echo $! > "$WEB_PID")
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:5173/ >/dev/null 2>&1; then ok "Web siap"; return; fi
    if ! hidup "$WEB_PID"; then err "Web gagal start — cek $WEB_LOG"; exit 1; fi
    sleep 1
  done
  err "Web timeout — cek $WEB_LOG"; exit 1
}

hentikan() {
  local name="$1" pidfile="$2"
  if hidup "$pidfile"; then
    local pid; pid="$(cat "$pidfile")"
    info "Menghentikan $name (PID $pid)..."
    kill "$pid" 2>/dev/null || true
    for _ in $(seq 1 10); do hidup "$pidfile" || break; sleep 1; done
    if hidup "$pidfile"; then warn "Paksa stop $name"; kill -9 "$pid" 2>/dev/null || true; fi
    rm -f "$pidfile"
    ok "$name berhenti"
  else
    info "$name tidak sedang jalan"
    rm -f "$pidfile"
  fi
}

status() {
  for pair in "API:$API_PID:3000/api/health" "Web:$WEB_PID:5173/"; do
    IFS=: read -r name pidfile path <<< "$pair"
    if hidup "$pidfile" && curl -fsS "http://127.0.0.1:$path" >/dev/null 2>&1; then
      ok "$name: jalan (PID $(cat "$pidfile"), http://localhost:${path%%/*})"
    else
      warn "$name: tidak jalan"
    fi
  done
}

case "${1:-start}" in
  start)
    cek_postgres
    build_api_jika_perlu
    mulai_api
    mulai_web
    echo
    ok "SIPEKA siap!"
    echo "   Web  : http://localhost:5173"
    echo "   API  : http://localhost:3000/api"
    for ip in $(hostname -I 2>/dev/null | tr ' ' '\n' | grep -v '^127\.' | head -3); do
      echo "   LAN  : http://$ip:5173"
    done
    echo "   Log  : $API_LOG | $WEB_LOG"
    ;;
  stop)   hentikan "API" "$API_PID"; hentikan "Web" "$WEB_PID" ;;
  restart) "$0" stop; "$0" start ;;
  status) status ;;
  logs)   tail -f "$API_LOG" "$WEB_LOG" ;;
  *) echo "Pemakaian: $0 {start|stop|restart|status|logs}"; exit 1 ;;
esac
