import { describe, expect, it } from "vitest";
import { createIpv4Packet } from "./packet.js";
import { calculatePacketChecksums, validatePacketChecksums } from "./checksums.js";

describe("IPv4 and transport checksums", () => {
  it.each(["tcp", "udp", "icmp"] as const)("calculates stable checksums for %s packets", (protocol) => {
    const payload = protocol === "tcp"
      ? { sourcePort: 51000, destinationPort: 80, sequenceNumber: 7, acknowledgementNumber: 0, flags: ["syn"] as ("syn")[], windowSize: 4096, payload: "hello" }
      : protocol === "udp"
        ? { sourcePort: 53000, destinationPort: 53, payload: "query" }
        : { type: "echo-request" as const, identifier: 7, sequence: 1, data: "hello" };
    const packet = createIpv4Packet({
      sourceIp: "192.0.2.10", destinationIp: "198.51.100.20",
      ttl: 64, identification: 42, protocol, payload,
    });
    const checksums = calculatePacketChecksums(packet);
    expect(checksums.ipv4Header).toBeGreaterThanOrEqual(0);
    expect(checksums.ipv4Header).toBeLessThanOrEqual(0xffff);
    expect(checksums.transport).toBeGreaterThanOrEqual(0);
    expect(checksums.transport).toBeLessThanOrEqual(0xffff);
    expect(validatePacketChecksums(packet, checksums)).toBe(true);
  });

  it("detects a corrupted IPv4 header field", () => {
    const packet = createIpv4Packet({
      sourceIp: "192.0.2.10", destinationIp: "198.51.100.20",
      ttl: 64, identification: 42, protocol: "udp",
      payload: { sourcePort: 53000, destinationPort: 53, payload: "query" },
    });
    const sentChecksums = calculatePacketChecksums(packet);
    expect(validatePacketChecksums({ ...packet, ttl: 63 }, sentChecksums)).toBe(false);
  });

  it("detects corrupted TCP/UDP/ICMP payloads", () => {
    const packet = createIpv4Packet({
      sourceIp: "192.0.2.10", destinationIp: "198.51.100.20",
      ttl: 64, identification: 42, protocol: "icmp",
      payload: { type: "echo-request", identifier: 7, sequence: 1, data: "original" },
    });
    const sentChecksums = calculatePacketChecksums(packet);
    expect(validatePacketChecksums({
      ...packet,
      payload: { ...packet.payload, data: "corrupted" },
    }, sentChecksums)).toBe(false);
  });
});
