# Packet checksums

The network engine exposes deterministic checksum helpers for its structured packet model:

- IPv4: RFC 791 one's-complement checksum over a fixed 20-byte header (no options).
- TCP: one's-complement checksum over the TCP header, UTF-8 payload bytes and IPv4 pseudo-header.
- UDP: one's-complement checksum over the UDP header, UTF-8 payload bytes and IPv4 pseudo-header; a computed zero is represented as 0xffff.
- ICMP: one's-complement checksum over the ICMP message and UTF-8 data.

Use `calculatePacketChecksums(packet)` to capture the checksum values for a packet, then `validatePacketChecksums(packet, expected)` to detect changes to fields covered by those checksums. `assertValidPacketChecksums` throws when validation fails.

## Scope

This is checksum calculation over a deterministic serialization of the current in-memory model, not a complete wire-protocol implementation. IPv4 options, fragmentation fields, TCP options, binary application payloads and actual Ethernet/IP byte serialization are not represented by the current packet model. The checksum helpers are not yet automatically attached to packets or enforced by topology forwarding; callers explicitly calculate and validate them.
