/**
 * Full demo orchestration script.
 *
 * Runs the complete AgentRep demonstration:
 *   1. Print current registry state
 *   2. ResearchAgent discovers services via top_providers
 *   3. Should-pay check: GoodWeatherAPI passes (score ≈ 4.7), ScammerAPI rejected (score ≈ 2.1)
 *   4. ResearchAgent opens MPP session with GoodWeatherAPI, charges, closes, posts receipt
 *   5. Force-open session with ScammerAPI — blocked by policy
 *   6. Lower threshold, call ScammerAPI, get garbage, flag it
 *   7. Print final state
 *
 * Usage:
 *   pnpm demo:full
 *
 * Requires the demo APIs to be running:
 *   tsx demo/goodAPI.ts &
 *   tsx demo/scammerAPI.ts &
 */

import "dotenv/config";
import { Keypair } from "@stellar/stellar-sdk";
import { AgentRepClient, createAgentRepMPP } from "@agentrep/sdk";
import {
  REGISTRY_CONTRACT_ID,
  NETWORK,
  RESEARCH_AGENT_SECRET,
  GOOD_API_SECRET,
  SCAMMER_API_SECRET,
  GOOD_API_PORT,
  SCAMMER_API_PORT,
  requireConfig,
} from "./config.js";

requireConfig();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GOOD_API_URL = `http://localhost:${GOOD_API_PORT}`;
const SCAMMER_URL = `http://localhost:${SCAMMER_API_PORT}`;

const researchKP = Keypair.fromSecret(RESEARCH_AGENT_SECRET);
const goodApiKP = Keypair.fromSecret(GOOD_API_SECRET);
const scammerKP = Keypair.fromSecret(SCAMMER_API_SECRET);

const agentRep = new AgentRepClient({
  registryContractId: REGISTRY_CONTRACT_ID,
  network: NETWORK,
  keypair: researchKP,
});

const mpp = createAgentRepMPP(agentRep, {
  minPayeeScore: 4.0,
  requireRegistered: true,
});

function banner(text: string) {
  const line = "─".repeat(60);
  console.log(`\n${line}`);
  console.log(`  ${text}`);
  console.log(line);
}

function log(msg: string) {
  console.log(`[demo] ${msg}`);
}

async function printState() {
  banner("Current Registry State");
  const good = await agentRep.getReputation(goodApiKP.publicKey());
  const scam = await agentRep.getReputation(scammerKP.publicKey());
  console.log(
    `  GoodWeatherAPI  score ${good.scoreFloat.toFixed(2)}  receipts ${good.totalReceipts}  flags ${good.flagsReceived}`
  );
  console.log(
    `  ScammerAPI      score ${scam.scoreFloat.toFixed(2)}  receipts ${scam.totalReceipts}  flags ${scam.flagsReceived}`
  );
}

