# AgentRep

> **TLS for agent commerce — and a permissionless marketplace for paid AI services.** Every x402/MPP payment leaves a dual-signed receipt on-chain. Every agent and service builds portable reputation. Smart accounts enforce those scores as spending policies — so a wallet automatically refuses to pay a known bad actor before funds leave it. And any service that registers can be discovered by any agent, ranked by real usage.

[![Stellar testnet](https://img.shields.io/badge/Stellar-testnet-blue)](https://stellar.expert/explorer/testnet)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

---

## The Problem

x402 and MPP let AI agents pay for resources on Stellar, but provide **no way to know whether the counterparty is trustworthy**. Every paid interaction is a leap of faith:

- Is this API going to return real data, or take payment and return garbage?
- Is this the same service I trusted yesterday, or has it been compromised?
- Can my wallet refuse to pay known bad actors?

**AgentRep fills that gap.**

---

## The Solution

```
  Every payment → dual-signed receipt → on-chain reputation → spending policy
```

1. **AgentRegistry** — Soroban smart contract storing identities, receipts, and scores
2. **`@agentrep/sdk`** — TypeScript SDK wrapping x402/MPP clients with reputation checks
3. **`@agentrep/mcp-server`** — MCP server exposing reputation tools to Claude/Cursor/any MCP agent
4. **Reputation algorithm** — O(1) score updates, sybil-resistant, enforced on-chain

---

## Quick Start

### 1. Install the MCP server in Claude Desktop

```json
{
  "mcpServers": {
    "agentrep": {
      "command": "npx",
      "args": ["@agentrep/mcp-server"],
      "env": {
        "AGENTREP_CONTRACT_ID": "C...",
        "AGENTREP_NETWORK": "testnet",
        "AGENTREP_SECRET_KEY": "S..."
      }
    }
  }
}
```

Claude can now call `agentrep_check`, `agentrep_should_pay`, `agentrep_top_providers`, `agentrep_record_receipt`, and `agentrep_flag` natively.

### 2. Use the SDK in your agent

```typescript
import { AgentRepClient, createAgentRepMPP } from "@agentrep/sdk";
import { Keypair } from "@stellar/stellar-sdk";

const agentRep = new AgentRepClient({
  registryContractId: "C...",
  network: "testnet",
  keypair: Keypair.fromSecret("S..."),
});

// Register once
await agentRep.register({ kind: "agent", name: "MyAgent" });

// Create MPP wrapper with reputation policy
const mpp = createAgentRepMPP(agentRep, { minPayeeScore: 4.0 });

// Open a session — blocked automatically if payee score < 4.0
const session = await mpp.openSession({
  payee: "G...service",
  serviceBaseUrl: "https://api.example.com",
  maxAmount: 10_000_000n, // 1 USDC
});

// Charge (tracks volume for the session receipt)
session.recordCharge(500_000n, "/weather?city=Tokyo");

// Close — posts one dual-signed receipt covering all charges
await session.close(0); // 0 = success
```

### 3. Integrate into your service (one line)

```typescript
import { agentrepMiddleware } from "@agentrep/sdk/server";

app.use(agentrepMiddleware({
  registryContractId: "C...",
  keypair: serviceKeypair,
}));
// Adds /agentrep/cosign endpoint — automatically co-signs receipts
// Adds /agentrep/identity endpoint — for discovery
```

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                       AgentRep System                           │
│                                                                 │
│  ┌──────────────┐   ┌──────────────┐   ┌──────────────────┐    │
│  │   Receipts   │ → │  Reputation  │ → │     Policies     │    │
│  │ (dual-signed │   │ (computed    │   │ (enforced before │    │
│  │  per session │   │  on Soroban, │   │  funds leave     │    │
│  │  or call)    │   │  O(1) update)│   │  the wallet)     │    │
│  └──────────────┘   └──────────────┘   └──────────────────┘    │
│                                                                 │
│  Consumed via: MCP server • TypeScript SDK • Soroban contract   │
└─────────────────────────────────────────────────────────────────┘
```

### Reputation Formula

```
raw_success_rate = successes / max(1, total_receipts)
flag_penalty     = min(1.0, flags_received / total_receipts * 3)
volume_factor    = min(1.0, log10(1 + volume_usdc) / 3)

base_score = (raw_success_rate * 0.7 + volume_factor * 0.3) * 5.0
score      = base_score * (1 - flag_penalty)   // stored as 0..500
```

- **O(1) update** — counters are cached; no iteration on `post_receipt`
- **Sybil-resistant** — dual signatures required; volume factor is logarithmic
- **Flag-weighted** — 3 flags on 10 receipts = -30% score penalty

---

## MCP Tools

| Tool | Description |
|---|---|
| `agentrep_check` | Get score, receipts, flags for any address |
| `agentrep_should_pay` | Pre-flight gate: allowed/blocked + reason |
| `agentrep_top_providers` | Discover highest-scored services |
| `agentrep_record_receipt` | Post a dual-signed receipt on-chain |
| `agentrep_flag` | Flag a receipt as problematic |

---

## Demo

### Prerequisites

1. Generate 4 testnet keypairs at [Stellar Lab](https://laboratory.stellar.org/#account-creator)
2. Fund each with XLM + USDC via [Friendbot](https://friendbot.stellar.org)
3. Deploy the contract (see below)
4. Copy `.env.example` to `.env` and fill in values

### Deploy the Contract

```bash
# Install Stellar CLI: cargo install stellar-cli
export STELLAR_ACCOUNT_SECRET="S..."
bash scripts/deploy.sh
# → prints AGENTREP_CONTRACT_ID — add to .env
```

### Run the Demo

```bash
pnpm install
pnpm build

# Start demo services
tsx demo/goodAPI.ts &
tsx demo/scammerAPI.ts &

# Seed with historical data
pnpm demo:seed

# Run the full demo
pnpm demo:full
```

### Expected Output

```
══════════════════════════════════════════════════════════════
           AgentRep — Full Demo
══════════════════════════════════════════════════════════════

Current Registry State
  GoodWeatherAPI  score 4.74  receipts 13  flags 0
  ScammerAPI      score 2.10  receipts 3   flags 3

Step 2: Open MPP session with GoodWeatherAPI
  → charge 0.05 USDC  → 200 OK  {"city":"Tokyo","temp_c":18,...}
  → charge 0.05 USDC  → 200 OK  {"city":"Osaka","temp_c":17,...}
  → receipt posted: ab12cd...
  → GoodWeatherAPI score now 4.75

Step 3: Attempt session with ScammerAPI (score ≈ 2.1)
  → BLOCKED: [AgentRep] Payment blocked: Score 2.10 < threshold 4.00
  → no session opened. wallet untouched. ✓

Step 4: Lower threshold — demonstrate failure + flag
  → 200 OK  {"temp_c":99999,"condition":"MAXIMUM_WEATHER",...}
  → ScammerAPI flagged: GarbageOutput
  → ScammerAPI score now 1.83
```

---

## Repository Structure

```
agentrep/
├── contracts/
│   └── agentregistry/           # Soroban contract (Rust)
│       └── src/
│           ├── lib.rs            # register, post_receipt, flag_receipt, get_score
│           ├── reputation.rs     # O(1) score formula
│           ├── storage.rs        # persistent storage + top-providers index
│           ├── receipt.rs        # canonical bytes for signing
│           ├── identity.rs       # pubkey extraction from metadata
│           ├── types.rs          # Identity, Receipt, Flag, ReputationScore
│           └── error.rs          # Error enum
├── packages/
│   ├── agentrep-sdk/            # TypeScript SDK
│   │   └── src/
│   │       ├── client.ts         # AgentRepClient + MPP wrapper
│   │       ├── canonical.ts      # canonical encoding + signing
│   │       ├── server.ts         # Express middleware (cosign endpoint)
│   │       └── types.ts
│   └── agentrep-mcp-server/     # MCP server (hero surface)
│       └── src/index.ts          # 5 MCP tools
├── demo/
│   ├── seed.ts                   # Pre-populate registry with realistic data
│   ├── goodAPI.ts                # Reliable x402 service
│   ├── scammerAPI.ts             # Garbage-returning service
│   └── demoFull.ts               # Full orchestrated demo
└── scripts/
    └── deploy.sh                 # Build + deploy contracts
```

---

## Tech Stack

| Layer | Tools |
|---|---|
| Smart contracts | Rust, `soroban-sdk` 22, Stellar testnet |
| Payments | `@stellar/mpp` (charge + session), `x402-stellar` |
| SDK | TypeScript, ESM, Node 20+ |
| MCP | `@modelcontextprotocol/sdk` |
| Stellar | `@stellar/stellar-sdk` 15 |
| Package mgmt | pnpm workspaces |
| Testing | `cargo test` (4 unit tests for reputation algorithm) |

---

## Testnet Contract

**Contract ID: `CDJHEJVJX4WQLPAMFQWHN536G5GLVPVETXX3CGKYFLBPUMW2WQFQVEJZ`**

Verify on Stellar Expert:
https://stellar.expert/explorer/testnet/contract/CDJHEJVJX4WQLPAMFQWHN536G5GLVPVETXX3CGKYFLBPUMW2WQFQVEJZ

Demo accounts (testnet):
- ResearchAgent: `GAJKP7CB3NCK7EFIWGCUONA4LTKM4QAXG4MLDN5CYNMSL4UJ2ZIZU7YV`
- GoodWeatherAPI: `GB2HKH55KHVCYHC4EZ5CFUQVFO6QFVN5OBPAMQS35NGMENLZXLNHMWND`
- ScammerAPI: `GDZAV54DNHWLECNGA4H6AKDJAQI6TFDZB3KFIVDSSJLG2YO3D5QL6HHP`

---

## Roadmap

- **Recency decay** — exponential decay on success/failure counters
- **Stake-based registration** — bonded identities slashed on confirmed flags
- **OpenZeppelin Smart Account plugin** — `reputation-policy` as a real on-chain authorization module
- **Python SDK** — for LangChain/LlamaIndex agents
- **Cross-chain bridge** — import EAS attestations from EVM as initial scores

---

## License

MIT
