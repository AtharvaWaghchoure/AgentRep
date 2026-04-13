import { createHash } from "crypto"; // used for receiptId

export interface CanonicalReceiptFields {
  amount: bigint;
  endpoint: string;
  requestHash: string; // hex
  outcome: number;
  ts: number;
  kind: number;
  callCount: number;
}

/**
 * Canonical bytes for receipt signing — must match the Soroban contract's
 * `canonical_bytes()` function exactly.
 *
 * Layout: amount(16 LE) | endpoint(bytes) | requestHash(32) | outcome(4 LE) | ts(8 LE) | kind(4 LE) | callCount(4 LE)
 */
export function canonicalReceiptBytes(r: CanonicalReceiptFields): Buffer {
  const parts: Buffer[] = [];

  // amount as 16-byte little-endian
  const amtBuf = Buffer.alloc(16);
  const amtBigInt = r.amount;
  // Write as two u64 little-endian halves
  const lo = amtBigInt & 0xFFFFFFFFFFFFFFFFn;
  const hi = (amtBigInt >> 64n) & 0xFFFFFFFFFFFFFFFFn;
  amtBuf.writeBigUInt64LE(lo, 0);
  amtBuf.writeBigUInt64LE(hi, 8);
  parts.push(amtBuf);

  // endpoint as utf8 bytes
  parts.push(Buffer.from(r.endpoint, "utf8"));

  // request_hash as 32 bytes
  parts.push(Buffer.from(r.requestHash.replace(/^0x/, ""), "hex"));

  // outcome 4 bytes LE
  const outBuf = Buffer.alloc(4);
  outBuf.writeUInt32LE(r.outcome, 0);
  parts.push(outBuf);

  // ts 8 bytes LE
  const tsBuf = Buffer.alloc(8);
  tsBuf.writeBigUInt64LE(BigInt(r.ts), 0);
  parts.push(tsBuf);

  // kind 4 bytes LE
  const kindBuf = Buffer.alloc(4);
  kindBuf.writeUInt32LE(r.kind, 0);
  parts.push(kindBuf);

  // callCount 4 bytes LE
  const ccBuf = Buffer.alloc(4);
  ccBuf.writeUInt32LE(r.callCount, 0);
  parts.push(ccBuf);

  return Buffer.concat(parts);
}

export function receiptId(fields: CanonicalReceiptFields): string {
  const bytes = canonicalReceiptBytes(fields);
  return createHash("sha256").update(bytes).digest("hex");
}

export function signCanonical(
  fields: CanonicalReceiptFields,
  keypair: import("@stellar/stellar-sdk").Keypair
): string {
  const bytes = canonicalReceiptBytes(fields);
  // Sign the canonical bytes directly — the contract's ed25519_verify
  // verifies against the raw canonical bytes (not a pre-hash).
  const sig = keypair.sign(bytes);
  return Buffer.from(sig).toString("hex");
}

export function requestHash(endpoint: string, params?: Record<string, unknown>): string {
  const data = JSON.stringify({ endpoint, params: params ?? {} });
  return createHash("sha256").update(data).digest("hex");
}
