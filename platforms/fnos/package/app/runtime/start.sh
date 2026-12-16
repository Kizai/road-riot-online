#!/bin/sh
set -eu
db=$(cat /run/riot/postgres)
redis=$(cat /run/riot/redis)
export APP_ORIGIN=auto BIND_ADDR=0.0.0.0:3140
export DATABASE_URL="postgresql://riot:$db@postgres:5432/riot"
export REDIS_URL="redis://:$redis@redis:6379/0"
exec /game/riot-game
