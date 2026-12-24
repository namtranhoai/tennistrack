#!/usr/bin/env bash
# Starts the images tennistrack-web and tennistrack-api with an empty database
# and checks that the app answers through nginx. Names differ from docker-compose.yml.
set -euo pipefail
cd "$(dirname "$0")/.."

NET=tennistrack-smoke
cleanup() {
    status=$?
    if [ $status -ne 0 ]; then
        docker logs smoke-api 2>&1 | tail -50 || true
        docker logs smoke-web 2>&1 | tail -20 || true
    fi
    docker rm -f smoke-web smoke-api smoke-db >/dev/null 2>&1 || true
    docker network rm $NET >/dev/null 2>&1 || true
    exit $status
}
trap cleanup EXIT

docker network create $NET >/dev/null
docker run -d --name smoke-db --network $NET -e POSTGRES_PASSWORD=smoke -e POSTGRES_DB=smoke postgres:17-alpine >/dev/null
# -h: the server that runs during the first start only listens on the socket
timeout 60 sh -c 'until docker exec smoke-db pg_isready -q -h 127.0.0.1 -U postgres; do sleep 1; done'
docker exec -i smoke-db psql -q -v ON_ERROR_STOP=1 -U postgres -d smoke < server/db/schema.sql

docker run -d --name smoke-api --network $NET --network-alias tennistrack-api \
    -e DATABASE_URL=postgresql://postgres:smoke@smoke-db:5432/smoke -e JWT_SECRET="$(openssl rand -hex 32)" \
    -e HOST=0.0.0.0 -e PORT=3001 -e UPLOAD_DIR=/data/uploads tennistrack-api >/dev/null
docker run -d --name smoke-web --network $NET -p 127.0.0.1:8088:80 tennistrack-web >/dev/null

curl -fsS --retry 30 --retry-delay 1 --retry-all-errors http://127.0.0.1:8088/api/health
echo
curl -fsS http://127.0.0.1:8088/dashboard | grep -q '<div id="root">'
# The service worker must be checked on every visit, or people stay on an old version
curl -fsSI http://127.0.0.1:8088/sw.js | grep -i '^cache-control: no-cache'
echo "The app starts and answers."
