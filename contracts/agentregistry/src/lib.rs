#![no_std]

mod error;
mod identity;
mod receipt;
mod reputation;
mod storage;
mod types;

pub use error::Error;

use soroban_sdk::{
    contract, contractimpl, Address, Bytes, BytesN, Env, Vec,
};
use types::{Flag, Identity, Receipt, ReputationScore};
use storage::{
    bump_identity, bump_receipt, bump_score, get_flag,
    get_score_raw, get_top_index, set_flag, set_identity, set_receipt, set_score,
    update_top_index,
};
use reputation::recompute_score;

#[contract]
pub struct AgentRegistry;

#[contractimpl]
impl AgentRegistry {
    /// One-time initialization — stores admin address
    pub fn init(env: Env, admin: Address) {
        if env.storage().instance().has(&storage::KEY_ADMIN) {
            panic!("already initialized");
        }
        env.storage()
            .instance()
            .set(&storage::KEY_ADMIN, &admin);
    }

    /// Register an identity. Caller proves key possession via require_auth.
    pub fn register(
        env: Env,
        id: Address,
        kind: u32,
        metadata: Bytes,
    ) -> Result<(), Error> {
        if kind > 2 {
            return Err(Error::InvalidKind);
        }
        if metadata.len() > 2048 {
            return Err(Error::MetadataTooLarge);
        }
        if storage::get_identity(&env, &id).is_some() {
            return Err(Error::AlreadyRegistered);
        }
        id.require_auth();

        let ident = Identity {
            id: id.clone(),
            kind,
            metadata,
            registered: env.ledger().timestamp(),
            active: true,
        };
        set_identity(&env, &id, &ident);
        bump_identity(&env, &id);

        // Initialize score record
        let score = ReputationScore {
            identity: id.clone(),
            total_receipts: 0,
            successes: 0,
            failures: 0,
            flags_received: 0,
            volume_stroops: 0,
            score: 0,
            last_updated: env.ledger().timestamp(),
        };
        set_score(&env, &id, &score);

        env.events().publish(
            (soroban_sdk::symbol_short!("ident_reg"),),
            (id, kind),
        );
        Ok(())
    }

    /// Post a dual-signed receipt. Validates signatures and updates scores.
    pub fn post_receipt(env: Env, receipt: Receipt) -> Result<BytesN<32>, Error> {
        // Verify receipt id matches canonical hash
        let canonical = receipt::canonical_bytes(&env, &receipt);
        let receipt_id: BytesN<32> = env.crypto().sha256(&canonical).into();

        if storage::get_receipt(&env, &receipt_id).is_some() {
            return Err(Error::DuplicateReceipt);
        }

        // Verify timestamp within ±10 minutes (600 seconds) of ledger time
        let ledger_ts = env.ledger().timestamp();
        let diff = if ledger_ts > receipt.ts {
            ledger_ts - receipt.ts
        } else {
            receipt.ts - ledger_ts
        };
        if diff > 600 {
            return Err(Error::OutOfTimeWindow);
        }

        // Verify both signatures over canonical bytes
        let payer_ident = storage::get_identity(&env, &receipt.payer)
            .ok_or(Error::NotRegistered)?;
        let payee_ident = storage::get_identity(&env, &receipt.payee)
            .ok_or(Error::NotRegistered)?;

        // Extract public keys from metadata (first 32 bytes = ed25519 pubkey)
        let payer_pubkey = identity::extract_pubkey(&env, &payer_ident.metadata)?;
        let payee_pubkey = identity::extract_pubkey(&env, &payee_ident.metadata)?;

        env.crypto().ed25519_verify(&payer_pubkey, &canonical, &receipt.payer_sig);
        env.crypto().ed25519_verify(&payee_pubkey, &canonical, &receipt.payee_sig);

        // Store receipt
        set_receipt(&env, &receipt_id, &receipt);
        bump_receipt(&env, &receipt_id);

        // Update scores for both payer and payee
        let mut payer_score = get_score_raw(&env, &receipt.payer);
        payer_score.total_receipts += 1;
        if receipt.outcome == 0 {
            payer_score.successes += 1;
        } else {
            payer_score.failures += 1;
        }
        payer_score.volume_stroops += receipt.amount;
        payer_score.last_updated = ledger_ts;
        payer_score.score = recompute_score(&payer_score);
        set_score(&env, &receipt.payer, &payer_score);
        bump_score(&env, &receipt.payer);

        let mut payee_score = get_score_raw(&env, &receipt.payee);
        payee_score.total_receipts += 1;
        if receipt.outcome == 0 {
            payee_score.successes += 1;
        } else {
            payee_score.failures += 1;
        }
        payee_score.volume_stroops += receipt.amount;
        payee_score.last_updated = ledger_ts;
        payee_score.score = recompute_score(&payee_score);
        set_score(&env, &receipt.payee, &payee_score);
        bump_score(&env, &receipt.payee);

        // Update top index for payee (services get discovered)
        update_top_index(&env, &receipt.payee, payee_score.score);

        env.events().publish(
            (soroban_sdk::symbol_short!("receipt"),),
            (receipt_id.clone(), receipt.payer, receipt.payee, receipt.outcome),
        );

        Ok(receipt_id)
    }

