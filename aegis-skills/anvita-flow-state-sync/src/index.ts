import { createHash } from "node:crypto";

const BATCH_THRESHOLD = 100;
const MAX_RETRIES = 5;
const BASE_DELAY_MS = 200;

interface TxEntry {
  data: string;
  timestamp: number;
}

export class StateSyncBuffer {
  private queue: TxEntry[] = [];

  enqueue(data: string): void {
    this.queue.push({ data, timestamp: Date.now() });
  }

  size(): number {
    return this.queue.length;
  }

  flush(): { merkleRoot: string; batch: TxEntry[] } | null {
    if (this.queue.length < BATCH_THRESHOLD) return null;

    const batch = this.queue.splice(0, BATCH_THRESHOLD);
    const merkleRoot = this.computeMerkleRoot(batch.map((e) => e.data));
    return { merkleRoot, batch };
  }

  private computeMerkleRoot(leaves: string[]): string {
    if (leaves.length === 0) return "";
    let level: Buffer<ArrayBufferLike>[] = leaves.map((l) => createHash("sha256").update(l).digest());
    while (level.length > 1) {
      const next: Buffer<ArrayBufferLike>[] = [];
      for (let i = 0; i < level.length; i += 2) {
        const left = level[i];
        const right = i + 1 < level.length ? level[i + 1] : left;
        next.push(createHash("sha256").update(Buffer.concat([left, right])).digest());
      }
      level = next;
    }
    return level[0].toString("hex");
  }
}

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  retries = MAX_RETRIES
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt++;
      if (attempt > retries) throw err;
      const delay = BASE_DELAY_MS * 2 ** attempt + Math.random() * BASE_DELAY_MS;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}
