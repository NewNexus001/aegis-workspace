# @aegis/anvita-flow-state-sync

MCP state sync buffer with probabilistic batching.

- Batches 100 entries → single Merkle root commit
- Exponential backoff + jitter retry handler
