#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
case "${1:-}" in
  history) ref=295fd8086146c07d8963ef3413e90bb5b4e2d1b3 ;;
  filter) ref=295fd8086146c07d8963ef3413e90bb5b4e2d1b3 ;;
  mix) ref=71c69801ac434bdf955a91539042fdaf1e31eabc ;;
  retry) ref=4cec99800d7b2e9c9a2afcff4ef2d048048ba99a ;;
  *) echo 'Usage: bash suite/run.sh mix|retry|filter|history PATH_TO_KIT'; exit 2 ;;
esac
scenario=$1
cd "${2:?Use a disposable Kit checkout}"
test "$(git rev-parse HEAD)" = "$ref"
chmod +x .agave-tx-v2/bin/solana-test-validator
.agave-tx-v2/bin/solana-test-validator --version | grep 6f54b247
pnpm install --frozen-lockfile
pnpm exec turbo run compile:js --filter=@solana/kit... --concurrency=3
test_file=$(mktemp "$PWD/packages/test-tx-v2-e2e/replay-XXXXXX.ts")
cp "$root/suite/$scenario.ts" "$test_file"
bash scripts/start-tx-v2-test-validator.sh --rpc-pubsub-enable-block-subscription > "$root/$scenario-validator.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; rm -f "$test_file"' EXIT
for i in {1..90}; do
  kill -0 "$pid"
  if curl -fs http://127.0.0.1:18899/health | grep -qx ok; then break; fi
  sleep 1
done
curl -fs http://127.0.0.1:18899/health | grep -qx ok
cd packages/test-tx-v2-e2e
timeout 105 tsx "$test_file" | tee "$root/$scenario.log"
grep '^PASS ' "$root/$scenario.log" >> "${GITHUB_STEP_SUMMARY:-/dev/stdout}"
