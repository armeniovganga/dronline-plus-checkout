#!/bin/sh
# Arranca a app se não estiver a responder. Corre pelo cron da conta (a cada 2 minutos e no arranque).
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
NODE=/opt/cpanel/ea-nodejs22/bin/node
PORT=3417
if curl -fsS -m 5 "http://127.0.0.1:$PORT/dronline-plus/healthz" >/dev/null 2>&1; then exit 0; fi
cd "$APP_DIR" || exit 1
mkdir -p data
pkill -u "$(id -u)" -f "$APP_DIR/app.js" 2>/dev/null
PORT=$PORT HOST=127.0.0.1 nohup "$NODE" "$APP_DIR/app.js" >> "$APP_DIR/data/app.log" 2>&1 &
echo "$(date -Is) arrancou (pid $!)" >> "$APP_DIR/data/run.log"
