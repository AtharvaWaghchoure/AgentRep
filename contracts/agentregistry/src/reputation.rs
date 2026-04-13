use crate::types::ReputationScore;

/// Recompute score from cached counters. O(1).
/// Returns u32 where 500 = 5.00
///
/// Formula:
///   raw_success_rate = successes / max(1, total_receipts)
///   flag_penalty     = min(1.0, flags_received / max(1, total_receipts) * 3)
///   volume_factor    = min(1.0, log10(1 + volume_usdc) / 3)  [approx]
///   base_score       = (raw_success_rate * 0.7 + volume_factor * 0.3) * 5.0
///   score            = base_score * (1 - flag_penalty)
///
/// All math in u32/i128 fixed-point to avoid floats in no_std.
pub fn recompute_score(s: &ReputationScore) -> u32 {
    let total = s.total_receipts.max(1);

    // success_rate * 1000 (0..1000)
    let success_rate_1000 = (s.successes * 1000 / total) as u32;

    // volume_factor: log10(1 + volume_usdc) / 3, capped at 1.0
    // volume_stroops = amount in stroops (1 USDC = 10^7 stroops)
    let volume_usdc = (s.volume_stroops / 10_000_000).max(0) as u64;
    let log_val = integer_log10(1 + volume_usdc) as u32; // 0..~18
    let volume_factor_1000 = ((log_val * 1000) / 3).min(1000);

    // base_score * 1000: (rate*0.7 + vol*0.3) * 5
    let base_1000 = (success_rate_1000 * 700 + volume_factor_1000 * 300) / 1000;
    let base_score_500 = (base_1000 * 5) / 10; // 0..500

    // flag_penalty * 1000: min(1000, flags/total * 3000)
    let flag_penalty_1000 = ((s.flags_received * 3000 / total) as u32).min(1000);

    // final = base * (1 - flag_penalty)
    let final_500 = base_score_500 * (1000 - flag_penalty_1000) / 1000;

    final_500.min(500)
}

/// Integer base-10 logarithm floor. Returns 0 for n=0.
fn integer_log10(n: u64) -> u64 {
    if n == 0 {
        return 0;
    }
    let mut v = n;
    let mut result = 0u64;
    while v >= 10 {
        v /= 10;
        result += 1;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::ReputationScore;
    use soroban_sdk::Address;

    fn make_score(total: u64, success: u64, failures: u64, flags: u64, vol: i128) -> ReputationScore {
        use soroban_sdk::testutils::Address as _;
        let env = soroban_sdk::Env::default();
        ReputationScore {
            identity: Address::generate(&env),
            total_receipts: total,
            successes: success,
            failures,
            flags_received: flags,
            volume_stroops: vol,
            score: 0,
            last_updated: 0,
        }
    }

    #[test]
    fn perfect_score() {
        let s = make_score(10, 10, 0, 0, 1_000_000_000);
        let result = recompute_score(&s);
        assert!(result > 400, "expected high score, got {}", result);
    }

    #[test]
    fn zero_receipts() {
        let s = make_score(0, 0, 0, 0, 0);
        assert_eq!(recompute_score(&s), 0);
    }

    #[test]
    fn flagged_score_drops() {
        let base = make_score(10, 10, 0, 0, 100_000_000);
        let flagged = make_score(10, 10, 0, 3, 100_000_000);
        assert!(recompute_score(&flagged) < recompute_score(&base));
    }

    #[test]
    fn log10_check() {
        assert_eq!(integer_log10(1), 0);
        assert_eq!(integer_log10(9), 0);
        assert_eq!(integer_log10(10), 1);
        assert_eq!(integer_log10(100), 2);
        assert_eq!(integer_log10(1000), 3);
    }
}
