import { describe, expect, it } from "vitest";
import { createIpv4Packet } from "./packet.js";
import { readSerializedIpv4Packet, serializeIpv4Packet, validateSerializedIpv4Packet } from "./wire.js";

describe("IPv4 wire serialization", () => {
  const packets = [
    createIpv4Packet({
      sourceIp: "192.0.2.10", destinationIp: "198.51.100.20", ttl: 64, identification: 11,
      protocol: "tcp",
      payload: { sourcePort: 51000, destinationPort: 443, sequenceNumber: 7, acknowledgementNumber: 0, flags: ["syn"], windowSize: 4096, payload: "hello" },
    }),
    createIpv4Packet({
      sourceIp: "192.0.2.10", destinationIp: "198.51.100.20", ttl: 64, identification: 12,
      protocol: "udp", payload: { sourcePort: 53000, destinationPort: 53, payload: "dns query" },
    }),
    createIpv4Packet({
      sourceIp: "192.0.2.10", destinationIp: "198.51.100.20", ttl: 64, identification: 13,
      protocol: "icmp", payload: { type: "echo-request", code: 0, identifier: 9, sequence: 1, data: "ping" },
    }),
  ];

  it.each(packets)("serializes and reads back a valid $protocol datagram", (packet) => {
    const bytes = serializeIpv4Packet(packet);
    expect(validateSerializedIpv4Packet(bytes)).toBe(true);
    expect(readSerializedIpv4Packet(bytes)).toEqual(packet);
  });

  it("rejects datagrams corrupted in the IPv4 header or transport payload", () => {
    const bytes = serializeIpv4Packet(packets[1]!);
    const headerCorruption = bytes.slice();
    headerCorruption[8] = 63;
    const payloadCorruption = bytes.slice();
    payloadCorruption[payloadCorruption.length - 1] ^= 0x01;
    expect(validateSerializedIpv4Packet(headerCorruption)).toBe(false);
    expect(validateSerializedIpv4Packet(payloadCorruption)).toBe(false);
  });

  it("rejects malformed lengths and unsupported IPv4 options", () => {
    const bytes = serializeIpv4Packet(packets[0]!);
    const invalidLength = bytes.slice();
    invalidLength[3] -= 1;
    const options = bytes.slice();
    options[0] = 0x46;
    expect(validateSerializedIpv4Packet(invalidLength)).toBe(false);
    expect(validateSerializedIpv4Packet(options)).toBe(false);
  });
});
