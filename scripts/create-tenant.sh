#!/usr/bin/env bash
# Buat toko baru + owner pertama. Butuh PW (password owner, min 8 karakter).
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ $# -ne 4 || ${PW:-} == "" || ${#PW} -lt 8 ]]; then
  echo "pakai: PW=<min 8 char> $0 <slug> \"<nama toko>\" <email owner> \"<nama owner>\"" >&2
  exit 1
fi
slug=$1 name=$2 email=$3 owner=$4

# tenant dibuat admin platform (app_user memang tidak boleh insert tenants)
docker compose exec -T db psql -U multiuom_admin -d multiuom -v ON_ERROR_STOP=1 -v slug="$slug" -v name="$name" <<'SQL'
WITH t AS (
  INSERT INTO tenants (slug, name) VALUES (:'slug', :'name') RETURNING id
)
SELECT seed_tenant_defaults(id) FROM t;
SQL

PW="$PW" npm run create-user -w app -- "$slug" "$email" "$owner"