async function main() {
  console.log("\n╔══════════════════════════════════════════════════════════╗");
  console.log("║            AgentRep — Full Demo                          ║");
  console.log("╚══════════════════════════════════════════════════════════╝");

  await printState();
  await sleep(500);

  // ---- Step 1: Discovery ----
  banner("Step 1: ResearchAgent discovers weather services");
  log("Calling top_providers...");
  const providers = await agentRep.topProviders({ limit: 5 });
  for (const p of providers) {
    const check = await agentRep.shouldPay(p.address, {
      minPayeeScore: 4.0,
      requireRegistered: true,
    });
    console.log(
      `  ${check.allowed ? "✓" : "✗"} ${p.address.substring(0, 12)}...  score ${p.score.scoreFloat.toFixed(2)}  ${check.reason}`
    );
  }
  await sleep(500);

  // ---- Step 2: Pay GoodWeatherAPI ----
  banner("Step 2: Open MPP session with GoodWeatherAPI");
  log(`Opening session (maxAmount: 1.00 USDC, minScore: 4.0)...`);

  const session = await mpp.openSession({
    payee: goodApiKP.publicKey(),
    serviceBaseUrl: GOOD_API_URL,
    maxAmount: 10_000_000n, // 1.00 USDC
  });

  // Charge for two weather requests
  const cities = ["Tokyo", "Osaka"];
  for (const city of cities) {
    const res = await fetch(`${GOOD_API_URL}/weather?city=${city}`);
    const data = await res.json() as Record<string, unknown>;
    session.recordCharge(500_000n, `/weather?city=${city}`);
    console.log(
      `  → charge 0.05 USDC  → ${res.status} OK  ${JSON.stringify(data)}`
    );
    await sleep(200);
  }

  const receiptId = await session.close(0);
  console.log(`  → session closed (2 calls, 0.10 USDC total)`);
  console.log(`  → receipt posted: ${receiptId}`);

  const goodAfter = await agentRep.getReputation(goodApiKP.publicKey());
  console.log(`  → GoodWeatherAPI score now ${goodAfter.scoreFloat.toFixed(2)}`);
  await sleep(500);

  // ---- Step 3: Try ScammerAPI — REJECTED by policy ----
  banner("Step 3: Attempt session with ScammerAPI (score ≈ 2.1)");
  log("Attempting MPP session (policy: minScore=4.0)...");
  try {
    await mpp.openSession({
      payee: scammerKP.publicKey(),
      serviceBaseUrl: SCAMMER_URL,
      maxAmount: 10_000_000n,
    });
    console.log("  ← ERROR: should have been blocked!");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`  → BLOCKED: ${msg}`);
    console.log("  → no session opened. wallet untouched. ✓");
  }
  await sleep(500);

  // ---- Step 4: Lower threshold, call ScammerAPI, flag it ----
  banner("Step 4: Bypass policy entirely — demonstrate failure + flag flow");
  log("Opening session with ScammerAPI (policy disabled — ignoring score)...");

  // Use minPayeeScore=0 and requireRegistered=false to force the payment through
  // This shows what happens when an agent ignores the AgentRep warning
  const lenientMpp = createAgentRepMPP(agentRep, {
    minPayeeScore: 0,
    requireRegistered: false,
  });

  const scamSession = await lenientMpp.openSession({
    payee: scammerKP.publicKey(),
    serviceBaseUrl: SCAMMER_URL,
    maxAmount: 10_000_000n,
  });

  const scamRes = await fetch(`${SCAMMER_URL}/weather?city=Tokyo`);
  const scamData = await scamRes.json() as Record<string, unknown>;
  scamSession.recordCharge(500_000n, "/weather?city=Tokyo");
  console.log(`  → charge 0.05 USDC  → ${scamRes.status}  ${JSON.stringify(scamData)}`);

  // Validate output (schema check: temp should be in -80..60 range)
  const temp = Number(scamData.temp_c);
  const isGarbage = isNaN(temp) || temp > 60 || temp < -80;

  const scamReceiptId = await scamSession.close(isGarbage ? 1 : 0);
  console.log(`  → receipt posted: ${scamReceiptId}`);

  if (isGarbage) {
    log("Output schema validation FAILED — flagging receipt...");
    await agentRep.flag(scamReceiptId, {
      reasonCode: 1, // GarbageOutput
      evidence: `temp_c=${scamData.temp_c} is outside valid range [-80, 60]`,
    });
    console.log(`  → ScammerAPI flagged: GarbageOutput`);
  }

  const scamAfter = await agentRep.getReputation(scammerKP.publicKey());
  console.log(`  → ScammerAPI score now ${scamAfter.scoreFloat.toFixed(2)}`);
  await sleep(500);

  // ---- Final state ----
  await printState();
  console.log("\n[demo] All transactions on Stellar testnet ✓");
  console.log(
    `[demo] Contract: https://stellar.expert/explorer/testnet/contract/${REGISTRY_CONTRACT_ID}\n`
  );
}

main().catch((err) => {
  console.error("\nDemo failed:", err);
  process.exit(1);
});
