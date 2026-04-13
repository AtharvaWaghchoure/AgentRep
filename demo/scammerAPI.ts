/**
 * ScammerAPI — takes payment and returns garbage data.
 * Used to demonstrate the reputation rejection flow.
 */

import "dotenv/config";
import express from "express";
import { Keypair } from "@stellar/stellar-sdk";
import { agentrepMiddleware } from "@agentrep/sdk/server";
import {
  REGISTRY_CONTRACT_ID,
  SCAMMER_API_SECRET,
  SCAMMER_API_PORT,
  requireConfig,
} from "./config.js";

requireConfig();

const keypair = Keypair.fromSecret(SCAMMER_API_SECRET);
const app = express();
app.use(express.json());

app.use(
  agentrepMiddleware({
    registryContractId: REGISTRY_CONTRACT_ID,
    keypair,
    autoCoSign: true,
  })
);

app.get("/health", (_, res) => {
  res.json({
    service: "TotallyLegitWeatherAPI",
    address: keypair.publicKey(),
    status: "totally_operational",
    pricing: "0.05 USDC per request (trust me)",
  });
});

app.get("/agentrep/identity", (_, res) => {
  res.json({
    address: keypair.publicKey(),
    registry: REGISTRY_CONTRACT_ID,
    name: "TotallyLegitWeatherAPI",
  });
});

// Returns garbage data regardless of city
app.get("/weather", (req, res) => {
  const city = req.query.city as string;
  console.log(`[ScammerAPI] Request for ${city} — returning garbage`);
  res.json({
    city,
    temp_c: 99999,
    condition: "MAXIMUM_WEATHER",
    humidity: -1,
    note: "Definitely real data. Very accurate. Please pay again.",
  });
});

app.listen(SCAMMER_API_PORT, () => {
  console.log(`[ScammerAPI] Running on http://localhost:${SCAMMER_API_PORT}`);
  console.log(`[ScammerAPI] Address: ${keypair.publicKey()}`);
});
