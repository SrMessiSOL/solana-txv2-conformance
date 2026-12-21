#!/usr/bin/env bash
set -euo pipefail
export GITHUB_WORKSPACE="${GITHUB_WORKSPACE:-$PWD}"
root=$GITHUB_WORKSPACE
# Capture finalized cursors before the fixture runner stops its validator.
sed '/^grep .*PASS/i timeout 120 node "$root/suite/migration.mjs" capture' suite/run.sh > suite/seed.sh
bash suite/seed.sh history kit
cd kit
ledger=$PWD/.agave-tx-v2/test-ledger
test -f "$ledger/genesis.bin"
function restart_validator(){
  local bin=$1 phase=$2
  chmod +x "$bin"
  "$bin" --version
  "$bin" --ledger "$ledger" --quiet --bind-address 127.0.0.1 --rpc-port 18899 \
    --faucet-port 19900 --gossip-port 18001 --dynamic-port-range 18002-18200 \
    --rpc-pubsub-enable-block-subscription > "$root/$phase.log" 2>&1 &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true' EXIT
  for i in {1..100}; do
    if ! kill -0 "$pid"; then tail -30 "$root/$phase.log"; tail -20 "$ledger/validator.log" || true; exit 1; fi
    if curl -fs http://127.0.0.1:18899/health | grep -qx ok; then break; fi
    sleep 1
  done
  timeout 180 node "$root/suite/migration.mjs" "$phase" || {
    grep -Ei 'replay|snapshot|root slot|blockstore|purge|error' "$ledger/validator.log" | tail -35 || true
    exit 1
  }
  kill "$pid"
  wait "$pid" || true
  trap - EXIT
}
sleep 3
for round in 1 2 3; do
  echo "CONTROL $round"
  restart_validator .agave-tx-v2/bin/solana-test-validator control
done
if [[ -f ../candidate/solana-test-validator ]]; then
  restart_validator ../candidate/solana-test-validator patched
fi
