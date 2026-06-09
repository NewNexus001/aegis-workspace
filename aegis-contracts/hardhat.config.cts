// Hardhat config — CommonJS-style for .cts compatibility
const dotenv = require("dotenv");
const path = require("path");
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const PRIVATE_KEY = process.env.AEGIS_AGENT_PRIVATE_KEY;
const RPC_URL = process.env.PHAROS_RPC_URL || "https://atlantic.dplabs-internal.com";

module.exports = {
  solidity: {
    version: "0.8.20",
    settings: {
      optimizer: { enabled: true, runs: 200 },
    },
  },
  networks: {
    pharos_atlantic: {
      url: RPC_URL,
      chainId: 688689,
      accounts: PRIVATE_KEY ? [PRIVATE_KEY] : [],
    },
  },
  paths: {
    sources: "./contracts",
    artifacts: "./artifacts",
    cache: "./cache",
    tests: "./test",
  },
};
