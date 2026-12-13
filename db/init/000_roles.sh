#!/usr/bin/env bash
# Bikin role aplikasi. Role ini BUKAN superuser dan BUKAN owner tabel,
# jadi Row Level Security (isolasi antar toko) benar-benar berlaku buat dia.
set -e

psql -v ON_ERROR_STOP=1 \
     -v app_pw="$APP_DB_PASSWORD" \
     --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'EOSQL'
CREATE ROLE app_user LOGIN PASSWORD :'app_pw'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
EOSQL
