# Prior-art review | 2026-12-19

Companion to [the coverage map](RESEARCH-MAP.md). Research only. No new experiment, RPC traffic, simulation, or transaction. Public evidence supports a candidate question, not a priority claim.

## A. Historical mint state

- [Solana Foundation example review #730](https://github.com/solana-foundation/program-examples/pull/730) describes the existing LiteSVM coverage and proposed activation checks. The PR is closed unmerged.
- [Ordered replay tests](https://github.com/avariceJS/memecoin-ai/blob/2f8da5f92da521b511e0d4fb20205981a000cab5/tests/test_history.py#L69-L85) explicitly replace a pending schedule, advance through an epoch and check eventual activation. [Replay implementation](https://github.com/avariceJS/memecoin-ai/blob/2f8da5f92da521b511e0d4fb20205981a000cab5/src/memecoin_ai/history.py#L190-L202) starts with account data and applies ordered updates.
- [Slot-aware schedule selection](https://github.com/0xSHKWON/solana-sandwich-detector/pull/21) selects between two available schedules. [Historical account archives](https://www.alchemy.com/blog/solana-account-archive) offer another source where supported. No Edgenet availability assumed.

Decision: skip a generic multi-epoch rerun. An archive or complete ordered history can change what is knowable.

## B. Indexer recovery

- [Foundation guidance](https://solana.com/upgrades/post-quantum-transaction-signing) describes the transaction version ceiling.
- [Yog-Sothoth #155](https://github.com/sicotjeanvivien/yog-sothoth/pull/155) documents a v1 refusal, fixture and retry classification. Its reported impact is project-specific.
- [Microscope](https://github.com/solana-foundation/solana-microscope/blob/bcf625bda7b3409fd731250a08d490c435fe5223/README.md#L437-L442) describes quarantine and cursor advancement. This is a documented policy, not evidence that a later upgrade automatically restores every quarantined record.
- [Our replay](results/replay-50549797555.json) repeats known records. It does not measure backfill completeness.

Decision: reserve as an integration question. Require a named supported upgrade path, retained source and explicit completeness contract before testing. Generic duplicate replay is covered.

## C. Cross-epoch settlement

- [Kora](https://github.com/solana-foundation/kora/blob/main/crates/lib/src/token/spl_token_2022.rs#L96-L115) uses the larger applicable estimate before a pending fee activates.
- [CoW #5064](https://github.com/cowprotocol/services/pull/5064) handles active, pending and retired fees at quote and settlement decision points.
- [PostOak Labs art-715](https://github.com/PostOakLabs/ainumbers/blob/0ddc340281979cc672291c03b07781dba583c34b/chaingraph/art-715-token2022-transfer-fee-reconciler.md) requires both schedules and covers mismatched verification and execution epochs. [Tests](https://github.com/PostOakLabs/ainumbers/pull/2401).
- [Onchain Data MCP](https://github.com/madlabs-tech/onchain-data-mcp/blob/c75576585761360f894cb227244a0ed3b3ba43c5/crates/protocols/src/solana/tx.rs#L382-L415) infers aggregate withholding from gross inflows and balance growth under stated conditions.

Decision: skip basic expected-versus-realized and fee-selection comparisons.

## Candidate at the intersection of A and C

Given a successful batch of plain TransferChecked instructions on one mint and a known aggregate withheld delta, when is the ordered fee vector uniquely recoverable without the historical fee configuration? Which minimum additional observation resolves an ambiguous allocation?

Scope: fixed configuration during each batch, same source and destination, no other balance changes, no explicit fee fields, known gross amounts and token balance deltas. Mint address, signatures and slots identify records but do not supply the missing schedule by themselves. Exclude any external lookup revealing the answer during blind classification. This is an accounting question independent of transaction version.

[Existing evidence](results/batch-50549230493.jsonl) includes two different mints with the same gross vector and aggregate net. It demonstrates ambiguity under this projection only. It does not establish that the entire receipts are identical or that the historical schedule is lost on chain.

A useful output would distinguish a unique fee allocation, several compatible allocations with per-instruction ranges, and inconsistent observations. Several schedules may imply the same allocation. A second phase could disclose a separate receipt from the same fee period, then the historical config, and record which ambiguity disappears. Use archived receipts first. Stop if a public tool already computes these alternatives under the same missing-data assumptions, or if the only contribution would be repeating our two-mint example.

## Search scope

Public GitHub code, tests and PR bodies including work outside Edgenet. Terms included SetTransferFee, olderTransferFee, TransferCheckedWithFee, historical, backfill, withheld, per instruction, ambiguous, inverse, epoch boundary, durable nonce, maxSupportedTransactionVersion, unsupported_version, checkpoint, -32015. Inspected false positives such as unrelated signature withholding. Two web search engines queried public X posts with related terms. No reliable relevant post retrieved. Search does not cover private work, unindexed branches or all X activity. No claim that any project named above has a defect.
