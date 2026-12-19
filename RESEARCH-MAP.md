# Edgenet and TxV2 public coverage map

Snapshot 2026-12-19. Scope is application interoperability, SDKs and accounting. This is a deduplication aid. A PR establishes public work on a question even if unmerged. Documentation establishes intended behavior. Repository reports describe author observations unless independently reproduced here. No negative search establishes priority.

## Questions with public precedents

| Question | Evidence and scope | Decision |
|---|---|---|
| What does TxV2 change for RPC clients? | [Foundation guidance](https://solana.com/upgrades/post-quantum-transaction-signing), [SIMD-0759](https://github.com/solana-foundation/solana-improvement-documents/pull/759), [transaction IDs discussion](https://github.com/solana-foundation/SRFCs/discussions/19), [Agave prototype](https://github.com/anza-xyz/agave-block-production/pull/131). A proposal and a development build can differ. | Treat as baseline |
| Do typed transactions decode and round-trip? | Kit [envelope](https://github.com/anza-xyz/kit/pull/2278) and [end-to-end tests](https://github.com/anza-xyz/kit/pull/2280), [web3.js](https://github.com/solana-foundation/solana-web3.js/pull/4135), [Blueshift Rust fork](https://github.com/blueshift-gg/solana-sdk/pull/2). | Already tested here |
| How do clients find and confirm transactions? | [Kit IDs](https://github.com/anza-xyz/kit/pull/2284), Nyk [RPC types](https://github.com/anza-xyz/kit/pull/2298) and [waiters](https://github.com/anza-xyz/kit/pull/2299), [Explorer](https://github.com/solana-foundation/explorer/pull/1576), [Inspector](https://github.com/solana-foundation/explorer/pull/1578). | Retain lookup results as regression fixtures |
| What are the size and fee rules? | [Curbline conformance cases 4 and 12](https://github.com/augustesirois/curbline/blob/main/docs/CONFORMANCE.md), [Kit size accounting](https://github.com/anza-xyz/kit/pull/2290), [zero priority fee](https://github.com/anza-xyz/kit/pull/2304), [RPC payload options](https://github.com/apfitzge/agave/pull/20). | Covered |
| What about mixed signers, co-signing, CPI, delegation and nonces? | [Curbline cases 1–10](https://github.com/augustesirois/curbline/blob/main/docs/CONFORMANCE.md), [Bunker Mode 2-of-2 demo](https://github.com/Solizardking/bunker-mode/pull/18). This demo differs from program-enforced multisig. | Covered at feature level |
| How do wallets migrate accounts and authorities? | [Nyk migration](https://github.com/0xNyk/solana-pq-migrate) includes stake/nonce authorities, token extensions, Squads vault detection and migration checkpoints. [Readiness](https://github.com/0xNyk/solana-pq-readiness) combines static review with selected live proofs. [Radar](https://github.com/0xcf02/solana-quantum-radar) classifies accounts. | Do not infer live coverage from a scanner |
| Are wallets and apps using TxV2? | [Airlock](https://github.com/tiago18c/airlock/pull/359), [PQ Consumer Wallet](https://github.com/frennadev/PQ-Consumer-wallet/pull/20), [Phoenix CLOB](https://github.com/anselsol/phoenix-test-pq), [Wormhole ATA PR](https://github.com/wormhole-foundation/wormhole-sdk-ts/pull/1059), [Light Protocol PR](https://github.com/Lightprotocol/light-protocol/pull/2399). | Integration work exists |
| Payment receipts, swaps and timing? | [Qavvi](https://github.com/qavvi/qavvi-agent-kit) reports 32 paired transfers, signed receipts and a swap. [x402 Doctor](https://github.com/Fizzl13/x402-doctor/pull/796), [Presign Guard](https://github.com/Fizzl13/presign-guard/pull/353). | Basic settlement checks already covered |
| Can larger payloads support real applications? | [One-TX Arcade](https://github.com/hzpwe/one-tx-arcade/pull/1), [Blobmind](https://github.com/etherblobs/blobmind), [Playground](https://github.com/hzpwe/edgenet-playground). | Demos exist |

## Our evidence and boundaries

- [Epoch projections](results/epoch-102-104-reconciliation.json), [fee terms](results/terms-50549005043.json), [batch rounding](results/batch-50549230493.jsonl), [controls](results/controls-50545814921.jsonl). These compare realized balances with projections. No claim of a protocol defect.
- [SDK readers](results/experimental-50547135422.json) and [recompilation](results/recompile-50547870796.json). Reading original bytes differs from rebuilding a message.
- [Offline replay](results/replay-50549797555.json) reused 30 transactions with known keys. [Blind mapping](results/resolution-50550264306.json) had access to a mixed set containing lookup IDs. [Isolated signatures](results/signature-only-50550475271.json) tested two RPC methods. These runs do not establish public RPC throughput or crash recovery.

## Open question for review only

Can an indexer resume historical ingestion across an SDK upgrade after an unsupported-version block, without skipping any unrelated legacy records or duplicating earlier entries? The RPC version error itself is documented. Migration checkpoints and our duplicate replay answer different questions. Generic indexer checkpointing is established work. Require a named client, an explicit recovery contract, a public mixed-block fixture or labeled local equivalent, and a check of the client's existing tests before scheduling work. Stop if the only delta is another sample or higher volume.

## Search log and admission rule

GitHub repository, PR and source queries used Edgenet, edgenet.solana.com, SIMD-0759, TxV2, typed signers, ML-DSA, getBlock, maxSupportedTransactionVersion, checkpoint, backfill, reindex and project names. Also reviewed project docs and prior runs. Public X search did not yield enough verifiable material. Private work, unindexed branches and unpublished testing remain unknown. This is a dated snapshot.

Before new work record the question, closest prior test and URL, remaining observable difference, decision affected, expected result, smallest fixture and stop condition. If documentation already answers it, label it replication or skip it. Recheck upstream issues, PRs, branches and release notes for the specific client. Separate published plans, executable tests, live receipts and independently reproduced results.
