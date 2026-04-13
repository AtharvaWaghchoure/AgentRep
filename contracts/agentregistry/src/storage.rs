use soroban_sdk::{symbol_short, Address, BytesN, Env, Symbol, Vec};

use crate::types::{Flag, Identity, Receipt, ReputationScore};

pub const KEY_ADMIN: Symbol = symbol_short!("ADMIN");

// Storage key constructors
fn key_identity(id: &Address) -> (Symbol, Address) {
    (symbol_short!("IDENT"), id.clone())
}
fn key_receipt(id: &BytesN<32>) -> (Symbol, BytesN<32>) {
    (symbol_short!("RCPT"), id.clone())
}
fn key_score(id: &Address) -> (Symbol, Address) {
    (symbol_short!("SCORE"), id.clone())
}
fn key_flag(receipt_id: &BytesN<32>) -> (Symbol, BytesN<32>) {
    (symbol_short!("FLAG"), receipt_id.clone())
}
fn key_rcpt_list(id: &Address) -> (Symbol, Address) {
    (symbol_short!("RLIST"), id.clone())
}
fn key_top() -> Symbol {
    symbol_short!("TOP")
}

// TTL bumps (ledgers)
const BUMP_AMOUNT: u32 = 100_000;   // ~200 days at 5s/ledger
const BUMP_THRESHOLD: u32 = 50_000;

pub fn set_identity(env: &Env, id: &Address, ident: &Identity) {
    env.storage().persistent().set(&key_identity(id), ident);
}
pub fn get_identity(env: &Env, id: &Address) -> Option<Identity> {
    env.storage().persistent().get(&key_identity(id))
}
pub fn bump_identity(env: &Env, id: &Address) {
    env.storage()
        .persistent()
        .extend_ttl(&key_identity(id), BUMP_THRESHOLD, BUMP_AMOUNT);
}

pub fn set_receipt(env: &Env, id: &BytesN<32>, r: &Receipt) {
    env.storage().persistent().set(&key_receipt(id), r);
    // Append to payer and payee lists
    append_receipt_list(env, &r.payer, id);
    append_receipt_list(env, &r.payee, id);
}
pub fn get_receipt(env: &Env, id: &BytesN<32>) -> Option<Receipt> {
    env.storage().persistent().get(&key_receipt(id))
}
pub fn bump_receipt(env: &Env, id: &BytesN<32>) {
    env.storage()
        .persistent()
        .extend_ttl(&key_receipt(id), BUMP_THRESHOLD, BUMP_AMOUNT);
}

pub fn set_score(env: &Env, id: &Address, s: &ReputationScore) {
    env.storage().persistent().set(&key_score(id), s);
}
pub fn get_score_raw(env: &Env, id: &Address) -> ReputationScore {
    env.storage()
        .persistent()
        .get(&key_score(id))
        .unwrap_or(ReputationScore {
            identity: id.clone(),
            total_receipts: 0,
            successes: 0,
            failures: 0,
            flags_received: 0,
            volume_stroops: 0,
            score: 0,
            last_updated: env.ledger().timestamp(),
        })
}
pub fn bump_score(env: &Env, id: &Address) {
    if env.storage().persistent().has(&key_score(id)) {
        env.storage()
            .persistent()
            .extend_ttl(&key_score(id), BUMP_THRESHOLD, BUMP_AMOUNT);
    }
}

pub fn set_flag(env: &Env, receipt_id: &BytesN<32>, flag: &Flag) {
    env.storage()
        .persistent()
        .set(&key_flag(receipt_id), flag);
    env.storage()
        .persistent()
        .extend_ttl(&key_flag(receipt_id), BUMP_THRESHOLD, BUMP_AMOUNT);
}
pub fn get_flag(env: &Env, receipt_id: &BytesN<32>) -> Option<Flag> {
    env.storage().persistent().get(&key_flag(receipt_id))
}

fn append_receipt_list(env: &Env, id: &Address, receipt_id: &BytesN<32>) {
    let k = key_rcpt_list(id);
    let mut list: Vec<BytesN<32>> = env
        .storage()
        .persistent()
        .get(&k)
        .unwrap_or_else(|| Vec::new(env));
    list.push_back(receipt_id.clone());
    env.storage().persistent().set(&k, &list);
    env.storage()
        .persistent()
        .extend_ttl(&k, BUMP_THRESHOLD, BUMP_AMOUNT);
}

pub fn list_receipts_for(env: &Env, id: &Address, limit: u32) -> Vec<BytesN<32>> {
    let k = key_rcpt_list(id);
    let list: Vec<BytesN<32>> = env
        .storage()
        .persistent()
        .get(&k)
        .unwrap_or_else(|| Vec::new(env));
    // return last `limit` entries
    let len = list.len();
    let start = if len > limit { len - limit } else { 0 };
    let mut result = Vec::new(env);
    for i in start..len {
        result.push_back(list.get(i).unwrap());
    }
    result
}

/// Maintain a small sorted top-providers index (max 50 entries)
pub fn update_top_index(env: &Env, id: &Address, score: u32) {
    let k = key_top();
    let mut list: Vec<(u32, Address)> = env
        .storage()
        .persistent()
        .get(&k)
        .unwrap_or_else(|| Vec::new(env));

    // Remove existing entry for this address
    let mut new_list: Vec<(u32, Address)> = Vec::new(env);
    for i in 0..list.len() {
        let (s, a) = list.get(i).unwrap();
        if a != *id {
            new_list.push_back((s, a));
        }
    }

    // Insert in sorted position (descending by score)
    let mut inserted = false;
    let mut final_list: Vec<(u32, Address)> = Vec::new(env);
    for i in 0..new_list.len() {
        let (s, a) = new_list.get(i).unwrap();
        if !inserted && score >= s {
            final_list.push_back((score, id.clone()));
            inserted = true;
        }
        final_list.push_back((s, a));
    }
    if !inserted {
        final_list.push_back((score, id.clone()));
    }

    // Trim to 50
    let max = 50u32;
    if final_list.len() > max {
        let mut trimmed: Vec<(u32, Address)> = Vec::new(env);
        for i in 0..max {
            trimmed.push_back(final_list.get(i).unwrap());
        }
        env.storage().persistent().set(&k, &trimmed);
    } else {
        env.storage().persistent().set(&k, &final_list);
    }
    env.storage()
        .persistent()
        .extend_ttl(&k, BUMP_THRESHOLD, BUMP_AMOUNT);
}

pub fn get_top_index(env: &Env, limit: u32) -> Vec<Address> {
    let k = key_top();
    let list: Vec<(u32, Address)> = env
        .storage()
        .persistent()
        .get(&k)
        .unwrap_or_else(|| Vec::new(env));
    let take = limit.min(list.len());
    let mut result = Vec::new(env);
    for i in 0..take {
        let (_, a) = list.get(i).unwrap();
        result.push_back(a);
    }
    result
}
