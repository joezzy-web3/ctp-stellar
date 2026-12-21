#!/usr/bin/env bash
# Builds the escrow, deploys a fresh copy to Stellar testnet and lists the demo cast.
# Uses the stellar CLI keys ctp-admin, ctp-receiver, ctp-approver, ctp-agent, ctp-supplier.
# Prints public addresses and the new contract ID only; no secret leaves the key store.
set -euo pipefail
cd "$(dirname "$0")/.."

NET=testnet
USDC_SAC=CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA  # Circle testnet USDC
HOLD_SECS=60                                                       # payout hold on testnet

ADMIN=$(stellar keys address ctp-admin)
RECEIVER=$(stellar keys address ctp-receiver)
APPROVER=$(stellar keys address ctp-approver)
AGENT=$(stellar keys address ctp-agent)
SUPPLIER=$(stellar keys address ctp-supplier)
echo "buyer (admin) $ADMIN"

echo "1/3 building the contract"
stellar contract build --package ctp-escrow
WASM=target/wasm32v1-none/release/ctp_escrow.wasm

echo "2/3 deploying"
ID=$(stellar contract deploy --wasm "$WASM" --source ctp-admin --network "$NET" \
  -- --admin "$ADMIN" --token "$USDC_SAC" --hold_secs "$HOLD_SECS")
echo "escrow $ID"

echo "3/3 listing receiver, approver, agent and supplier"
stellar contract invoke --id "$ID" --source ctp-admin --network "$NET" -- setup \
  --signers "[{\"account\":\"$RECEIVER\",\"role\":1},{\"account\":\"$APPROVER\",\"role\":2}]" \
  --agents "[\"$AGENT\"]" \
  --suppliers "[\"$SUPPLIER\"]"

echo
echo "Done. New escrow: $ID"
echo "The supplier's payout hold ends in ${HOLD_SECS}s; payments clear after that."
