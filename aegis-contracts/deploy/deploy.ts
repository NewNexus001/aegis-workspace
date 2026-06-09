import { parseEther, formatEther, createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import * as dotenv from "dotenv";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";
import { readFileSync } from "node:fs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
dotenv.config({ resolve: resolve(__dirname, "../../.env") });

async function main() {

  const PRIVATE_KEY = process.env.AEGIS_AGENT_PRIVATE_KEY as `0x${string}`;
  if (!PRIVATE_KEY) throw new Error("AEGIS_AGENT_PRIVATE_KEY not set in .env");

  const RPC_URL = process.env.PHAROS_RPC_URL || "https://atlantic.dplabs-internal.com";

  const pharosAtlantic = {
    id: 688689,
    name: "Pharos Atlantic Testnet",
    network: "pharos-atlantic" as const,
    nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 },
    rpcUrls: {
      default: { http: [RPC_URL] },
      public: { http: [RPC_URL] },
    },
  } as const;

  const account = privateKeyToAccount(PRIVATE_KEY);
  const publicClient = createPublicClient({ chain: pharosAtlantic, transport: http() });
  const walletClient = createWalletClient({ account, chain: pharosAtlantic, transport: http() });

  console.log("╔══════════════════════════════════════════════════╗");
  console.log("║  AEGIS TRADE HUB — TESTNET DEPLOYMENT           ║");
  console.log("╚══════════════════════════════════════════════════╝");
  console.log();
  console.log(`  Deployer:    ${account.address}`);
  console.log(`  Network:     Pharos Atlantic Testnet`);
  console.log(`  Chain ID:    688689`);
  console.log(`  RPC:         ${RPC_URL}`);
  console.log();

  const balance = await publicClient.getBalance({ address: account.address });
  console.log(`  Balance:     ${formatEther(balance)} PHRS`);
  console.log();

  // ─── Constructor Arguments ────────────────────────────────────────
  const liquidityPool = account.address;
  const protocolFeeReserve = account.address;
  const minStakeThreshold = parseEther("0.01");

  console.log("  Constructor args:");
  console.log(`    liquidityPool:    ${liquidityPool}`);
  console.log(`    protocolFeeReserve: ${protocolFeeReserve}`);
  console.log(`    minStakeThreshold: ${formatEther(minStakeThreshold)} PHRS`);
  console.log();

  // ─── Deploy via walletClient.sendTransaction ──────────────────────
  console.log("  ⏳ Deploying AegisTradeHub...");

  // Read the compiled artifact
  const artifactPath = join(__dirname, "../artifacts/contracts/AegisTradeHub.sol/AegisTradeHub.json");
  let artifact;
  try {
    artifact = JSON.parse(readFileSync(artifactPath, "utf-8"));
  } catch {
    throw new Error("Artifact not found. Run 'npm run compile' first.");
  }

  const hash = await walletClient.deployContract({
    abi: artifact.abi,
    bytecode: artifact.bytecode as `0x${string}`,
    args: [liquidityPool, protocolFeeReserve, minStakeThreshold],
  });

  const receipt = await publicClient.waitForTransactionReceipt({ hash });

  console.log();
  console.log("  ✅ DEPLOYMENT SUCCESSFUL");
  console.log();
  console.log("  ┌──────────────────────────────────────────────────┐");
  console.log(`  │  Contract Address:  ${receipt.contractAddress}`);
  console.log(`  │  Deploy Tx:         ${hash}`);
  console.log(`  │  Block Number:      ${receipt.blockNumber}`);
  console.log(`  │  Gas Used:          ${receipt.gasUsed.toString()}`);
  console.log("  └──────────────────────────────────────────────────┘");
  console.log();
  console.log("  Next steps:");
  console.log(`    1. Set AEGIS_CONTRACT_ADDRESS=${receipt.contractAddress} in your .env`);
  console.log("    2. Fund the deployer with PHRS for staking tests");
  console.log();
}

main().catch((error) => {
  console.error("  ❌ Deployment failed:", error);
  process.exit(1);
});
