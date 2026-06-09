# @aegis/zk-invoice-parser

Regex-driven invoice metadata extractor for the Pharos Network.

- Parses `INV <amount> <currency> <timestamp> <ref>` format
- Financial inputs as BigInt scaled to 10^6 fixed-point
- `toTAI()` leap-second-safe chronology
