import {
  Contract,
  Keypair,
  Networks,
  rpc as StellarRpc,
  TransactionBuilder,
  BASE_FEE,
  xdr,
  nativeToScVal,
  scValToNative,
  Address,
} from "@stellar/stellar-sdk";
import type {
  AgentRepConfig,
  Identity,
  PolicyConfig,
  Receipt,
  ReputationScore,
  ShouldPayResult,
} from "./types.js";
import { canonicalReceiptBytes, signCanonical, requestHash, receiptId } from "./canonical.js";

const RPC_URLS: Record<string, string> = {
  testnet: "https://soroban-testnet.stellar.org",
  mainnet: "https://soroban-mainnet.stellar.org",
  futurenet: "https://rpc-futurenet.stellar.org",
};

const NETWORK_PASSPHRASES: Record<string, string> = {
  testnet: Networks.TESTNET,
  mainnet: Networks.PUBLIC,
  futurenet: Networks.FUTURENET,
};

export class AgentRepClient {
  readonly config: AgentRepConfig;
  readonly identityAddress: string;
  private rpc: StellarRpc.Server;

  constructor(config: AgentRepConfig) {
    this.config = config;
    this.identityAddress =
      config.identityAddress ?? config.keypair.publicKey();
    this.rpc = new StellarRpc.Server(
      config.rpcUrl ?? RPC_URLS[config.network] ?? RPC_URLS.testnet
    );
  }

  // ---- Contract interaction helpers ----

  private get contract() {
    return new Contract(this.config.registryContractId);
  }

  private get networkPassphrase(): string {
    return (
      NETWORK_PASSPHRASES[this.config.network] ?? NETWORK_PASSPHRASES.testnet
    );
  }

  private async buildAndSubmit(operation: xdr.Operation): Promise<unknown> {
    const source = await this.rpc.getAccount(this.config.keypair.publicKey());
    const tx = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(operation)
      .setTimeout(30)
      .build();

    const simResult = await this.rpc.simulateTransaction(tx);
    if (StellarRpc.Api.isSimulationError(simResult)) {
      throw new Error(`Simulation failed: ${simResult.error}`);
    }

    const preparedTx = StellarRpc.assembleTransaction(tx, simResult).build();
    preparedTx.sign(this.config.keypair);

    const sendResult = await this.rpc.sendTransaction(preparedTx);
    if (sendResult.status === "ERROR") {
      throw new Error(`Transaction failed: ${JSON.stringify(sendResult)}`);
    }

    // Poll for confirmation
    let getResult = await this.rpc.getTransaction(sendResult.hash);
    let attempts = 0;
    while (getResult.status === "NOT_FOUND" && attempts < 20) {
      await new Promise((r) => setTimeout(r, 1500));
      getResult = await this.rpc.getTransaction(sendResult.hash);
      attempts++;
    }

    if (getResult.status !== "SUCCESS") {
      throw new Error(`Transaction failed: ${getResult.status}`);
    }

    return getResult.returnValue ? scValToNative(getResult.returnValue) : null;
  }

  private async simulateCall(operation: xdr.Operation): Promise<unknown> {
    const source = await this.rpc.getAccount(this.config.keypair.publicKey());
    const tx = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(operation)
      .setTimeout(30)
      .build();

    const simResult = await this.rpc.simulateTransaction(tx);
    if (StellarRpc.Api.isSimulationError(simResult)) {
      throw new Error(`Simulation failed: ${simResult.error}`);
    }

    const sim = simResult as StellarRpc.Api.SimulateTransactionSuccessResponse;
    return sim.result?.retval ? scValToNative(sim.result.retval) : null;
  }

  // ---- Public API ----

  /**
   * Register this identity on-chain. Call once.
   */
  async register(opts: {
    kind: "agent" | "service" | "human";
    name: string;
    description?: string;
    endpoint?: string;
  }): Promise<void> {
    const kindNum = opts.kind === "agent" ? 0 : opts.kind === "service" ? 1 : 2;

    // Metadata: 32-byte pubkey prefix + JSON
    const pubkeyBytes = Buffer.from(this.config.keypair.rawPublicKey());
    const jsonMeta = JSON.stringify({
      name: opts.name,
      description: opts.description ?? "",
      endpoint: opts.endpoint ?? "",
    });
    const metadataBytes = Buffer.concat([
      pubkeyBytes,
      Buffer.from(jsonMeta, "utf8"),
    ]);

    const op = this.contract.call(
      "register",
      nativeToScVal(this.identityAddress, { type: "address" }),
      nativeToScVal(kindNum, { type: "u32" }),
      xdr.ScVal.scvBytes(metadataBytes)
    );

    await this.buildAndSubmit(op);
    console.log(`[AgentRep] Registered ${opts.name} as ${opts.kind}`);
  }

