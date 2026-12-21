# Solana TxV2 conformance

[**Open the interactive dashboard →**](https://srmessisol.github.io/solana-txv2-conformance/) · [Account filter](https://srmessisol.github.io/solana-txv2-conformance/#filter) · [Mixed blocks](https://srmessisol.github.io/solana-txv2-conformance/#mix) · [Recovery](https://srmessisol.github.io/solana-txv2-conformance/#retry) · [Edgenet fees](https://srmessisol.github.io/solana-txv2-conformance/#epoch)

[![Local regression checks](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/workflows/conformance.yml/badge.svg?branch=main)](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/workflows/conformance.yml) · [Reproduce the tests](suite/README.md) · [Latest runs](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/workflows/conformance.yml) · [Epoch receipts](results/epoch-102-104.jsonl)

Independent checks of Solana transaction IDs, confirmation recovery and Token-2022 fees. The badge tracks CI on main. The tables below describe **recorded runs from December 19–20, 2026**. They do not report current cluster availability.

## Local Agave · compatibility matrix

| Check | Legacy | v0 | TxV2 · ML-DSA-44 | Evidence |
| --- | --- | --- | --- | --- |
| Ordered IDs in single-version blocks | 80 passed | 80 passed | 80 passed | [32 blocks](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50682606572) |
| Ordered IDs in mixed blocks | 32 passed | 31 passed | 36 passed | [12 blocks](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50684332945) |
| Filtered ID delivery | 13 direct | 13 via lookup table | 13 direct | [27 comparisons](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50700875189) |
| Execution status by ID | 24 ok / 24 expected failures | 24 ok / 24 expected failures | 24 ok / 24 expected failures | [144 receipts](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50692941228) |
| Explicit confirmation retry after socket loss | 2/2 | 2/2 | 2/2 | [6 cases](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50696243598) |

**Ordering.** The mixed success run checked 99 of 108 transactions in blocks containing all three versions. The mixed outcome run checked 129 of 144 transactions in 11 blocks containing both outcomes for every version. All 44 comparisons in that run matched the full block's hash and ID order. Execution errors were checked via full blocks and individual receipts. ID-only responses carry no execution status.

**Recovery.** Nine of those 11 blocks produced transient WebSocket errors before delivery. The separate disconnect test verified explicit retries using the same client after a successful or failed transaction landed during an outage. Automatic recovery remains outside this test.

## Public Edgenet · observed behavior

| Experiment | Observation | Evidence |
| --- | --- | --- |
| Token-2022 fee transition · epochs 102–104 | Ed25519 and ML-DSA-44 matched in four paired cases, including expected fee mismatches | [8 receipts](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50536333823) |
| ID-only block requests · Dec 20, 20:26 UTC | Endpoint rejected `ids` over HTTP and WebSocket with -32602. Local results do not establish public support. | [Probe](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50675746363) · [Details](https://github.com/0xNyk/kit/pull/2#issuecomment-7893995624) |

## Run the checks

```sh
node suite/check.mjs
```

Node 24 verifies archived evidence offline. For fresh mixed-block and retry tests, see the [integration guide](suite/README.md). The separate epoch workflow submits transactions to public Edgenet and is not part of the local regression suite.

---

## Token-2022 epoch experiment


Does a Token-2022 transfer signed before a scheduled fee change behave the same with Ed25519 and ML-DSA-44 after the new rate takes effect? This independent Edgenet experiment compares native V2 transactions with a single typed signer. The same signer pays the network fee, controls the durable nonce and owns the source account.

### Results · 19 December 2026

[Run 50536333823](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50536333823) · [Observations and signed packet hashes](results/epoch-102-104.jsonl) · [Test mint](https://explorer.solana.com/address/7auCxPXPyLHp9gzbwWRttL69adiNrXCXwavSaMM8nYrH?cluster=edgenet)

Both schemes produced the same ledger effects in all four paired cases. Signing finished in epoch 102 at slot 920,088. The new rate took effect in epoch 104 at slot 936,000. The runner observed epoch 104 at slot 936,008. The six delayed transactions used the same bytes signed about 50 minutes earlier.

| Click for receipt | Slot | Result | Debited | Credited | Withheld | Bytes | CU |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| [Ed25519 baseline](https://explorer.solana.com/tx/9b90fdef25a5a64b34945a30f7fc1f6fd73ddb72777378189e5ecb0549933966?cluster=edgenet) | 920058 | Success | 1000 | 990 | 10 | 409 | 3560 |
| [ML-DSA-44 baseline](https://explorer.solana.com/tx/c38638b0e182fd9ed24a58f2f700049e5e61210b63a2c3153e7f9dfcb606c647?cluster=edgenet) | 920075 | Success | 1000 | 990 | 10 | 4078 | 3560 |
| [Ed25519 floating](https://explorer.solana.com/tx/a89930f4272a97dd45aed60e8a915b6f9ebb192f78cfbed39c34dcb4761acc50?cluster=edgenet) | 936020 | Success | 1000 | 950 | 50 | 400 | 3419 |
| [Ed25519 locked10](https://explorer.solana.com/tx/73a876fcddaf028f7b5dca52220d584aa22f649f7ac447ebcc53db6686021b03?cluster=edgenet) | 936025 | FeeMismatch | 0 | 0 | 0 | 409 | 3255 |
| [Ed25519 locked50](https://explorer.solana.com/tx/653da4e325c1b6b488a03bfcf6fed91c57b5a9bc50937fc8f28adf3effe8b2ea?cluster=edgenet) | 936035 | Success | 1000 | 950 | 50 | 409 | 3560 |
| [ML-DSA-44 floating](https://explorer.solana.com/tx/b941783856d12bb6937d8347c7b55e5dbe3678a17bd139b5511a5bac21509128?cluster=edgenet) | 936045 | Success | 1000 | 950 | 50 | 4069 | 3419 |
| [ML-DSA-44 locked10](https://explorer.solana.com/tx/d79a424cdb9cf0adbbab9de1f9d2aaa162550f949af16c8e535d334fd1901ead?cluster=edgenet) | 936049 | FeeMismatch | 0 | 0 | 0 | 4078 | 3255 |
| [ML-DSA-44 locked50](https://explorer.solana.com/tx/3515b3498e3deca7ec196df711ad3777d8ce0357704780aabf2a5e064775ed9d?cluster=edgenet) | 936053 | Success | 1000 | 950 | 50 | 4078 | 3560 |

All eight packet hashes matched. Each transaction advanced its own nonce and cost 5,000 test lamports, including both confirmed failures. Both locked10 packets simulated successfully before activation and failed afterward. Both locked50 packets did the reverse. A durable nonce kept the authorization usable, but did not preserve the fee quote. These results cover one mint and one epoch transition.

### Design

A disposable mint with zero decimals starts at 100 basis points and schedules 500 basis points for epoch E+2. Both rates are below the configured maximum fee on a 1,000-unit payment. Each signing scheme gets its own funded source and destination, plus four separate nonce accounts. All eight transfers are signed under the old schedule. No private key or pending signed transaction is uploaded. The public pre-activation artifact contains SHA-256 fingerprints and observations. The prepare process exits before the wait. The finish process reads only the saved packets and verifies their hashes.

| Case per signer | Instruction | When sent | Expected credit | Expected withheld |
| --- | --- | --- | ---: | ---: |
| Baseline | TransferCheckedWithFee, fee 10 | Before | 990 | 10 |
| Floating | TransferChecked | After | 950 | 50 |
| Locked 10 | TransferCheckedWithFee, fee 10 | After | 0 | 0 |
| Locked 50 | TransferCheckedWithFee, fee 50 | After | 950 | 50 |

The old fee should result in Token-2022 FeeMismatch (custom error 32, instruction index 1) after activation. A preflight rejection alone cannot test the ledger effects of failed execution. Only this deliberately mismatched test case is sent after observing the exact expected simulation error. The runner checks for the expected confirmed error, unchanged token balances, an advanced nonce and a network fee paid in lamports. It also verifies every confirmed wire packet against its signed bytes.

### Reproduction

Select **Actions → Epoch boundary → Run workflow**. Changes to the runner or workflow on main also start the experiment. The workflow uses Node 24, public Edgenet RPC and faucet tokens. No credentials or mainnet assets are required. A run can take two epochs. The genesis hash is pinned so a cluster reset requires review.

The runner executes `node epoch.mjs prepare`, `node epoch.mjs observe` and `node epoch.mjs finish` in the same temporary directory. For a local run use the exact npm install command in [the workflow](.github/workflows/epoch.yml) and a new directory. Never publish pending packets. If a submission times out, inspect logged transaction IDs before starting another run.

[Token-2022 fee schedule](https://github.com/solana-program/token-2022/blob/main/program/src/extension/transfer_fee/processor.rs) · [Transfer checks](https://github.com/solana-program/token-2022/blob/main/program/src/processor.rs) · [Durable nonce semantics](https://solana.com/developers/docs/core/transactions/durable-nonces)

This is a functional comparison of one schedule, mint and cluster build. It does not measure performance distributions or establish security properties.

### Historical RPC comparison

[Run 50542712043](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50542712043) · [Observations](results/rpc-50542712043.json)

Run `node rpc.mjs` with Node 24. This read-only probe records differences even when the job completes successfully. All 12 mint history IDs appeared in order with page sizes 2 and 3. The until cursor was exclusive. Each of eight transfer receipts matched its status, history and original wire hash, including two expected errors. All eight slots were distinct.

Encoding arrays record slot/error match, fee match, CU match, log count or JS type, and equality of logs with base64. Block arrays record wire hash found, log count or type, and log equality. Every log field was a non-array of type object, consistent with null. This probe cannot distinguish null from a JSON object. [RPC documentation](https://solana.com/docs/rpc/json-structures) allows null when log recording is disabled.
