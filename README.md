# Solana TxV2 conformance

Does a Token-2022 transfer signed before a scheduled fee change behave the same with Ed25519 and ML-DSA-44 after the new rate takes effect? This independent Edgenet experiment compares native V2 transactions with a single typed signer. The same signer pays the network fee, controls the durable nonce and owns the source account.

## Design

A disposable mint with zero decimals starts at 100 basis points and schedules 500 basis points for epoch E+2. Both rates are below the configured maximum fee on a 1,000-unit payment. Each signing scheme gets its own funded source and destination, plus four separate nonce accounts. All eight transfers are signed under the old schedule. No private key or pending signed transaction is uploaded. The public pre-activation artifact contains SHA-256 fingerprints and observations. The prepare process exits before the wait. The finish process reads only the saved packets and verifies their hashes.

| Case per signer | Instruction | When sent | Expected credit | Expected withheld |
| --- | --- | --- | ---: | ---: |
| Baseline | TransferCheckedWithFee, fee 10 | Before | 990 | 10 |
| Floating | TransferChecked | After | 950 | 50 |
| Locked 10 | TransferCheckedWithFee, fee 10 | After | 0 | 0 |
| Locked 50 | TransferCheckedWithFee, fee 50 | After | 950 | 50 |

The old fee should result in Token-2022 FeeMismatch (custom error 32, instruction index 1) after activation. A preflight rejection alone cannot test the ledger effects of failed execution. Only this deliberately mismatched test case is sent after observing the exact expected simulation error. The runner checks for the expected confirmed error, unchanged token balances, an advanced nonce and a network fee paid in lamports. It also verifies every confirmed wire packet against its signed bytes.

## Reproduction

Select **Actions → Epoch boundary → Run workflow**. Changes to the runner or workflow on main also start the experiment. The workflow uses Node 24, public Edgenet RPC and faucet tokens. No credentials or mainnet assets are required. A run can take two epochs. The genesis hash is pinned so a cluster reset requires review.

The runner executes `node epoch.mjs prepare`, `node epoch.mjs observe` and `node epoch.mjs finish` in the same temporary directory. For a local run use the exact npm install command in [the workflow](.github/workflows/epoch.yml) and a new directory. Never publish pending packets. If a submission times out, inspect logged transaction IDs before starting another run.

[Token-2022 fee schedule](https://github.com/solana-program/token-2022/blob/main/program/src/extension/transfer_fee/processor.rs) · [Transfer checks](https://github.com/solana-program/token-2022/blob/main/program/src/processor.rs) · [Durable nonce semantics](https://solana.com/developers/docs/core/transactions/durable-nonces)

This is a functional comparison of one schedule, mint and cluster build. It does not measure performance distributions or establish security properties.