  /**
   * Get reputation score for an address.
   */
  async getReputation(address: string): Promise<ReputationScore> {
    const op = this.contract.call(
      "get_score",
      nativeToScVal(address, { type: "address" })
    );
    const raw = (await this.simulateCall(op)) as Record<string, unknown>;
    return parseScore(raw, address);
  }

  /**
   * Check if paying the given payee is allowed under the given policy.
   */
  async shouldPay(
    payeeAddress: string,
    policy: PolicyConfig
  ): Promise<ShouldPayResult> {
    if (policy.blockedAddresses?.includes(payeeAddress)) {
      return { allowed: false, reason: "Address is blocked", score: null };
    }

    let score: ReputationScore | null = null;
    try {
      score = await this.getReputation(payeeAddress);
    } catch {
      if (policy.requireRegistered) {
        return {
          allowed: false,
          reason: "Payee is not registered",
          score: null,
        };
      }
      return { allowed: true, reason: "Payee not in registry (allowed)", score: null };
    }

    if (
      policy.requireRegistered &&
      score.totalReceipts === 0
    ) {
      return {
        allowed: false,
        reason: "Payee has no transaction history",
        score: score.scoreFloat,
      };
    }

    const minScore = policy.minPayeeScore ?? 0;
    if (score.scoreFloat < minScore) {
      return {
        allowed: false,
        reason: `Score ${score.scoreFloat.toFixed(2)} < threshold ${minScore.toFixed(2)}`,
        score: score.scoreFloat,
      };
    }

    return {
      allowed: true,
      reason: `Score ${score.scoreFloat.toFixed(2)} meets threshold ${minScore.toFixed(2)}`,
      score: score.scoreFloat,
    };
  }

  /**
   * Post a dual-signed receipt to the registry.
   * The payee co-signature should be obtained from the service's /agentrep/cosign endpoint.
   */
  async postReceipt(opts: {
    payee: string;
    amount: bigint;      // stroops
    endpoint: string;
    params?: Record<string, unknown>;
    outcome: 0 | 1 | 2;
    kind: 0 | 1;
    callCount: number;
    payeeSig: string;    // hex-encoded 64 bytes from service
    /** Override timestamp (must match the ts used to generate payeeSig) */
    ts?: number;
    /** Override request hash (must match the value used to generate payeeSig) */
    requestHashOverride?: string;
  }): Promise<string> {
    const ts = opts.ts ?? Math.floor(Date.now() / 1000);
    const reqHash = opts.requestHashOverride ?? requestHash(opts.endpoint, opts.params);

    const fields = {
      amount: opts.amount,
      endpoint: opts.endpoint,
      requestHash: reqHash,
      outcome: opts.outcome,
      ts,
      kind: opts.kind,
      callCount: opts.callCount,
    };

    const payerSig = signCanonical(fields, this.config.keypair);
    const id = receiptId(fields);

    // Build receipt ScVal
    const payerSigBytes = Buffer.from(payerSig, "hex");
    const payeeSigBytes = Buffer.from(opts.payeeSig, "hex");
    const endpointBytes = Buffer.from(opts.endpoint, "utf8");
    const requestHashBytes = Buffer.from(reqHash, "hex");

    // Keys must be sorted alphabetically (ScvMap XDR requirement)
    const receiptVal = xdr.ScVal.scvMap([
      mapEntry("amount", nativeToScVal(opts.amount, { type: "i128" })),
      mapEntry("call_count", nativeToScVal(opts.callCount, { type: "u32" })),
      mapEntry("endpoint", xdr.ScVal.scvBytes(endpointBytes)),
      mapEntry("kind", nativeToScVal(opts.kind, { type: "u32" })),
      mapEntry("outcome", nativeToScVal(opts.outcome, { type: "u32" })),
      mapEntry("payee", nativeToScVal(opts.payee, { type: "address" })),
      mapEntry("payee_sig", xdr.ScVal.scvBytes(payeeSigBytes)),
      mapEntry("payer", nativeToScVal(this.identityAddress, { type: "address" })),
      mapEntry("payer_sig", xdr.ScVal.scvBytes(payerSigBytes)),
      mapEntry("request_hash", xdr.ScVal.scvBytes(requestHashBytes)),
      mapEntry("ts", nativeToScVal(ts, { type: "u64" })),
    ]);

    const op = this.contract.call("post_receipt", receiptVal);
    const result = await this.buildAndSubmit(op);
    console.log(`[AgentRep] Receipt posted: ${id}`);
    return id;
  }

