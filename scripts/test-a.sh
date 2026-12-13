#!/usr/bin/env bash
# tes stok masuk + pelanggan + piutang (hanya untuk DB dev)
set -euo pipefail
API=${API:-http://localhost:8113}
[ -n "${PW:-}" ] || { read -rsp "Password owner: " PW; echo; }
js() { node -pe "const d=JSON.parse(require('fs').readFileSync(0));$1"; }
TOKEN=$(curl -s $API/auth/login -H 'content-type: application/json' -d "{\"slug\":\"demo\",\"email\":\"owner@demo.test\",\"password\":\"$PW\"}" | js 'd.accessToken')
[ "$TOKEN" != undefined ] || { echo "login gagal"; exit 1; }
get() { curl -s "$API$1" -H "authorization: Bearer $TOKEN"; }
post() { curl -s "$API$1" -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d "$2"; }

DUS=$(get '/products?q=PKU-001' | js 'd[0].units.find(u=>u.unit==="dus").id')
echo "1. stok masuk 2 dus paku:"; post /stock/adjustments "{\"productUnitId\":\"$DUS\",\"qty\":2,\"type\":\"opening\",\"note\":\"stok awal\"}"; echo
CUST=$(post /customers '{"name":"Pak Budi","creditLimit":1000000,"paymentTermDays":30}' | js 'd.id')
echo "2. jual tempo 1 dus, DP 100000:"
SALE=$(post /sales "{\"customerId\":\"$CUST\",\"items\":[{\"productUnitId\":\"$DUS\",\"qty\":1}],\"payment\":{\"amount\":100000,\"method\":\"cash\"}}"); echo "$SALE"
ID=$(echo "$SALE" | js 'd.id')
echo "3. bayar kelebihan (harus ditolak):"; post /sales/$ID/payments '{"amount":999999,"method":"cash"}'; echo
echo "4. piutang:"; get /receivables; echo
echo "5. lunasi:"; post /sales/$ID/payments '{"amount":325000,"method":"transfer"}'; echo
echo "6. stok:"; get /stock; echo
