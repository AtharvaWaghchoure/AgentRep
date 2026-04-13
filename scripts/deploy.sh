#!/usr/bin/env bash
# Build and deploy the AgentRegistry contract to Stellar testnet.
# Requires: stellar CLI installed and STELLAR_ACCOUNT_SECRET set.

set -euo pipefail

NETWORK="${AGENTREP_NETWORK:-testnet}"
ACCOUNT_SECRET="${STELLAR_ACCOUNT_SECRET:-}"

if [ -z "$ACCOUNT_SECRET" ]; then
  echo "Error: STELLAR_ACCOUNT_SECRET must be set"
  exit 1
fi

# Derive public key
ACCOUNT_PUBLIC=$(stellar keys address "$ACCOUNT_SECRET" 2>/dev/null || \
  node -e "const {Keypair} = require('@stellar/stellar-sdk'); console.log(Keypair.fromSecret('$ACCOUNT_SECRET').publicKey())")

echo "=== AgentRep Contract Deployment ==="
echo "Network:  $NETWORK"
echo "Account:  $ACCOUNT_PUBLIC"
echo ""

# Build the contract
echo "[1/3] Building contract..."
cd "$(dirname "$0")/../contracts/agentregistry"
cargo build --target wasm32-unknown-unknown --release
echo "  ✓ Built: target/wasm32-unknown-unknown/release/agentregistry.wasm"

# Optimize wasm (if wasm-opt is available)
if command -v wasm-opt &>/dev/null; then
  wasm-opt -Oz \
    target/wasm32-unknown-unknown/release/agentregistry.wasm \
    -o target/wasm32-unknown-unknown/release/agentregistry.opt.wasm
  WASM_FILE="target/wasm32-unknown-unknown/release/agentregistry.opt.wasm"
  echo "  ✓ Optimized"
else
  WASM_FILE="target/wasm32-unknown-unknown/release/agentregistry.wasm"
fi

# Upload and deploy
echo "[2/3] Uploading to $NETWORK..."
stellar contract deploy \
  --wasm "$WASM_FILE" \
  --source "$ACCOUNT_SECRET" \
  --network "$NETWORK" \
  --alias agentregistry

CONTRACT_ID=$(stellar contract id alias --alias agentregistry --network "$NETWORK" 2>/dev/null || echo "")
echo "  ✓ Contract ID: $CONTRACT_ID"

# Initialize contract
echo "[3/3] Initializing contract..."
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source "$ACCOUNT_SECRET" \
  --network "$NETWORK" \
  -- init \
  --admin "$ACCOUNT_PUBLIC"
echo "  ✓ Contract initialized"

echo ""
echo "=== Deployment Complete ==="
echo "Add to your .env:"
echo "  AGENTREP_CONTRACT_ID=$CONTRACT_ID"
echo ""
echo "Verify on Stellar Expert:"
echo "  https://stellar.expert/explorer/testnet/contract/$CONTRACT_ID"
