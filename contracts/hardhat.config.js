import "@nomicfoundation/hardhat-toolbox";
import { subtask } from "hardhat/config.js";
import { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } from "hardhat/builtin-tasks/task-names.js";
import { createRequire } from "module";
import dotenv from "dotenv";
dotenv.config();

const require = createRequire(import.meta.url);

// Use local bundled solc from node_modules/solc when it matches the configured version (enables offline builds & tests)
subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args, _hre, runSuper) => {
  try {
    const compilerPath = require.resolve("solc/soljson.js");
    const solc = require("solc");
    const longVersion = typeof solc.version === "function" ? solc.version() : args.solcVersion;
    const shortVersion = longVersion.split("+")[0];
    if (shortVersion === args.solcVersion) {
      return {
        compilerPath,
        isSolcJs: true,
        version: shortVersion,
        longVersion,
      };
    }
  } catch {
    // Fall back to Hardhat's default compiler downloader when bundled solc is unavailable
  }
  return runSuper();
});

/**
 * L-39: Fail loudly when PRIVATE_KEY is configured in environment but malformed.
 * Returns null only when PRIVATE_KEY is genuinely unset/empty (e.g. local hardhat test runs).
 */
export function normalizePrivateKey(raw) {
  if (raw === undefined || raw === null) return null;
  const cleaned = String(raw).trim().replace(/^["']|["']$/g, "");
  if (cleaned.length === 0) return null;
  const prefixed = cleaned.startsWith("0x") ? cleaned : `0x${cleaned}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(prefixed)) {
    throw new Error(
      "Invalid PRIVATE_KEY in contracts environment: expected a 64-hex-character EVM private key (with or without 0x prefix)."
    );
  }
  if (/^0x0{64}$/.test(prefixed)) {
    throw new Error("Invalid PRIVATE_KEY in contracts environment: zero key is forbidden.");
  }
  return prefixed;
}

const deployerPrivateKey = normalizePrivateKey(process.env.PRIVATE_KEY);

/** @type import('hardhat/config').HardhatUserConfig */
export default {
  solidity: {
    version: "0.8.26",
    settings: {
      evmVersion: "cancun",
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  networks: {
    hardhat: {
      chainId: 31337,
    },
    amoy: {
      url: process.env.AMOY_RPC_URL || "https://rpc-amoy.polygon.technology/",
      accounts: deployerPrivateKey ? [deployerPrivateKey] : [],
      chainId: 80002,
    },
    polygon: {
      url: process.env.POLYGON_RPC_URL || "https://polygon-rpc.com/",
      accounts: deployerPrivateKey ? [deployerPrivateKey] : [],
      chainId: 137,
    },
  },
  etherscan: {
    // Single Etherscan API V2 key works across all supported chains (Polygon Amoy 80002 & Polygon Mainnet 137).
    apiKey: (
      process.env.ETHERSCAN_API_KEY ||
      process.env.POLYGONSCAN_API_KEY ||
      ""
    ).trim(),
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
};
