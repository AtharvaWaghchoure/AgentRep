/**
 * Seed the AgentRegistry with realistic demo data.
 *
 * Creates 4 identities and pre-populates:
 *   GoodWeatherAPI  → 12 successful receipts → score ≈ 4.7
 *   ScammerAPI      → 3 receipts + 3 flags   → score ≈ 2.1
 */

import "dotenv/config";
import { Keypair } from "@stellar/stellar-sdk";
import { AgentRepClient, signCanonical, requestHash, receiptId } from "@agentrep/sdk";
import {
  REGISTRY_CONTRACT_ID,
  NETWORK,
  RESEARCH_AGENT_SECRET,
  GOOD_API_SECRET,
  SCAMMER_API_SECRET,
  SEED_BOT_SECRET,
  GOOD_API_PORT,
  SCAMMER_API_PORT,
  requireConfig,
} from "./config.js";

requireConfig();

const researchKP = Keypair.fromSecret(RESEARCH_AGENT_SECRET);
const goodApiKP = Keypair.fromSecret(GOOD_API_SECRET);
const scammerKP = Keypair.fromSecret(SCAMMER_API_SECRET);
const seedBotKP = Keypair.fromSecret(SEED_BOT_SECRET);

function makeClient(kp: Keypair) {
  return new AgentRepClient({
    registryContractId: REGISTRY_CONTRACT_ID,
    network: NETWORK,
    keypair: kp,
  });
}

const researchClient = makeClient(researchKP);
const goodApiClient = makeClient(goodApiKP);
const scammerClient = makeClient(scammerKP);
const seedBotClient = makeClient(seedBotKP);

