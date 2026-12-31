#!/usr/bin/env bash
# One-time Tesla setup. Run on YOUR machine; secrets never leave it.
#
#   export CLIENT_ID=...        # from developer.tesla.com
#   export CLIENT_SECRET=...    # from developer.tesla.com (keep private)
#   ./tesla-setup.sh keys       # 1. create the key pair
#   ./tesla-setup.sh register   # 2. after the public key is online: register with Tesla
#   ./tesla-setup.sh check      # 3. confirm Tesla sees your key
#
# DOMAIN   where the public key is hosted (default: orlev819-dev.github.io)
# AUDIENCE Fleet API region. Europe / Middle East / Africa is the default.
#          North America / Asia-Pacific: https://fleet-api.prd.na.vn.cloud.tesla.com
set -euo pipefail

DOMAIN="${DOMAIN:-orlev819-dev.github.io}"
AUDIENCE="${AUDIENCE:-https://fleet-api.prd.eu.vn.cloud.tesla.com}"
AUTH_URL="https://fleet-auth.prd.vn.cloud.tesla.com/oauth2/v3/token"
KEY_URL="https://${DOMAIN}/.well-known/appspecific/com.tesla.3p.public-key.pem"

partner_token() {
  : "${CLIENT_ID:?set CLIENT_ID}" "${CLIENT_SECRET:?set CLIENT_SECRET}"
  curl -sS --fail-with-body -X POST "$AUTH_URL" \
    -H 'Content-Type: application/x-www-form-urlencoded' \
    --data-urlencode 'grant_type=client_credentials' \
    --data-urlencode "client_id=${CLIENT_ID}" \
    --data-urlencode "client_secret=${CLIENT_SECRET}" \
    --data-urlencode 'scope=openid vehicle_device_data' \
    --data-urlencode "audience=${AUDIENCE}" |
    python3 -c 'import sys,json; print(json.load(sys.stdin)["access_token"])'
}

case "${1:-}" in
  keys)
    if [ -e private-key.pem ]; then echo "private-key.pem already exists, not overwriting"; exit 1; fi
    openssl ecparam -name prime256v1 -genkey -noout -out private-key.pem
    chmod 600 private-key.pem
    openssl ec -in private-key.pem -pubout -out public-key.pem
    echo
    echo "Keep private-key.pem on this machine only."
    echo "Publish public-key.pem at: $KEY_URL"
    echo
    cat public-key.pem
    ;;
  register)
    echo "Checking the public key is online..."
    curl -sS --fail "$KEY_URL" | head -1 | grep -q 'BEGIN PUBLIC KEY' ||
      { echo "Not found at $KEY_URL. Publish the key first."; exit 1; }
    TOKEN="$(partner_token)"
    curl -sS --fail-with-body -X POST "${AUDIENCE}/api/1/partner_accounts" \
      -H "Authorization: Bearer ${TOKEN}" -H 'Content-Type: application/json' \
      -d "{\"domain\":\"${DOMAIN}\"}"
    echo
    echo "Registered. Now add the key to the car: open https://tesla.com/_ak/${DOMAIN} on your phone."
    ;;
  check)
    TOKEN="$(partner_token)"
    curl -sS --fail-with-body "${AUDIENCE}/api/1/partner_accounts/public_key?domain=${DOMAIN}" \
      -H "Authorization: Bearer ${TOKEN}"
    echo
    ;;
  *)
    sed -n '2,13p' "$0"
    exit 1
    ;;
esac
