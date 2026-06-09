import http from "node:http";
import { createPublicClient, http as viemHttp, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

// ─── Pharos Atlantic Chain (shared with MCP) ──────────────────────
const pharosAtlantic = {
  id: 688689,
  name: "Pharos Atlantic Testnet",
  network: "pharos-atlantic" as const,
  nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://atlantic.dplabs-internal.com"] },
    public: { http: ["https://atlantic.dplabs-internal.com"] },
  },
  blockExplorers: {
    default: { name: "PharosScan", url: "https://atlantic.pharosscan.xyz/" },
  },
} as const;

// ─── Shared Clients ───────────────────────────────────────────────
const PRIVATE_KEY = (process.env.AEGIS_AGENT_PRIVATE_KEY ||
  "0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef") as Hex;
const account = privateKeyToAccount(PRIVATE_KEY);
export const publicClient = createPublicClient({ chain: pharosAtlantic, transport: viemHttp() });

// ─── SSE Event Bus ────────────────────────────────────────────────
export interface AegisEvent {
  type: "invoice_attested" | "invoice_settled" | "trade_executed" | "stake_deposited" | "chaos_event";
  payload: Record<string, unknown>;
  timestamp: number;
  id: string;
}

const sseClients = new Set<http.ServerResponse>();
let eventSeq = 0;

export function broadcastEvent(event: Omit<AegisEvent, "id" | "timestamp">) {
  const full: AegisEvent = {
    ...event,
    id: `evt-${++eventSeq}`,
    timestamp: Date.now(),
  };
  const data = `id: ${full.id}\nevent: ${full.type}\ndata: ${JSON.stringify(full)}\n\n`;
  for (const res of sseClients) {
    res.write(data);
  }
}

// ─── Demo State ───────────────────────────────────────────────────
interface DemoInvoice {
  id: string;
  amount: string;
  currency: string;
  ref: string;
  state: "contention" | "resolving" | "settled";
  timestamp: number;
  onChain?: boolean;
}

const demoInvoices: DemoInvoice[] = [];
let invoiceSeq = 0;

function addDemoInvoice(): DemoInvoice {
  const currencies = ["USDC", "USDT", "PHRS", "DAI"];
  const amounts = ["1,250.00", "8,400.50", "320.75", "15,000.00", "999.99", "42,600.00"];
  invoiceSeq++;
  const inv: DemoInvoice = {
    id: `INV-${String(invoiceSeq).padStart(6, "0")}`,
    amount: amounts[invoiceSeq % amounts.length],
    currency: currencies[invoiceSeq % currencies.length],
    ref: `TX-${Math.random().toString(36).slice(2, 10).toUpperCase()}`,
    state: "contention",
    timestamp: Date.now(),
  };
  demoInvoices.push(inv);
  if (demoInvoices.length > 20) demoInvoices.shift();

  broadcastEvent({ type: "invoice_attested", payload: { invoice: inv } });
  return inv;
}

// ─── Lifecycle: auto-progress invoices ─────────────────────────────
setInterval(() => {
  const now = Date.now();
  for (const inv of demoInvoices) {
    if (inv.state === "contention" && now - inv.timestamp > 3000) {
      inv.state = "resolving";
    } else if (inv.state === "resolving" && now - inv.timestamp > 6000) {
      inv.state = "settled";
      broadcastEvent({ type: "invoice_settled", payload: { invoice: inv } });
    }
  }
}, 500);

// Periodically inject new demo invoices
setInterval(() => {
  addDemoInvoice();
}, 2500);

// Periodically inject chaos events
const CHAOS_TYPES = [
  { type: "RPC_DELAY", severity: "warn", msg: "Upstream node latency spike detected" },
  { type: "DOUBLE_SPEND", severity: "critical", msg: "Attempted double-spend on tx 0x7f3a...b2c1" },
  { type: "MALFORMED_INPUT", severity: "error", msg: "Rejected malformed calldata from agent-09" },
  { type: "STATE_FORK", severity: "critical", msg: "Chain reorganization detected at block 688,741" },
  { type: "STAKE_DRAIN", severity: "critical", msg: "Flash-loan attack vector blocked by 5-block lock" },
];
setInterval(() => {
  const template = CHAOS_TYPES[Math.floor(Math.random() * CHAOS_TYPES.length)];
  broadcastEvent({ type: "chaos_event", payload: template });
}, 4000);

// ─── HTTP Request Handler ─────────────────────────────────────────
function handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
  // CORS headers for local dev
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Credentials", "true");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://localhost`);

  // ── SSE Endpoint ──
  if (url.pathname === "/api/events" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ agent: account.address, chain: 688689 })}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }

  // ── State Endpoint ──
  if (url.pathname === "/api/state" && req.method === "GET") {
    const state = {
      agent: account.address,
      chain: { id: 688689, name: "Pharos Atlantic Testnet" },
      contract: process.env.AEGIS_CONTRACT_ADDRESS || null,
      invoices: demoInvoices.slice(-12),
      invoiceCount: invoiceSeq,
      settledCount: demoInvoices.filter((i) => i.state === "settled").length,
      escrowPool: "$2.4M",
      staked: "142,891 PHRS",
      uptime: "99.97%",
      block: 688680 + Math.floor(Date.now() / 400),
    };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(state));
    return;
  }

  // ── Demo: Trigger Invoice Attestation ──
  if (url.pathname === "/api/demo/invoice" && req.method === "POST") {
    const inv = addDemoInvoice();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(inv));
    return;
  }

  // ── Demo: Trigger Settlement ──
  if (url.pathname === "/api/demo/settle" && req.method === "POST") {
    const unresolved = demoInvoices.find((i) => i.state !== "settled");
    if (unresolved) {
      unresolved.state = "settled";
      broadcastEvent({ type: "invoice_settled", payload: { invoice: unresolved } });
      broadcastEvent({ type: "trade_executed", payload: { invoice: unresolved, txHash: `0x${Date.now().toString(16).padStart(64, "0")}` } });
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ settled: true }));
    return;
  }

  // ── Health ──
  if (url.pathname === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", uptime: process.uptime() }));
    return;
  }

  // ── Fallback ──
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
}

// ─── Start HTTP Server ────────────────────────────────────────────
const PORT = parseInt(process.env.AEGIS_HTTP_PORT || "3001", 10);

export function startHttpServer(): Promise<http.Server> {
  return new Promise((resolve) => {
    const server = http.createServer(handleRequest);
    server.listen(PORT, () => {
      console.error(`[AEGIS HTTP] Real-time bridge online at http://localhost:${PORT}`);
      console.error(`[AEGIS HTTP] SSE:  http://localhost:${PORT}/api/events`);
      console.error(`[AEGIS HTTP] State: http://localhost:${PORT}/api/state`);
      resolve(server);
    });
  });
}
