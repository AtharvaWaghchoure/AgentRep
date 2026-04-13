export interface Identity {
  id: string;          // Stellar address
  kind: 0 | 1 | 2;    // 0=agent, 1=service, 2=human
  name: string;
  description?: string;
  endpoint?: string;
  registered: number;
  active: boolean;
}

export interface Receipt {
  id: string;          // hex-encoded 32-byte hash
  payer: string;
  payee: string;
  amount: bigint;      // stroops
  endpoint: string;
  requestHash: string; // hex
  outcome: 0 | 1 | 2; // 0=success, 1=failure, 2=disputed
  kind: 0 | 1;         // 0=x402, 1=mpp_session
  callCount: number;
  ts: number;
  payerSig: string;    // hex-encoded 64 bytes
  payeeSig: string;
}

export interface ReputationScore {
  identity: string;
  totalReceipts: number;
  successes: number;
  failures: number;
  flagsReceived: number;
  volumeStroops: bigint;
  score: number;        // 0..500 (fixed-point: 472 = 4.72)
  scoreFloat: number;   // convenience: score / 100
  lastUpdated: number;
}

export interface FlagReason {
  code: 0 | 1 | 2 | 3 | 4; // NoResponse=0, GarbageOutput=1, Wrong=2, Malicious=3, Other=4
  label: string;
  evidence?: string;
}

export interface AgentRepConfig {
  /** Deployed AgentRegistry contract ID (Cxxx...) */
  registryContractId: string;
  /** testnet | mainnet | futurenet */
  network: "testnet" | "mainnet" | "futurenet";
  /** Stellar keypair for signing */
  keypair: import("@stellar/stellar-sdk").Keypair;
  /** Stellar address of this identity (defaults to keypair public key) */
  identityAddress?: string;
  /** Custom RPC URL */
  rpcUrl?: string;
}

export interface PolicyConfig {
  /** Minimum score (0–5.0) to allow payments. Default: 0 (disabled) */
  minPayeeScore?: number;
  /** Require payee to have at least one receipt. Default: false */
  requireRegistered?: boolean;
  /** Blocked addresses (always reject). Default: [] */
  blockedAddresses?: string[];
}

export interface ShouldPayResult {
  allowed: boolean;
  reason: string;
  score: number | null; // null if not registered
}

export const FLAG_REASONS: Record<number, string> = {
  0: "NoResponse",
  1: "GarbageOutput",
  2: "WrongOutput",
  3: "Malicious",
  4: "Other",
};
