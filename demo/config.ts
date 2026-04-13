/**
 * Demo configuration. All values come from environment variables.
 * Copy .env.example to .env and fill in the values.
 *
 * Generate testnet keypairs and fund them at:
 *   https://developers.stellar.org/docs/tools/lab
 *   https://friendbot.stellar.org/?addr=<PUBLIC_KEY>
 */

export const REGISTRY_CONTRACT_ID = process.env.AGENTREP_CONTRACT_ID ?? "";
export const NETWORK = (process.env.AGENTREP_NETWORK ?? "testnet") as
  | "testnet"
  | "mainnet"
  | "futurenet";

// Four demo accounts — each needs XLM + USDC on testnet
export const RESEARCH_AGENT_SECRET = process.env.RESEARCH_AGENT_SECRET ?? "";
export const GOOD_API_SECRET = process.env.GOOD_API_SECRET ?? "";
export const SCAMMER_API_SECRET = process.env.SCAMMER_API_SECRET ?? "";
export const SEED_BOT_SECRET = process.env.SEED_BOT_SECRET ?? "";

// Ports for demo HTTP servers
export const GOOD_API_PORT = Number(process.env.GOOD_API_PORT ?? 3001);
export const SCAMMER_API_PORT = Number(process.env.SCAMMER_API_PORT ?? 3002);

export function requireConfig() {
  const missing: string[] = [];
  if (!REGISTRY_CONTRACT_ID) missing.push("AGENTREP_CONTRACT_ID");
  if (!RESEARCH_AGENT_SECRET) missing.push("RESEARCH_AGENT_SECRET");
  if (!GOOD_API_SECRET) missing.push("GOOD_API_SECRET");
  if (!SCAMMER_API_SECRET) missing.push("SCAMMER_API_SECRET");
  if (!SEED_BOT_SECRET) missing.push("SEED_BOT_SECRET");

  if (missing.length > 0) {
    console.error("Missing environment variables:", missing.join(", "));
    console.error("Copy .env.example to .env and fill in the values.");
    process.exit(1);
  }
}
