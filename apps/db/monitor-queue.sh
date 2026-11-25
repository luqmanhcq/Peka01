#!/usr/bin/env bash
# Monitor simpeg_sync_queue sampai pending=0, setiap 30 detik.
DBPASS="Bismillah29"
while true; do
  PENDING=$(PGPASSWORD=$DBPASS psql -h 127.0.0.1 -U postgres -d sipeka -t -A -c "SELECT count(*) FROM simpeg_sync_queue WHERE status='pending';")
  PROC=$(PGPASSWORD=$DBPASS psql -h 127.0.0.1 -U postgres -d sipeka -t -A -c "SELECT count(*) FROM simpeg_sync_queue WHERE status='processing';")
  DONE=$(PGPASSWORD=$DBPASS psql -h 127.0.0.1 -U postgres -d sipeka -t -A -c "SELECT count(*) FROM simpeg_sync_queue WHERE status='done';")
  SKIP=$(PGPASSWORD=$DBPASS psql -h 127.0.0.1 -U postgres -d sipeka -t -A -c "SELECT count(*) FROM simpeg_sync_queue WHERE status='skipped';")
  FAIL=$(PGPASSWORD=$DBPASS psql -h 127.0.0.1 -U postgres -d sipeka -t -A -c "SELECT count(*) FROM simpeg_sync_queue WHERE status='failed';")
  echo "[$(date '+%H:%M:%S')] pending=$PENDING processing=$PROC done=$DONE skipped=$SKIP failed=$FAIL"
  # selesai bila pending=0 dan processing=0
  if [ "$PENDING" = "0" ] && [ "$PROC" = "0" ]; then
    echo "DONE: queue selesai"
    exit 0
  fi
  sleep 30
done
