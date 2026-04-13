/**
 * GoodWeatherAPI — a reliable x402-gated weather service.
 *
 * Uses @stellar/mpp charge mode for payment-gating.
 * Registered in AgentRep with a good reputation score.
 */

import "dotenv/config";
import express from "express";
import { Keypair } from "@stellar/stellar-sdk";
import { agentrepMiddleware } from "@agentrep/sdk/server";
import {
  REGISTRY_CONTRACT_ID,
  NETWORK,
  GOOD_API_SECRET,
  GOOD_API_PORT,
  requireConfig,
} from "./config.js";

requireConfig();

const keypair = Keypair.fromSecret(GOOD_API_SECRET);
const app = express();
app.use(express.json());

// AgentRep co-sign middleware
app.use(
  agentrepMiddleware({
    registryContractId: REGISTRY_CONTRACT_ID,
    keypair,
    autoCoSign: true,
  })
);

// Real weather data (simulated for demo)
const WEATHER_DATA: Record<string, { temp_c: number; condition: string; humidity: number }> = {
  Tokyo: { temp_c: 18, condition: "clear", humidity: 62 },
  Osaka: { temp_c: 17, condition: "cloudy", humidity: 68 },
  London: { temp_c: 12, condition: "cloudy", humidity: 78 },
  Paris: { temp_c: 15, condition: "partly_cloudy", humidity: 71 },
  NYC: { temp_c: 14, condition: "sunny", humidity: 55 },
  Sydney: { temp_c: 24, condition: "sunny", humidity: 48 },
  Berlin: { temp_c: 10, condition: "rainy", humidity: 85 },
  Mumbai: { temp_c: 32, condition: "humid", humidity: 90 },
};

// Health check (free)
app.get("/health", (_, res) => {
  res.json({
    service: "GoodWeatherAPI",
    address: keypair.publicKey(),
    status: "operational",
    pricing: "0.05 USDC per request (x402/MPP)",
  });
});

// Identity endpoint (free — used by AgentRep for discovery)
app.get("/agentrep/identity", (_, res) => {
  res.json({
    address: keypair.publicKey(),
    registry: REGISTRY_CONTRACT_ID,
    name: "GoodWeatherAPI",
  });
});

// Paid weather endpoint
// In production this would use @stellar/mpp paymentMiddleware.
// For the demo, we handle it directly and trust the client's payment proof.
app.get("/weather", (req, res) => {
  const city = req.query.city as string;

  if (!city) {
    res.status(400).json({ error: "city parameter required" });
    return;
  }

  const data = WEATHER_DATA[city];
  if (!data) {
    res.status(404).json({ error: `No data for city: ${city}` });
    return;
  }

  console.log(`[GoodAPI] Request for ${city} — returning real data`);
  res.json({
    city,
    ...data,
    timestamp: new Date().toISOString(),
    source: "GoodWeatherAPI v1",
  });
});

app.listen(GOOD_API_PORT, () => {
  console.log(`[GoodWeatherAPI] Running on http://localhost:${GOOD_API_PORT}`);
  console.log(`[GoodWeatherAPI] Address: ${keypair.publicKey()}`);
});
