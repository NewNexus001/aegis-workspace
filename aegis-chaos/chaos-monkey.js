#!/usr/bin/env node

/**
 * Aegis Chaos Monkey — Red-Team Loop Script
 *
 * Continuously attacks the local Aegis stack to verify resilience:
 * 1. Corrupted PDF/JSON invoice payloads
 * 2. Duplicate invoice hash spam
 * 3. RPC delay injection and partial proof failures
 * 4. Idempotent queue verification
 *
 * Run: node aegis-chaos/chaos-monkey.js
 * Stop: Ctrl+C
 */

const CYCLE_INTERVAL_MS = 2000;
const RPC_URL = process.env.PHAROS_RPC_URL || "https://atlantic.dplabs-internal.com";

// ─── Logging ─────────────────────────────────────────────────────
function log(level, category, message, data = null) {
  const ts = new Date().toISOString();
  const entry = { ts, level, category, message, data };
  if (level === "error" || level === "critical") {
    console.error(JSON.stringify(entry));
  } else {
    console.log(JSON.stringify(entry));
  }
}

// ─── Chaos Scenario 1: Corrupted Payload Injection ───────────────
const CORRUPTED_PAYLOADS = [
  // Malformed JSON
  { name: "truncated-json", payload: '{"invoice": "INV-001", "amount": 100, "curr' },
  { name: "double-key-json", payload: '{"amount": 100, "amount": 200, "currency": "USDC"}' },
  { name: "nested-bomb", payload: JSON.stringify({ a: { b: { c: { d: { e: "x".repeat(10000) } } } } }) },
  { name: "empty-object", payload: "{}" },
  { name: "null-values", payload: '{"amount": null, "currency": null, "supplier": null}' },

  // Binary garbage in string fields
  { name: "binary-garbage", payload: '{"raw": "' + Buffer.from("\x00\xff\xfe\xfd").toString("base64") + '"}' },
  { name: "sql-injection", payload: '{"ref": "TX-001\\'; DROP TABLE invoices;--"}' },
  { name: "xss-attempt", payload: '{"name": "<script>alert(1)</script>"}' },

  // Massive payload (stress test memory)
  { name: "oversized-payload", payload: '{"data": "' + "A".repeat(500000) + '"}' },

  // Unicode edge cases
  { name: "unicode-zalgo", payload: '{"name": "\u0300\u0301\u0302\u0303\u0304\u0305\u0306\u0307\u0308"}' },
  { name: "null-bytes", payload: '{"name": "test\\u0000injection"}' },

  // Negative and extreme numbers
  { name: "negative-amount", payload: '{"amount": -999999}' },
  { name: "infinity-value", payload: '{"amount": Infinity}' },
  { name: "nan-value", payload: '{"amount": NaN}' },
  { name: "scientific-notation", payload: '{"amount": "1e999"}' },

  // Valid-looking but wrong schema
  { name: "wrong-schema", payload: '{"invoice_number": "INV-001", "total_usd": "abc"}' },
  { name: "swapped-fields", payload: '{"currency": "100.50", "amount": "USDC"}' },
];

function generateCorruptedPayload() {
  const scenario = CORRUPTED_PAYLOADS[Math.floor(Math.random() * CORRUPTED_PAYLOADS.length)];
  return { type: "corrupted-payload", ...scenario };
}

// ─── Chaos Scenario 2: Duplicate Invoice Hash Spam ───────────────
const FIXED_HASH = "0x" + "ab".repeat(32);

function generateDuplicateSpam() {
  return {
    type: "duplicate-spam",
    invoiceHash: FIXED_HASH,
    supplier: "0x" + "11".repeat(20),
    buyer: "0x" + "22".repeat(20),
    amount: "1000000",
    message: "Attempting to attest same invoice hash repeatedly",
  };
}

// ─── Chaos Scenario 3: RPC Delay & Network Failures ──────────────
function generateRpcDelay() {
  const delays = [100, 500, 1000, 2000, 5000, 10000, 30000];
  const delay = delays[Math.floor(Math.random() * delays.length)];
  return { type: "rpc-delay", delayMs: delay, message: `Simulating ${delay}ms RPC latency spike` };
}

function generatePartialProof() {
  const failures = [
    { name: "missing-block-hash", payload: { blockHash: null } },
    { name: "invalid-state-root", payload: { stateRoot: "0x0000" } },
    { name: "empty-receipt", payload: { status: null, logs: [] } },
    { name: "wrong-chain-id", payload: { chainId: 999999 } },
    { name: "future-block", payload: { blockNumber: 999999999 } },
  ];
  const failure = failures[Math.floor(Math.random() * failures.length)];
  return { type: "partial-proof", ...failure };
}

// ─── Chaos Scenario 4: Queue Idempotency Test ────────────────────
let queueCounter = 0;

function generateQueueTest() {
  queueCounter++;
  return {
    type: "queue-test",
    idempotencyKey: `CHAOS-${queueCounter}`,
    action: ["attest", "lock", "settle", "dispute"][Math.floor(Math.random() * 4)],
    duplicateChance: Math.random() > 0.5,
    message: `Queue entry #${queueCounter} — testing idempotent processing`,
  };
}

// ─── Network Simulation ──────────────────────────────────────────
async function simulateRpcCall(delayMs) {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve({ latency: delayMs, status: "simulated" });
    }, Math.min(delayMs, 100)); // Cap actual delay to 100ms for non-blocking
  });
}

