# Reproduce the TxV2 checks

[Results and compatibility matrix](../README.md) · [Workflow](../.github/workflows/conformance.yml) · [Run history](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/workflows/conformance.yml)

## Offline verification

From the repository root with Node 24, run `node suite/check.mjs`. No dependencies, network access, keypairs or environment variables are needed.

The checks recompute fee deltas and compare packet hashes against eight [Edgenet receipts](../results/epoch-102-104.jsonl). They also validate the counts, ID lengths, uniqueness and retry outcomes in two historical local runs. The files in [evidence](evidence) contain selected console lines from [mixed outcomes](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50692941228) and [recovery](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50696243598). These excerpts do not independently establish HTTP/WebSocket equality. The live jobs perform those assertions.

## Fresh local integration

Use **Actions → TxV2 conformance → Run workflow** on main. This runs both scenarios on separate Ubuntu runners with ephemeral keys and loopback RPC. No public faucet, wallet or deployment credentials are needed. Pull requests only replay saved evidence. Pushes touching the suite, its workflow or the epoch fixture on main or the verification branch also exercise both integrations. Each run reports its own totals and retains logs for 30 days. Slot boundaries and transient errors can vary.

For a local run, use Linux, Node 24, pnpm 10.34.9, tsx 4.21.0, curl, GNU timeout and a Rust build environment. Use fresh disposable Kit checkouts because the upstream validator script resets its local ledger. Leave ports 18899 and 18900 free. Start in the conformance repository root.

```bash
set -euo pipefail
work=$(mktemp -d)
git clone --filter=blob:none --no-checkout https://github.com/apfitzge/agave.git "$work/agave"
git -C "$work/agave" checkout --detach 6f54b247b0a5ebcf26bf4ed6cc4bca1f69ffb5d7
(
  cd "$work/agave"
  CARGO_PROFILE_DEV_DEBUG=0 CARGO_INCREMENTAL=0 CARGO_NET_GIT_FETCH_WITH_CLI=true \
    cargo build --locked -j 4 --package agave-validator --bin solana-test-validator
)
for scenario in mix retry; do
  case "$scenario" in
    mix) owner=SrMessiSOL; ref=71c69801ac434bdf955a91539042fdaf1e31eabc ;;
    retry) owner=0xNyk; ref=4cec99800d7b2e9c9a2afcff4ef2d048048ba99a ;;
  esac
  kit="$work/$scenario"
  git clone --filter=blob:none --no-checkout "https://github.com/$owner/kit.git" "$kit"
  git -C "$kit" checkout --detach "$ref"
  install -D "$work/agave/target/debug/solana-test-validator" "$kit/.agave-tx-v2/bin/solana-test-validator"
  bash suite/run.sh "$scenario" "$kit"
done
```

See the workflow for the Ubuntu build packages. CI tries the [original validator artifact](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50676503515) first and builds from the pinned revision if unavailable. Use the Actions summary or local logs to distinguish setup errors from failed assertions.

## What counts as a pass

- **[Mixed outcomes](mix.ts)** sends 12 batches of 12 transfers. Each version has 24 successes and 24 deliberate insufficient-funds failures. Every receipt must match the signed bytes, version and expected execution result. At least three blocks must each contain all six combinations. For each qualifying block, match signed bytes to the full block to obtain the reference order. Compare the hash and ordered IDs against HTTP and three WebSocket reward configurations. Missing blocks fail the run. A transient BlockStoreError is allowed if the block arrives before the deadline.
- **[Recovery](retry.ts)** disconnects a loopback proxy after submission. A case counts only when the status immediately after the cut is absent or processed. HTTP verifies the confirmed receipt during the outage. The original confirmation must reject with a closed-channel error. The application explicitly retries confirmation on the same client and checks the result without resending that transaction. If the cut was too late, a fresh case is attempted, up to four times. This does not test automatic reconnection.
