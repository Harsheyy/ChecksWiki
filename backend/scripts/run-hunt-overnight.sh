#!/bin/bash
# Restarts hunt-diversity.ts until the cumulative sample count hits TARGET.
# The hunt appends to backend/hunt-log/ and checkpoints its sample count every
# 20k samples, so a crash/kill costs at most the samples since the last
# checkpoint, and a restart re-reads nothing but the checkpoint.
#
# Usage: TARGET=50000000 scripts/run-hunt-overnight.sh
cd "$(dirname "$0")/.."
TARGET=${TARGET:-50000000}
CHECKPOINT=hunt-log/checkpoint.json

get_sampled() {
  node -e "try { console.log(JSON.parse(require('fs').readFileSync('$CHECKPOINT','utf8')).sampled) } catch { console.log(0) }"
}

while true; do
  sampled=$(get_sampled)
  echo "[$(date '+%H:%M:%S')] sampled=$sampled / target=$TARGET"
  if [ "$sampled" -ge "$TARGET" ]; then
    echo "[$(date '+%H:%M:%S')] Target reached. Stopping."
    break
  fi
  HUNT_SAMPLES=$TARGET npx tsx --env-file=.env scripts/hunt-diversity.ts
  echo "[$(date '+%H:%M:%S')] Process exited (code $?). Restarting…"
  sleep 5
done