  /**
   * Request a co-signature from the service's co-sign endpoint.
   */
  async requestCosign(
    serviceEndpoint: string,
    fields: {
      amount: bigint;
      endpoint: string;
      outcome: 0 | 1 | 2;
      kind: 0 | 1;
      callCount: number;
      ts: number;
      requestHash: string;
      payer: string;
      payerSig: string;
    }
  ): Promise<string> {
    const url = new URL("/agentrep/cosign", serviceEndpoint).toString();
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...fields,
        amount: fields.amount.toString(),
      }),
    });
    if (!res.ok) {
      throw new Error(`Cosign request failed: ${res.status}`);
    }
    const { payeeSig } = (await res.json()) as { payeeSig: string };
    return payeeSig;
  }

  /**
   * Flag a receipt as problematic.
   */
  async flag(
    receiptIdHex: string,
    opts: {
      reasonCode: 0 | 1 | 2 | 3 | 4;
      evidence?: string;
    }
  ): Promise<void> {
    const ts = Math.floor(Date.now() / 1000);
    const evidenceBytes = Buffer.from(opts.evidence ?? "", "utf8");
    const receiptIdBytes = Buffer.from(receiptIdHex, "hex");

    // Keys sorted alphabetically
    const flagVal = xdr.ScVal.scvMap([
      mapEntry("evidence", xdr.ScVal.scvBytes(evidenceBytes)),
      mapEntry("flagger", nativeToScVal(this.identityAddress, { type: "address" })),
      mapEntry("reason_code", nativeToScVal(opts.reasonCode, { type: "u32" })),
      mapEntry("receipt_id", xdr.ScVal.scvBytes(receiptIdBytes)),
      mapEntry("ts", nativeToScVal(ts, { type: "u64" })),
    ]);

    const op = this.contract.call("flag_receipt",
      xdr.ScVal.scvBytes(receiptIdBytes),
      flagVal
    );
    await this.buildAndSubmit(op);
    console.log(`[AgentRep] Flagged receipt ${receiptIdHex}`);
  }

  /**
   * Get top providers by score.
   */
  async topProviders(opts?: {
    kind?: number;
    limit?: number;
  }): Promise<Array<{ address: string; score: ReputationScore }>> {
    const kind = opts?.kind ?? 1; // default: services
    const limit = opts?.limit ?? 10;

    const op = this.contract.call(
      "top_providers",
      nativeToScVal(kind, { type: "u32" }),
      xdr.ScVal.scvVoid(),
      nativeToScVal(limit, { type: "u32" })
    );

    const addresses = (await this.simulateCall(op)) as string[];
    const results: Array<{ address: string; score: ReputationScore }> = [];

    for (const addr of addresses ?? []) {
      try {
        const score = await this.getReputation(addr);
        results.push({ address: addr, score });
      } catch {
        // skip if no score yet
      }
    }

    return results;
  }

  /**
   * List recent receipts for an address.
   */
  async listReceipts(address: string, limit = 10): Promise<string[]> {
    const op = this.contract.call(
      "list_receipts",
      nativeToScVal(address, { type: "address" }),
      xdr.ScVal.scvVoid(),
      nativeToScVal(limit, { type: "u32" })
    );
    const result = await this.simulateCall(op);
    return (result as string[] | null) ?? [];
  }
}

// ---- MPP Session wrapper ----

export interface MPPSessionOptions {
  payee: string;
  serviceBaseUrl: string; // e.g. "https://api.example.com"
  maxAmount: bigint;      // stroops, soft cap for pre-check
  policy?: PolicyConfig;
  onReceiptPosted?: (receiptId: string) => void;
}

export class AgentRepMPPSession {
  private client: AgentRepClient;
  private opts: MPPSessionOptions;
  private charges: Array<{ amount: bigint; endpoint: string }> = [];
  private totalAmount = 0n;
  private sessionStart: number;

  constructor(client: AgentRepClient, opts: MPPSessionOptions) {
    this.client = client;
    this.opts = opts;
    this.sessionStart = Math.floor(Date.now() / 1000);
  }

  /** Track a charge without posting it on-chain yet. */
  recordCharge(amount: bigint, endpoint: string): void {
    this.charges.push({ amount, endpoint });
    this.totalAmount += amount;
  }

