import { z } from "zod";

const FIXED_SCALE = 1_000_000n;

function toFixedBigInt(value: number | string): bigint {
  const str = typeof value === "number" ? value.toFixed(6) : value;
  const [int, frac = ""] = str.split(".");
  const padded = (frac + "000000").slice(0, 6);
  return BigInt(int) * FIXED_SCALE + BigInt(padded.replace(/^0+/, "") || "0");
}

function toTAI(unixMs: number): bigint {
  const LEAP_SECONDS_2026 = 28n;
  return BigInt(Math.floor(unixMs / 1000)) + LEAP_SECONDS_2026;
}

const InvoiceSchema = z.object({
  raw: z.string(),
});

const INVOICE_RE = /INV\s+(?<amount>\d+(?:\.\d+)?)\s+(?<currency>[A-Z]{3})\s+(?<timestamp>\d{10,13})\s+(?<ref>[A-Z0-9-]+)/i;

export interface ParsedInvoice {
  amount: bigint;
  currency: string;
  taiTimestamp: bigint;
  ref: string;
}

export function parseInvoice(raw: string): ParsedInvoice {
  const { raw: validated } = InvoiceSchema.parse({ raw });
  const match = INVOICE_RE.exec(validated);
  if (!match?.groups) throw new Error("Invalid invoice format");

  const { amount, currency, timestamp, ref } = match.groups;
  return {
    amount: toFixedBigInt(amount),
    currency: currency.toUpperCase(),
    taiTimestamp: toTAI(Number(timestamp)),
    ref,
  };
}