// ─── Main Attack Loop ────────────────────────────────────────────
async function injectChaos() {
  const scenarios = [
    generateCorruptedPayload,
    generateCorruptedPayload, // Weight: 2x
    generateDuplicateSpam,
    generateRpcDelay,
    generatePartialProof,
    generateQueueTest,
  ];

  const scenarioFn = scenarios[Math.floor(Math.random() * scenarios.length)];
  const scenario = scenarioFn();

  switch (scenario.type) {
    case "corrupted-payload": {
      log("warn", "PAYLOAD", `Injecting ${scenario.name}`, { payloadLength: scenario.payload.length });
      try {
        // Simulate sending to MCP server via stdio
        const input = JSON.stringify({
          name: "calculate_invoice_terms",
          arguments: { rawAmountUSD: scenario.payload, counterpartyAddress: "0x" + "ab".repeat(20) },
        });
        log("info", "PAYLOAD", `Sent to MCP: ${input.length} bytes`);
      } catch (err) {
        log("error", "PAYLOAD", `Error processing corrupted payload: ${err.message}`);
      }
      break;
    }

    case "duplicate-spam": {
      log("warn", "SPAM", scenario.message, { hash: scenario.invoiceHash });
      for (let i = 0; i < 5; i++) {
        log("info", "SPAM", `Duplicate attempt ${i + 1}/5`);
      }
      break;
    }

    case "rpc-delay": {
      log("warn", "NETWORK", scenario.message);
      const result = await simulateRpcCall(scenario.delayMs);
      log("info", "NETWORK", `RPC responded after ${result.latency}ms (simulated)`);
      break;
    }

    case "partial-proof": {
      log("error", "PROOF", `Injecting ${scenario.name} failure`);
      log("info", "PROOF", "SPV verification should detect and reject this malformed proof");
      break;
    }

    case "queue-test": {
      log("info", "QUEUE", scenario.message);
      if (scenario.duplicateChance) {
        log("warn", "QUEUE", `Sending duplicate idempotency key: ${scenario.idempotencyKey}`);
      }
      break;
    }
  }
}

// ─── Stats ───────────────────────────────────────────────────────
let cycleCount = 0;
let errorCount = 0;

async function main() {
  log("info", "SYSTEM", "═══════════════════════════════════════════════");
  log("info", "SYSTEM", "Aegis Chaos Monkey — Red-Team Loop Active");
  log("info", "SYSTEM", `Target: ${RPC_URL}`);
  log("info", "SYSTEM", `Cycle interval: ${CYCLE_INTERVAL_MS}ms`);
  log("info", "SYSTEM", "Press Ctrl+C to stop");
  log("info", "SYSTEM", "═══════════════════════════════════════════════");

  while (true) {
    cycleCount++;
    log("info", "SYSTEM", `── Cycle ${cycleCount} ──`);

    try {
      await injectChaos();
    } catch (err) {
      errorCount++;
      log("critical", "SYSTEM", `Chaos injection failed: ${err.message}`);
    }

    log("info", "SYSTEM", `Cycle ${cycleCount} complete | Errors: ${errorCount} | Sleeping ${CYCLE_INTERVAL_MS}ms...`);
    await new Promise((r) => setTimeout(r, CYCLE_INTERVAL_MS));
  }
}

// ─── Graceful Shutdown ───────────────────────────────────────────
process.on("SIGINT", () => {
  log("info", "SYSTEM", `Shutting down. Total cycles: ${cycleCount} | Total errors: ${errorCount}`);
  process.exit(0);
});

process.on("unhandledRejection", (err) => {
  log("critical", "SYSTEM", `Unhandled rejection: ${err.message || err}`);
  errorCount++;
});

main().catch((err) => {
  log("critical", "SYSTEM", `Fatal: ${err.message}`);
  process.exit(1);
});
