use soroban_sdk::{Bytes, BytesN, Env};
use crate::error::Error;

/// Extract 32-byte ed25519 public key from identity metadata.
/// Convention: metadata starts with 32 raw bytes of the ed25519 public key,
/// followed by optional JSON/CBOR metadata.
pub fn extract_pubkey(env: &Env, metadata: &Bytes) -> Result<BytesN<32>, Error> {
    if metadata.len() < 32 {
        return Err(Error::InvalidSignature);
    }
    let mut arr = [0u8; 32];
    for i in 0..32 {
        arr[i] = metadata.get(i as u32).unwrap();
    }
    Ok(BytesN::from_array(env, &arr))
}
