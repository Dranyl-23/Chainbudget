import { NextRequest, NextResponse } from "next/server";
import { ethers } from "ethers";
import { RPC_ENDPOINTS, TARGET_CHAIN_ID } from "@/lib/config";
import { isRpcNetworkOrTimeoutError } from "@/lib/rpcProvider";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

/**
 * Server-side Polygon Amoy RPC proxy for transaction lookup.
 * 
 * Why this is needed:
 * Client-side browser requests to public Web3 RPC nodes frequently fail with
 * "TypeError: Failed to fetch" due to:
 *   1. CORS policy headers missing on RPC node 429/503 responses
 *   2. Ad-blockers or privacy shields (Brave, uBlock) blocking third-party RPC domains
 *   3. Rate limiting and temporary node downtime
 *
 * Running this query server-side eliminates CORS and ad-blocker restrictions entirely,
 * sequentially attempting multiple RPC nodes with short timeouts.
 */

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const hash = searchParams.get("hash");

  if (!hash || !/^0x[a-fA-F0-9]{64}$/.test(hash)) {
    return NextResponse.json(
      { error: "Invalid transaction hash format. Must be a 66-character hex string starting with 0x." },
      { status: 400 }
    );
  }

  let lastError: Error | null = null;

  for (const rpcUrl of RPC_ENDPOINTS) {
    try {
      const fetchReq = new ethers.FetchRequest(rpcUrl);
      fetchReq.timeout = 5000; // 5-second timeout per RPC

      const provider = new ethers.JsonRpcProvider(fetchReq, TARGET_CHAIN_ID, { staticNetwork: true });

      const [tx, receipt] = await Promise.all([
        provider.getTransaction(hash),
        provider.getTransactionReceipt(hash),
      ]);

      if (!tx && !receipt) {
        // Healthy RPC node confirmed transaction is not present — treat as terminal 404 (L-18)
        return NextResponse.json(
          { error: "Transaction not found on the blockchain network." },
          { status: 404 }
        );
      }

      if (!receipt) {
        return NextResponse.json({
          status: "pending",
          from: tx?.from,
          to: tx?.to || "Contract Creation",
        });
      }

      let timestampStr = "Unknown";
      if (receipt.blockNumber) {
        try {
          const block = await provider.getBlock(receipt.blockNumber);
          if (block) {
            timestampStr = new Date(block.timestamp * 1000).toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            });
          }
        } catch {
          // Block lookup is non-critical
        }
      }

      let gasFeeInMatic = "0";
      const effectiveGasPrice = receipt.gasPrice ?? tx?.gasPrice;
      if (receipt.gasUsed && effectiveGasPrice) {
        const feeWei = receipt.gasUsed * effectiveGasPrice;
        gasFeeInMatic = ethers.formatEther(feeWei);
      }

      return NextResponse.json({
        status: receipt.status === 1 ? "success" : "failed",
        blockNumber: receipt.blockNumber,
        timestamp: timestampStr,
        from: tx?.from || receipt.from,
        to: tx?.to || receipt.to || "Contract Creation",
        gasFee: parseFloat(gasFeeInMatic).toFixed(6),
      });
    } catch (err) {
      lastError = err as Error;
      if (!isRpcNetworkOrTimeoutError(err)) {
        return NextResponse.json(
          { error: lastError?.message || "RPC query failed." },
          { status: 502 }
        );
      }
    }
  }

  return NextResponse.json(
    {
      error:
        lastError?.message ||
        "Could not fetch transaction details from public Polygon Amoy nodes.",
    },
    { status: 502 }
  );
}