  /**
   * Close the session: build a session receipt, get co-sig from service,
   * post to the registry.
   */
  async close(outcome: 0 | 1 | 2 = 0): Promise<string> {
    const ts = Math.floor(Date.now() / 1000);
    const endpoint = this.charges[0]?.endpoint ?? this.opts.serviceBaseUrl;
    const reqHash = `session_${this.sessionStart}`;

    const canonFields = {
      amount: this.totalAmount,
      endpoint,
      requestHash: Buffer.from(reqHash).toString("hex").padEnd(64, "0"),
      outcome,
      ts,
      kind: 1 as const,
      callCount: this.charges.length,
    };

    const payerSig = signCanonical(canonFields, this.client.config.keypair);
    const id = receiptId(canonFields);

    // Get co-signature from service
    let payeeSig: string;
    try {
      payeeSig = await this.client.requestCosign(this.opts.serviceBaseUrl, {
        ...canonFields,
        payer: this.client.identityAddress,
        payerSig: payerSig,
        amount: this.totalAmount,
      });
    } catch (err) {
      console.warn(`[AgentRep] Could not get co-sig from service: ${err}. Posting unilateral failure receipt.`);
      // Post unilateral failure receipt
      payeeSig = "0".repeat(128);
    }

    const receiptIdHex = await this.client.postReceipt({
      payee: this.opts.payee,
      amount: this.totalAmount,
      endpoint,
      outcome,
      kind: 1,
      callCount: this.charges.length,
      payeeSig,
      ts,                                         // must match value used for cosign
      requestHashOverride: canonFields.requestHash, // must match value used for cosign
    });

    this.opts.onReceiptPosted?.(receiptIdHex);
    return receiptIdHex;
  }
}

/**
 * Wrap the @stellar/mpp client to add AgentRep reputation checks
 * and automatic receipt posting on session close.
 *
 * Usage:
 *   const mppClient = Mppx.create({ methods: [stellar.charge({ keypair })] });
 *   const wrapped = withAgentRep(agentRepClient, { policy: { minPayeeScore: 4.0 } });
 *   const result = await wrapped.checkedFetch(payeeAddress, serviceBaseUrl, url, policy);
 */
export function createAgentRepMPP(
  agentRepClient: AgentRepClient,
  defaultPolicy?: PolicyConfig
) {
  return {
    /**
     * Pre-flight check: validate payee reputation before opening a session.
     */
    async checkPayee(
      payeeAddress: string,
      policy?: PolicyConfig
    ): Promise<ShouldPayResult> {
      return agentRepClient.shouldPay(payeeAddress, {
        ...defaultPolicy,
        ...policy,
      });
    },

    /**
     * Open a tracked session. Call recordCharge on each paid request,
     * then close() to post the receipt.
     */
    async openSession(opts: MPPSessionOptions): Promise<AgentRepMPPSession> {
      // Pre-check
      const check = await agentRepClient.shouldPay(opts.payee, {
        ...defaultPolicy,
        ...opts.policy,
      });
      if (!check.allowed) {
        throw new Error(
          `[AgentRep] Payment blocked: ${check.reason} (score=${check.score})`
        );
      }
      console.log(
        `[AgentRep] Pre-check passed: payee ${opts.payee} score=${check.score}`
      );
      return new AgentRepMPPSession(agentRepClient, opts);
    },
  };
}

// ---- Helpers ----

function mapEntry(key: string, val: xdr.ScVal): xdr.ScMapEntry {
  return new xdr.ScMapEntry({
    key: xdr.ScVal.scvSymbol(key),
    val,
  });
}

function parseScore(
  raw: Record<string, unknown> | null | undefined,
  address: string
): ReputationScore {
  if (!raw) {
    return {
      identity: address,
      totalReceipts: 0,
      successes: 0,
      failures: 0,
      flagsReceived: 0,
      volumeStroops: 0n,
      score: 0,
      scoreFloat: 0,
      lastUpdated: 0,
    };
  }
  const score = Number(raw.score ?? 0);
  return {
    identity: String(raw.identity ?? address),
    totalReceipts: Number(raw.total_receipts ?? 0),
    successes: Number(raw.successes ?? 0),
    failures: Number(raw.failures ?? 0),
    flagsReceived: Number(raw.flags_received ?? 0),
    volumeStroops: BigInt(raw.volume_stroops?.toString() ?? "0"),
    score,
    scoreFloat: score / 100,
    lastUpdated: Number(raw.last_updated ?? 0),
  };
}
