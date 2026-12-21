# Reproduce the TxV2 checks

[Results and compatibility matrix](../README.md) · [Workflow](../.github/workflows/conformance.yml) · [Run history](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/workflows/conformance.yml)

## Offline verification

From the repository root with Node 24, run `node suite/check.mjs`. No dependencies, network access, keypairs or environment variables are needed.

The checks recompute fee deltas and compare packet hashes against eight [Edgenet receipts](../results/epoch-102-104.jsonl). They also validate the counts, ID lengths, uniqueness and retry outcomes in historical local runs. The files in [evidence](evidence) contain selected console lines from [mixed outcomes](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50692941228) and [recovery](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50696243598). The [account-filter snapshot](evidence/filter.json) records the matched slots, expected IDs and run summary. These excerpts do not independently establish HTTP/WebSocket equality. The live jobs perform those assertions.

## Fresh local integration

Use **Actions → TxV2 conformance → Run workflow** on main. This runs all three scenarios on separate Ubuntu runners with ephemeral keys and loopback RPC. No public faucet, wallet or deployment credentials are needed. Pull requests only replay saved evidence. Pushes touching the suite, its workflow or the epoch fixture on main or the verification branch also exercise all three integrations. Each run reports its own totals and retains logs for 30 days. Slot boundaries and transient errors can vary.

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
for scenario in mix retry filter; do
  case "$scenario" in
    filter) owner=0xNyk; ref=295fd8086146c07d8963ef3413e90bb5b4e2d1b3 ;;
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

- **[Account filtering](filter.ts)** compares three filtered ID streams with locally signed transactions in full-block order. Matching v0 recipients must appear in loaded writable addresses and be absent from the wire. At least three unmatched blocks must precede a new v0 match. The test rejects missing, duplicate or unrelated deliveries during the observation window. [Recorded run](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50700875189)


## Address history pagination

Run `bash suite/run.sh history PATH_TO_KIT` with the same validator setup as filter. Compare Kit getSignaturesForAddress pages against full blocks sorted by descending slot and transaction index. Each of six walks includes a terminal empty page. Single bounds cover all 39 IDs and 26 additional hex aliases in each direction. Paired exclusive bounds span rank differences of 1, 2, 5 and 9. The split across slots varies with scheduling.

[Recorded run](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50701503714) · [Reference rows and counts](evidence/history.json)

## Replay saved cursors across validator restarts

[Recorded replay](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50725839066) · [Candidate build](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50724585860) · [Data](evidence/migration.json)

The manual **Rebuild and replay saved cursors** workflow builds both local validators from source. The recorded run reused pinned binaries. The base is [6f54b247](https://github.com/apfitzge/agave/commit/6f54b247b0a5ebcf26bf4ed6cc4bca1f69ffb5d7). The candidate applies [#13](https://github.com/apfitzge/agave/pull/13) at 17715c48 and the transaction-status change from [#18](https://github.com/apfitzge/agave/pull/18) at 20596eba. This combination is experimental. Public Edgenet deployment and provider behavior remain unverified.

The fixture records 39 finalized transfers, including 18 expected failures. The same ledger directory is opened three times with the base binary and once with the candidate. Each phase verifies genesis and historical block hashes before replaying saved IDs against getTransaction, getSignatureStatuses with historical search, and both exclusive getSignaturesForAddress bounds. Each bound is compared with the expected ordered slice. The padded hex input is synthesized from the ID plus 32 FF bytes. The saved Base58 input comes directly from getBlock in signatures mode.

READY samples use finalized commitment unless marked confirmed. The first probe runs after the health endpoint responds and the finalized slot reaches the recorded transaction slot. Calls within a sample are concurrent and are not atomic. The before cursor points to an interior TxV2 record. The minimum context slot is the newest finalized fixture slot. A -32016 response lets a consumer retry without advancing its checkpoint. Sample times are approximate and depend on startup timing. The observed empty history also occurred on unchanged restarts. This does not establish a TxV2-specific fault or a guarantee about readiness on a multi-validator network.

## Surfpool and Agave

[Recorded comparison](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50733427918) · [Rows](evidence/surfpool.json) · [Manual rerun](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/workflows/surfpool.yml)

Run **Surfpool parity** on main. The workflow verifies the SHA-256 of the official Surfpool 1.11.0 Linux x64 archive, uses experimental Agave 6f54b247 and compiles Kit 295fd808. Both ledgers are isolated. The same ephemeral payers and recipient are used for eight transfers on each node.

Two cases per format cover Legacy, v0, TxV2 Ed25519 and TxV2 ML-DSA-44. Shared simulation uses identical bytes and requests blockhash replacement. Signed simulation and submission use each node's own blockhash. The WS check subscribes before submission and waits for a confirmation notification. Readback checks the returned wire bytes. History checks compare against confirmed local transfers only. On Surfpool, rejected TxV2 IDs were tested as cursor inputs but no TxV2 history could be created. The agaveId column queries the same Agave ID on both nodes. A missing transaction is expected on a separate ledger. An invalid parameter is a distinct result.

The recorded run confirmed 8/8 on Agave and 4/8 on Surfpool. Both 229-byte TxV2 transfers failed Surfpool deserialization and both 3,898-byte transfers hit a size check. This measures the tested RPC and CLI builds, without determining LiteSVM execution support in isolation. A green job verifies the controls and collection of results. It does not imply feature parity.

## Remote ID round trips

[Run](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50735670006) · [Normalized RPC pairs](evidence/remote.json) · [Manual workflow](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/workflows/remote.yml)

The workflow seeds a disposable Agave ledger and starts two independent Surfpool 1.11.0 forks sequentially. A loopback relay accepts only get-prefixed methods. Edgenet receives reads only. The public sample requires the receipt in slot 920058 and its payer history to remain available. The run checks that the direct endpoint answered and records differences. Green CI means the comparison completed, not that all responses matched.

Both unbounded-by-cursor listings (limit 50) matched on ordered IDs, slots and errors. Each included the exact TxV2 key used in the next tests. Each before/until request used limit 5. Legacy and v0 contacts served as controls. The remote status checks set searchTransactionHistory to true. The relay counted getTransaction, getSignatureStatuses and getSignaturesForAddress during each request. The two mixed batches failed as a whole. Only one selected TxV2 key per provider was tested.

[Proposed pagination change and acceptance tests](remote-proposal.md)