async function main() {
  console.log("\n=== AgentRep Seed Script ===\n");

  // 1. Register identities
  console.log("[1/4] Registering identities...");
  try {
    await researchClient.register({
      kind: "agent",
      name: "ResearchAgent",
      description: "Claude-powered research agent",
    });
    console.log("  ✓ ResearchAgent registered:", researchKP.publicKey());
  } catch (e: unknown) {
    if (!(e instanceof Error && (e.message.includes("AlreadyRegistered") || e.message.includes("#2")))) throw e;
    console.log("  ⟳ ResearchAgent already registered");
  }

  try {
    await goodApiClient.register({
      kind: "service",
      name: "GoodWeatherAPI",
      description: "Reliable x402-gated weather data service",
      endpoint: `http://localhost:${GOOD_API_PORT}`,
    });
    console.log("  ✓ GoodWeatherAPI registered:", goodApiKP.publicKey());
  } catch (e: unknown) {
    if (!(e instanceof Error && (e.message.includes("AlreadyRegistered") || e.message.includes("#2")))) throw e;
    console.log("  ⟳ GoodWeatherAPI already registered");
  }

  try {
    await scammerClient.register({
      kind: "service",
      name: "ScammerAPI",
      description: "Dubious weather data service",
      endpoint: `http://localhost:${SCAMMER_API_PORT}`,
    });
    console.log("  ✓ ScammerAPI registered:", scammerKP.publicKey());
  } catch (e: unknown) {
    if (!(e instanceof Error && (e.message.includes("AlreadyRegistered") || e.message.includes("#2")))) throw e;
    console.log("  ⟳ ScammerAPI already registered");
  }

  try {
    await seedBotClient.register({
      kind: "agent",
      name: "SeedBot",
      description: "Historical traffic generator for seeding",
    });
    console.log("  ✓ SeedBot registered:", seedBotKP.publicKey());
  } catch (e: unknown) {
    if (!(e instanceof Error && (e.message.includes("AlreadyRegistered") || e.message.includes("#2")))) throw e;
    console.log("  ⟳ SeedBot already registered");
  }

  // 2. Post 12 successful receipts: SeedBot → GoodWeatherAPI
  console.log("\n[2/4] Posting 12 successful receipts for GoodWeatherAPI...");
  const cities = ["Tokyo", "London", "Paris", "NYC", "Sydney", "Berlin", "Mumbai", "Seoul", "Cairo", "Rio", "Toronto", "Dubai"];

  const goodReceipts: string[] = [];
  for (let i = 0; i < 12; i++) {
    const city = cities[i];
    const endpoint = `/weather?city=${city}`;
    // Use current time (contract rejects timestamps >10 min old)
    const ts = Math.floor(Date.now() / 1000);
    const amount = 100_000_000n; // 10 USDC per historical receipt — builds volume score

    const fields = {
      amount,
      endpoint,
      requestHash: requestHash(endpoint),
      outcome: 0 as const,
      ts,
      kind: 0 as const,
      callCount: 1,
    };

    const payeeSig = signCanonical(fields, goodApiKP);
    const id = receiptId(fields);

    try {
      await seedBotClient.postReceipt({
        payee: goodApiKP.publicKey(),
        amount,
        endpoint,
        outcome: 0,
        kind: 0,
        callCount: 1,
        payeeSig,
        ts,  // must match the ts used to compute payeeSig
      });
      goodReceipts.push(id);
      process.stdout.write(`  ✓ ${city} `);
    } catch (e: unknown) {
      if (e instanceof Error && (e.message.includes("DuplicateReceipt") || e.message.includes("#5"))) {
        process.stdout.write(`  ⟳ ${city} `);
      } else {
        throw e;
      }
    }
  }
  console.log("\n  Done. GoodWeatherAPI seeded.");

  // 3. Post 3 receipts + flags for ScammerAPI
  console.log("\n[3/4] Posting 3 flagged receipts for ScammerAPI...");
  const scamReceipts: string[] = [];
  for (let i = 0; i < 3; i++) {
    const endpoint = `/weather?city=FakeCity${i}`;
    const ts = Math.floor(Date.now() / 1000);
    const amount = 500_000n;

    const fields = {
      amount,
      endpoint,
      requestHash: requestHash(endpoint),
      outcome: 0 as const, // scammer returned 200 but garbage
      ts,
      kind: 0 as const,
      callCount: 1,
    };

    const payeeSig = signCanonical(fields, scammerKP);
    const id = receiptId(fields);

    try {
      await seedBotClient.postReceipt({
        payee: scammerKP.publicKey(),
        amount,
        endpoint,
        outcome: 0,
        kind: 0,
        callCount: 1,
        payeeSig,
        ts,
      });
      scamReceipts.push(id);
      console.log(`  ✓ Scam receipt ${i + 1} posted`);
    } catch (e: unknown) {
      if (e instanceof Error && (e.message.includes("DuplicateReceipt") || e.message.includes("#5"))) {
        console.log(`  ⟳ Scam receipt ${i + 1} already exists`);
        scamReceipts.push(id);
      } else {
        throw e;
      }
    }

    // Flag it
    try {
      await seedBotClient.flag(id, {
        reasonCode: 1, // GarbageOutput
        evidence: `Response was {"temp":99999} — clearly invalid`,
      });
      console.log(`  ✓ Receipt ${i + 1} flagged`);
    } catch (e: unknown) {
      if (e instanceof Error && (e.message.includes("DuplicateReceipt") || e.message.includes("#5"))) {
        console.log(`  ⟳ Receipt ${i + 1} already flagged`);
      } else {
        throw e;
      }
    }
  }

  // 4. Print final state
  console.log("\n[4/4] Final registry state:");
  const goodScore = await goodApiClient.getReputation(goodApiKP.publicKey());
  const scamScore = await scammerClient.getReputation(scammerKP.publicKey());

  console.log("\n  ┌─────────────��───────────────────────────────────────────┐");
  console.log(
    `  │  GoodWeatherAPI  score ${(goodScore.scoreFloat).toFixed(2).padStart(4)}  receipts ${String(goodScore.totalReceipts).padStart(3)}  flags ${goodScore.flagsReceived}  │`
  );
  console.log(
    `  │  ScammerAPI      score ${(scamScore.scoreFloat).toFixed(2).padStart(4)}  receipts ${String(scamScore.totalReceipts).padStart(3)}  flags ${scamScore.flagsReceived}  │`
  );
  console.log("  └─────────────────────────────────────────────────────────┘");
  console.log("\nSeed complete. Run `pnpm demo:full` to see the full demo.\n");
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
