#![allow(unused)]

use soroban_sdk::{contracttype, Address, Bytes, BytesN};

#[contracttype]
#[derive(Clone, Debug)]
pub struct Identity {
    pub id: Address,
    pub kind: u32,       // 0=agent, 1=service, 2=human
    pub metadata: Bytes, // CBOR: { name, description, endpoint?, pubkey_hex }
    pub registered: u64,
    pub active: bool,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Receipt {
    pub payer: Address,
    pub payee: Address,
    pub amount: i128,        // stroops
    pub endpoint: Bytes,     // canonical URL bytes
    pub request_hash: BytesN<32>,
    pub outcome: u32,        // 0=success, 1=failure, 2=disputed
    pub kind: u32,           // 0=x402, 1=mpp_session
    pub call_count: u32,
    pub ts: u64,
    pub payer_sig: BytesN<64>,
    pub payee_sig: BytesN<64>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Flag {
    pub receipt_id: BytesN<32>,
    pub flagger: Address,
    pub reason_code: u32, // 0=NoResponse 1=GarbageOutput 2=Wrong 3=Malicious 4=Other
    pub evidence: Bytes,
    pub ts: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct ReputationScore {
    pub identity: Address,
    pub total_receipts: u64,
    pub successes: u64,
    pub failures: u64,
    pub flags_received: u64,
    pub volume_stroops: i128,
    pub score: u32, // 0..500 (fixed-point: 472 = 4.72)
    pub last_updated: u64,
}