    /// File a flag. Caller must be payer or payee and within 24h window.
    pub fn flag_receipt(
        env: Env,
        receipt_id: BytesN<32>,
        flag: Flag,
    ) -> Result<(), Error> {
        let receipt = storage::get_receipt(&env, &receipt_id).ok_or(Error::NotRegistered)?;

        let caller = flag.flagger.clone();
        caller.require_auth();

        if caller != receipt.payer && caller != receipt.payee {
            return Err(Error::NotPartyToReceipt);
        }

        // 24-hour window
        if env.ledger().timestamp() - receipt.ts > 86400 {
            return Err(Error::OutOfTimeWindow);
        }

        if get_flag(&env, &receipt_id).is_some() {
            return Err(Error::DuplicateReceipt); // reuse error for duplicate flag
        }

        set_flag(&env, &receipt_id, &flag);

        // Update payee's score: increment flags_received, demote if was success
        let flagged_address = if caller == receipt.payer {
            receipt.payee.clone()
        } else {
            receipt.payer.clone()
        };
        let mut score = get_score_raw(&env, &flagged_address);
        score.flags_received += 1;
        if receipt.outcome == 0 {
            if score.successes > 0 {
                score.successes -= 1;
            }
            if score.failures < u64::MAX {
                score.failures += 1;
            }
        }
        score.last_updated = env.ledger().timestamp();
        score.score = recompute_score(&score);
        set_score(&env, &flagged_address, &score);
        bump_score(&env, &flagged_address);
        update_top_index(&env, &flagged_address, score.score);

        env.events().publish(
            (soroban_sdk::symbol_short!("flagged"),),
            (receipt_id, caller, flag.reason_code),
        );
        Ok(())
    }

    // --- Read views ---

    pub fn get_identity(env: Env, id: Address) -> Option<Identity> {
        let ident = storage::get_identity(&env, &id)?;
        bump_identity(&env, &id);
        Some(ident)
    }

    pub fn get_receipt(env: Env, receipt_id: BytesN<32>) -> Option<Receipt> {
        let r = storage::get_receipt(&env, &receipt_id)?;
        bump_receipt(&env, &receipt_id);
        Some(r)
    }

    pub fn get_score(env: Env, id: Address) -> ReputationScore {
        get_score_raw(&env, &id)
    }

    pub fn list_receipts(
        env: Env,
        id: Address,
        _cursor: Option<u64>,
        limit: u32,
    ) -> Vec<BytesN<32>> {
        storage::list_receipts_for(&env, &id, limit)
    }

    pub fn top_providers(
        env: Env,
        _kind: u32,
        _category: Option<Bytes>,
        limit: u32,
    ) -> Vec<Address> {
        get_top_index(&env, limit)
    }
}
