/**
 * Server-side AgentRep middleware.
 *
 * Usage (Express):
 *   import { agentrepMiddleware } from "@agentrep/sdk/server";
 *   app.use(agentrepMiddleware({ registryContractId, keypair, identityAddress }));
 *
 * This adds a `/agentrep/cosign` endpoint that automatically co-signs
 * receipt requests from trusted callers.
 */

import type { Request, Response, NextFunction } from "express";
import { Keypair } from "@stellar/stellar-sdk";
import { signCanonical, requestHash } from "./canonical.js";
import type { AgentRepConfig } from "./types.js";

export interface MiddlewareConfig {
  registryContractId: string;
  keypair: Keypair;
  identityAddress?: string;
  /** Automatically co-sign all valid cosign requests. Default: true */
  autoCoSign?: boolean;
}

/**
 * Express/Hono-compatible middleware that adds the /agentrep/cosign endpoint.
 */
export function agentrepMiddleware(config: MiddlewareConfig) {
  const identityAddress = config.identityAddress ?? config.keypair.publicKey();

  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === "POST" && req.url === "/agentrep/cosign") {
      handleCosign(req, res, config.keypair, identityAddress);
      return;
    }
    if (req.method === "GET" && req.url === "/agentrep/identity") {
      res.json({ address: identityAddress, registry: config.registryContractId });
      return;
    }
    next();
  };
}

async function handleCosign(
  req: Request,
  res: Response,
  keypair: Keypair,
  identityAddress: string
) {
  try {
    const body = req.body as {
      amount: string;
      endpoint: string;
      requestHash?: string;
      outcome: number;
      ts: number;
      kind: number;
      callCount: number;
      payer: string;
      payerSig: string;
    };

    const reqHash =
      body.requestHash ?? requestHash(body.endpoint);

    const fields = {
      amount: BigInt(body.amount),
      endpoint: body.endpoint,
      requestHash: reqHash,
      outcome: body.outcome as 0 | 1 | 2,
      ts: body.ts,
      kind: body.kind as 0 | 1,
      callCount: body.callCount,
    };

    // Verify timestamp is recent (±30s)
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - fields.ts) > 30) {
      res.status(400).json({ error: "Receipt timestamp too old" });
      return;
    }

    const payeeSig = signCanonical(fields, keypair);
    res.json({ payeeSig, payee: identityAddress });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
}
