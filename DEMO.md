# AgentRep Demo Runbook

Step-by-step guide to reproduce the full demo from a clean checkout.

## Prerequisites

- Node.js 20+, pnpm, Rust (1.88+)
- `stellar` CLI: `cargo install stellar-cli@23.0.1`

## 1. Setup

```bash
git clone <repo>
cd agentrep
pnpm install
pnpm build
```

## 2. Configuration

Copy `.env.example` to `.env` and fill in values, or use the pre-deployed testnet config:

```bash
cp .env.example .env
```

Edit `.env`:
```
AGENTREP_CONTRACT_ID=CDJHEJVJX4WQLPAMFQWHN536G5GLVPVETXX3CGKYFLBPUMW2WQFQVEJZ
AGENTREP_NETWORK=testnet
RESEARCH_AGENT_SECRET=<your testnet secret>
GOOD_API_SECRET=<your testnet secret>
SCAMMER_API_SECRET=<your testnet secret>
SEED_BOT_SECRET=<your testnet secret>
```

Generate testnet keypairs at https://laboratory.stellar.org and fund via https://friendbot.stellar.org

## 3. Deploy Contracts (skip if using pre-deployed)

```bash
export STELLAR_ACCOUNT_SECRET="S..."
bash scripts/deploy.sh
# Update AGENTREP_CONTRACT_ID in .env with the printed contract ID
```

## 4. Seed the Registry

```bash
pnpm demo:seed
```

Expected output:
```
[1/4] Registering identities...
  ✓ ResearchAgent registered: G...
  ✓ GoodWeatherAPI registered: G...
  ✓ ScammerAPI registered: G...
  ✓ SeedBot registered: G...

[2/4] Posting 12 successful receipts for GoodWeatherAPI...
  ✓ Tokyo ✓ London ✓ Paris ...

[4/4] Final registry state:
  GoodWeatherAPI  score 4.49  receipts 12  flags 0
  ScammerAPI      score 0.00  receipts 3   flags 3
```

## 5. Start Demo Services

```bash
# Terminal 1
pnpm demo:good-api

# Terminal 2
pnpm demo:scammer-api
```

## 6. Run the Full Demo

```bash
pnpm demo:full
```

Expected output:
```
╔══════════════════════════════════════════════════════════╗
║            AgentRep — Full Demo                          ║
╚══════════════════════════════════════════════════════════╝

Current Registry State
  GoodWeatherAPI  score 4.49  receipts 24  flags 0
  ScammerAPI      score 0.00  receipts 6   flags 6

Step 1: ResearchAgent discovers weather services
  ✓ GB2HKH55...  score 4.49  Score 4.49 meets threshold 4.00
  ✗ GDZAV54D...  score 0.00  Score 0.00 < threshold 4.00

Step 2: Open MPP session with GoodWeatherAPI
  → charge 0.05 USDC  → 200 OK  {"city":"Tokyo","temp_c":18,...}
  → charge 0.05 USDC  → 200 OK  {"city":"Osaka","temp_c":17,...}
  → receipt posted: c7c3...
  → GoodWeatherAPI score now 4.49

Step 3: Attempt session with ScammerAPI (score ≈ 0.0)
  → BLOCKED: Score 0.00 < threshold 4.00
  → no session opened. wallet untouched. ✓

Step 4: Bypass policy — demonstrate failure + flag
  → 200 OK  {"temp_c":99999,"condition":"MAXIMUM_WEATHER",...}
  → ScammerAPI flagged: GarbageOutput
  → receipt posted on-chain

All transactions on Stellar testnet ✓
Contract: https://stellar.expert/explorer/testnet/contract/CDJH...
```

## 7. MCP Server Demo (Claude Desktop)

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "agentrep": {
      "command": "node",
      "args": ["/path/to/agentrep/packages/agentrep-mcp-server/dist/index.js"],
      "env": {
        "AGENTREP_CONTRACT_ID": "CDJHEJVJX4WQLPAMFQWHN536G5GLVPVETXX3CGKYFLBPUMW2WQFQVEJZ",
        "AGENTREP_NETWORK": "testnet",
        "AGENTREP_SECRET_KEY": "S..."
      }
    }
  }
}
```

Then in Claude Desktop, ask:
> *"Check the reputation of GB2HKH55KHVCYHC4EZ5CFUQVFO6QFVN5OBPAMQS35NGMENLZXLNHMWND and tell me if I should pay it 0.05 USDC"*

Claude will call `agentrep_check` and `agentrep_should_pay` and show you the on-chain reputation data.
