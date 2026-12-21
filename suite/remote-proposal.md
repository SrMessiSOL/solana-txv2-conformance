# Preserve TxV2 cursors in remote address history

## Reproduction on Surfpool 1.11.0

A client can receive a valid TxV2 ID in getSignaturesForAddress, then receive -32602 when passing that ID back as before or until. The same call succeeds directly against both upstreams. [Recorded comparison](https://github.com/SrMessiSOL/solana-txv2-conformance/actions/runs/50735670006).

On Edgenet the ID in slot 920058 returned five older rows with before and three newer rows with until. Both Surfpool requests ended before a history request reached the relay. A Base58 control reached the provider in both directions.

## Proposed scope

- Accept canonical 64-character lowercase hex TxV2 IDs in remote-backed pagination alongside valid legacy Base58 signatures. Keep validation for malformed strings, limits and addresses. Preserve the local-only contract.
- Keep the original string through local boundary selection. Preserve the existing fork cutoff and commitment checks. Forward the canonical ID unchanged in JSON instead of converting it into a legacy Signature. Apply this to cursors supplied by the caller and to the final ID of an upstream page.
- Leave transaction decoding, submission, WebSocket subscriptions and status methods for separate changes. No new local execution support is implied.

## Acceptance tests

Use an in-process upstream fixture with mixed Base58 and hexadecimal IDs, including entries sharing a slot. Assert the exact before and until strings received, exclusive boundaries, ordering, limits, absence of duplicates, and no post-fork records. Exercise local-to-remote pagination and a continuation page ending in a TxV2 ID. Preserve existing Base58 tests and reject malformed input before forwarding.

Implementation references at [RPC validation](https://github.com/solana-foundation/surfpool/blob/5064a403991ae1b4ab70ba9755c711c60e15262d/crates/core/src/rpc/full.rs#L2430-L2469), [remote parameters](https://github.com/solana-foundation/surfpool/blob/5064a403991ae1b4ab70ba9755c711c60e15262d/crates/core/src/surfnet/remote.rs#L782-L806) and [history merge](https://github.com/solana-foundation/surfpool/blob/5064a403991ae1b4ab70ba9755c711c60e15262d/crates/core/src/surfnet/locker.rs#L1159-L1185).
