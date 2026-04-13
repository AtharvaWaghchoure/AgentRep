use soroban_sdk::{Bytes, Env};
use crate::types::Receipt;

/// Canonical bytes for signing: deterministic encoding of the receipt fields
/// that both parties sign over.
///
/// Layout (fixed fields only, no sigs):
///   payer address bytes (32) | payee address bytes (32) | amount (16 LE) |
///   endpoint bytes | request_hash (32) | outcome (4 LE) | ts (8 LE)
pub fn canonical_bytes(env: &Env, r: &Receipt) -> Bytes {
    let mut buf = Bytes::new(env);

    // Encode amount as 16 bytes little-endian
    let amount_bytes = r.amount.to_le_bytes();
    buf.extend_from_array(&amount_bytes);

    // endpoint
    buf.append(&r.endpoint);

    // request_hash
    buf.append(&r.request_hash.clone().into());

    // outcome as 4 bytes LE
    buf.extend_from_array(&r.outcome.to_le_bytes());

    // ts as 8 bytes LE
    buf.extend_from_array(&r.ts.to_le_bytes());

    // kind + call_count
    buf.extend_from_array(&r.kind.to_le_bytes());
    buf.extend_from_array(&r.call_count.to_le_bytes());

    buf
}
