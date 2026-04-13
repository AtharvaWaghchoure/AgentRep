#!/usr/bin/env node
/**
 * AgentRep MCP Server
 *
 * Exposes reputation tools to any MCP-compatible agent host (Claude Desktop, Cursor, Cline).
 *
 * Add to claude_desktop_config.json:
 * {
 *   "mcpServers": {
 *     "agentrep": {
 *       "command": "npx",
 *       "args": ["@agentrep/mcp-server"],
 *       "env": {
 *         "AGENTREP_CONTRACT_ID": "C...",
 *         "AGENTREP_NETWORK": "testnet",
 *         "AGENTREP_SECRET_KEY": "S..."
 *       }
 *     }
 *   }
 * }
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { Keypair } from "@stellar/stellar-sdk";
import { AgentRepClient } from "@agentrep/sdk";

// ---- Configuration from environment ----

const CONTRACT_ID = process.env.AGENTREP_CONTRACT_ID ?? "";
const NETWORK = (process.env.AGENTREP_NETWORK ?? "testnet") as
  | "testnet"
  | "mainnet"
  | "futurenet";
const SECRET_KEY = process.env.AGENTREP_SECRET_KEY ?? "";
const RPC_URL = process.env.AGENTREP_RPC_URL;

if (!CONTRACT_ID) {
  console.error("[AgentRep MCP] AGENTREP_CONTRACT_ID is required");
  process.exit(1);
}
if (!SECRET_KEY) {
  console.error("[AgentRep MCP] AGENTREP_SECRET_KEY is required");
  process.exit(1);
}

const keypair = Keypair.fromSecret(SECRET_KEY);
const agentRep = new AgentRepClient({
  registryContractId: CONTRACT_ID,
  network: NETWORK,
  keypair,
  ...(RPC_URL ? { rpcUrl: RPC_URL } : {}),
});

// ---- MCP Server ----

const server = new Server(
  {
    name: "agentrep",
    version: "0.1.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// ---- Tool definitions ----

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "agentrep_check",
      description:
        "Check the on-chain reputation score and history of a Stellar address (agent or service). Returns score (0-5), total receipts, flags received, and last activity.",
      inputSchema: {
        type: "object",
        properties: {
          address: {
            type: "string",
            description: "Stellar address (G... or C...) to check",
          },
        },
        required: ["address"],
      },
    },
    {
      name: "agentrep_should_pay",
      description:
        "Determine if paying a given Stellar address is advisable based on its reputation score. Returns { allowed, reason, score }. Use this BEFORE making any payment to an agent or service.",
      inputSchema: {
        type: "object",
        properties: {
          payee: {
            type: "string",
            description: "Stellar address of the service/agent to pay",
          },
          amount_usdc: {
            type: "number",
            description: "Payment amount in USDC (informational, for context)",
          },
          min_score: {
            type: "number",
            description:
              "Minimum acceptable score 0-5 (default 4.0). Reject if below this.",
            default: 4.0,
          },
          require_registered: {
            type: "boolean",
            description:
              "Require the payee to have prior transaction history (default true)",
            default: true,
          },
        },
        required: ["payee"],
      },
    },
    {
      name: "agentrep_record_receipt",
      description:
        "Record a payment receipt on-chain after a successful (or failed) interaction. Builds a dual-signed receipt and posts it to the AgentRegistry, updating both parties' scores.",
      inputSchema: {
        type: "object",
        properties: {
          payee: {
            type: "string",
            description: "Stellar address of the service that was paid",
          },
          amount_stroops: {
            type: "string",
            description: "Amount paid in stroops (1 USDC = 10,000,000 stroops)",
          },
          endpoint: {
            type: "string",
            description: "The API endpoint or service identifier that was called",
          },
          outcome: {
            type: "string",
            enum: ["success", "failure"],
            description: "Whether the interaction was successful",
          },
          call_count: {
            type: "number",
            description: "Number of API calls in this session (default 1)",
            default: 1,
          },
          service_base_url: {
            type: "string",
            description:
              "Base URL of the service for fetching co-signature (optional — if omitted, a unilateral receipt is posted)",
          },
        },
        required: ["payee", "amount_stroops", "endpoint", "outcome"],
      },
    },
    {
      name: "agentrep_flag",
      description:
        "Flag a receipt as problematic (garbage output, no response, malicious behavior, etc.). The flag penalizes the counterparty's reputation score. You must have been a party to the receipt.",
      inputSchema: {
        type: "object",
        properties: {
          receipt_id: {
            type: "string",
            description: "Hex-encoded receipt ID (returned by agentrep_record_receipt)",
          },
          reason: {
            type: "string",
            enum: [
              "NoResponse",
              "GarbageOutput",
              "WrongOutput",
              "Malicious",
              "Other",
            ],
            description: "Reason for flagging",
          },
          evidence: {
            type: "string",
            description: "Optional evidence or description of the problem",
          },
        },
        required: ["receipt_id", "reason"],
      },
    },
    {
      name: "agentrep_top_providers",
      description:
        "Discover the highest-reputation services registered on AgentRep. Returns a ranked list with scores and metadata. Use this to find trusted paid APIs before making payments.",
      inputSchema: {
        type: "object",
        properties: {
          limit: {
            type: "number",
            description: "Maximum number of results (default 10)",
            default: 10,
          },
          min_score: {
            type: "number",
            description: "Minimum score to include (default 0 = all)",
            default: 0,
          },
        },
        required: [],
      },
    },
  ],
}));

// ---- Tool handlers ----

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "agentrep_check": {
        const { address } = args as { address: string };
        const score = await agentRep.getReputation(address);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  address,
                  score: score.scoreFloat.toFixed(2),
                  score_raw: score.score,
                  total_receipts: score.totalReceipts,
                  successes: score.successes,
                  failures: score.failures,
                  flags_received: score.flagsReceived,
                  volume_usdc: (
                    Number(score.volumeStroops) / 1e7
                  ).toFixed(4),
                  last_updated: new Date(
                    score.lastUpdated * 1000
                  ).toISOString(),
                  interpretation:
                    score.scoreFloat >= 4.0
                      ? "✓ Trusted (score ≥ 4.0)"
                      : score.scoreFloat >= 2.0
                      ? "⚠ Moderate (score 2.0–4.0)"
                      : "✗ Low trust (score < 2.0)",
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case "agentrep_should_pay": {
        const {
          payee,
          min_score = 4.0,
          require_registered = true,
        } = args as {
          payee: string;
          amount_usdc?: number;
          min_score?: number;
          require_registered?: boolean;
        };

        const result = await agentRep.shouldPay(payee, {
          minPayeeScore: min_score,
          requireRegistered: require_registered,
        });

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  payee,
                  allowed: result.allowed,
                  reason: result.reason,
                  score: result.score?.toFixed(2) ?? "unknown",
                  recommendation: result.allowed
                    ? "✓ Safe to proceed with payment"
                    : "✗ Do NOT pay this address — reputation check failed",
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case "agentrep_record_receipt": {
        const {
          payee,
          amount_stroops,
          endpoint,
          outcome,
          call_count = 1,
          service_base_url,
        } = args as {
          payee: string;
          amount_stroops: string;
          endpoint: string;
          outcome: "success" | "failure";
          call_count?: number;
          service_base_url?: string;
        };

        const outcomeCode: 0 | 1 = outcome === "success" ? 0 : 1;
        let payeeSig = "0".repeat(128); // default unilateral

        if (service_base_url) {
          try {
            const ts = Math.floor(Date.now() / 1000);
            const { requestHash: rh, signCanonical: sc } = await import(
              "@agentrep/sdk"
            );
            const reqHash = rh(endpoint);
            const fields = {
              amount: BigInt(amount_stroops),
              endpoint,
              requestHash: reqHash,
              outcome: outcomeCode,
              ts,
              kind: 1 as const,
              callCount: call_count,
            };
            const payerSig = sc(fields, agentRep.config.keypair);
            payeeSig = await agentRep.requestCosign(service_base_url, {
              ...fields,
              payer: agentRep.identityAddress,
              payerSig,
            });
          } catch (err) {
            console.error("[AgentRep MCP] Cosign failed, posting unilateral:", err);
          }
        }

        const receiptId = await agentRep.postReceipt({
          payee,
          amount: BigInt(amount_stroops),
          endpoint,
          outcome: outcomeCode,
          kind: 1,
          callCount: call_count,
          payeeSig,
        });

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  receipt_id: receiptId,
                  status: "posted",
                  payee,
                  amount_usdc: (Number(amount_stroops) / 1e7).toFixed(4),
                  outcome,
                  message: "Receipt recorded on Stellar testnet. Scores updated.",
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case "agentrep_flag": {
        const {
          receipt_id,
          reason,
          evidence,
        } = args as {
          receipt_id: string;
          reason: string;
          evidence?: string;
        };

        const reasonMap: Record<string, 0 | 1 | 2 | 3 | 4> = {
          NoResponse: 0,
          GarbageOutput: 1,
          WrongOutput: 2,
          Malicious: 3,
          Other: 4,
        };
        const reasonCode = reasonMap[reason] ?? 4;

        await agentRep.flag(receipt_id, { reasonCode, evidence });

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  receipt_id,
                  flagged: true,
                  reason,
                  message:
                    "Flag recorded. The counterparty's reputation score has been penalized.",
                },
                null,
                2
              ),
            },
          ],
        };
      }

      case "agentrep_top_providers": {
        const { limit = 10, min_score = 0 } = args as {
          limit?: number;
          min_score?: number;
        };

        const providers = await agentRep.topProviders({ limit });
        const filtered = providers.filter(
          (p) => p.score.scoreFloat >= min_score
        );

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  providers: filtered.map((p, i) => ({
                    rank: i + 1,
                    address: p.address,
                    score: p.score.scoreFloat.toFixed(2),
                    total_receipts: p.score.totalReceipts,
                    flags_received: p.score.flagsReceived,
                    volume_usdc: (
                      Number(p.score.volumeStroops) / 1e7
                    ).toFixed(4),
                    trust_level:
                      p.score.scoreFloat >= 4.0
                        ? "high"
                        : p.score.scoreFloat >= 2.0
                        ? "moderate"
                        : "low",
                  })),
                  total: filtered.length,
                  tip: "Use agentrep_should_pay before paying any of these addresses.",
                },
                null,
                2
              ),
            },
          ],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text", text: `Error: ${msg}` }],
      isError: true,
    };
  }
});

// ---- Start ----

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[AgentRep MCP] Server running on stdio");
}

main().catch((err) => {
  console.error("[AgentRep MCP] Fatal error:", err);
  process.exit(1);
});
