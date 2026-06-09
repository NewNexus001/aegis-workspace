import { createPublicClient, http, getAddress, type PublicClient } from "viem";
import "dotenv/config";

const MIN_STAKE_BLOCKS = 5n;

const RPC_URL = process.env.PHAROS_RPC_URL ?? "";

interface StakeCondition {
  staker: `0x${string}`;
  token: `0x${string}`;
  amount: bigint;
  lockBlock: bigint;
}

let client: PublicClient = createPublicClient({ transport: http(RPC_URL || undefined) });

const activeStakes = new Map<`0x${string}`, StakeCondition>();

export function configureClient(rpcUrl: string): void {
  client = createPublicClient({ transport: http(rpcUrl) });
}

export async function registerStake(
  staker: `0x${string}`,
  token: `0x${string}`,
  amount: bigint,
  lockBlock: bigint
): Promise<void> {
  const addr = getAddress(staker);
  activeStakes.set(addr, { staker: addr, token: getAddress(token), amount, lockBlock });
}

export async function validateStake(staker: `0x${string}`, requiredAmount: bigint): Promise<boolean> {
  const addr = getAddress(staker);
  const stake = activeStakes.get(addr);
  if (!stake) return false;
  if (stake.amount < requiredAmount) return false;

  const currentBlock = await client.getBlockNumber();
  if (currentBlock - stake.lockBlock < MIN_STAKE_BLOCKS) return false;

  return true;
}

export function clearStake(staker: `0x${string}`): void {
  activeStakes.delete(getAddress(staker));
}
