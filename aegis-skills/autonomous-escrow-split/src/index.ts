import { z } from "zod";

const FIXED_SCALE = 1_000_000n;

const AllocationSchema = z.object({
  recipient: z.string(),
  basisPoints: z.number().int().min(1).max(10000),
});

const PoolOrderSchema = z.object({
  total: z.string(),
  allocations: z.array(AllocationSchema).min(1),
});

interface PoolState {
  total: bigint;
  allocations: Map<string, bigint>;
  settled: boolean;
}

export class CapitalPoolRouter {
  private state: PoolState | null = null;

  init(total: string, allocations: Array<{ recipient: string; basisPoints: number }>): void {
    const parsed = PoolOrderSchema.parse({ total, allocations });
    const totalBP = allocations.reduce((s, a) => s + a.basisPoints, 0);
    if (totalBP !== 10000) throw new Error("Basis points must sum to 10000");

    const totalVal = BigInt(parsed.total);
    const map = new Map<string, bigint>();
    for (const a of parsed.allocations) {
      map.set(a.recipient, (totalVal * BigInt(a.basisPoints)) / 10000n);
    }
    this.state = { total: totalVal, allocations: map, settled: false };
  }

  execute(): Map<string, bigint> {
    if (!this.state) throw new Error("Pool not initialized");
    if (this.state.settled) throw new Error("Pool already settled");

    const snapshot = new Map(this.state.allocations);
    this.state.settled = true;
    this.state = null;
    return snapshot;
  }

  status(): "idle" | "ready" {
    return this.state ? "ready" : "idle";
  }
}
