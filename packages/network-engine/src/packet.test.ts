import { describe, expect, it } from "vitest";
import { createIpv4Packet, decrementIpv4Ttl, rewriteIpv4Packet } from "./packet.js";

describe("structured IPv4 packets", () => {
  it("creates a validated TCP packet with a copied segment", () => {
    const packet = createIpv4Packet({
      sourceIp: "192.168.10.10", destinationIp: "198.51.100.20",
      ttl: 64, identification: 7, protocol: "tcp",
      payload: {
        sourcePort: 51000, destinationPort: 443, sequenceNumber: 100,
        acknowledgementNumber: 0, flags: ["syn"], windowSize: 64240, payload: "hello",
      },
    });
    expect(packet.version).toBe(4);
    expect(packet.payload).toMatchObject({ sourcePort: 51000, destinationPort: 443, flags: ["syn"] });
    (packet.payload as { flags: string[] }).flags.push("ack");
    expect((packet.payload as { flags: string[] }).flags).toEqual(["syn", "ack"]);
  });

  it("decrements TTL without mutating the original packet", () => {
    const packet = createIpv4Packet({
      sourceIp: "192.168.10.10", destinationIp: "198.51.100.20",
      ttl: 64, identification: 1, protocol: "udp",
      payload: { sourcePort: 53000, destinationPort: 53, payload: "query" },
    });
    const forwarded = decrementIpv4Ttl(packet);
    expect(forwarded.ttl).toBe(63);
    expect(packet.ttl).toBe(64);
  });

  it("rejects packets whose TTL has expired", () => {
    const packet = createIpv4Packet({
      sourceIp: "192.168.10.10", destinationIp: "198.51.100.20",
      ttl: 1, identification: 1, protocol: "icmp",
      payload: { type: "echo-request", identifier: 5, sequence: 1 },
    });
    expect(() => decrementIpv4Ttl(packet)).toThrow("IPv4 TTL expired");
  });

  it("rewrites IPv4 addresses and TCP/UDP ports immutably", () => {
    const packet = createIpv4Packet({
      sourceIp: "192.168.10.10", destinationIp: "198.51.100.20",
      ttl: 64, identification: 2, protocol: "tcp",
      payload: {
        sourcePort: 51000, destinationPort: 443, sequenceNumber: 1,
        acknowledgementNumber: 0, flags: ["syn"], windowSize: 4096, payload: "",
      },
    });
    const translated = rewriteIpv4Packet(packet,
      { sourceIp: "203.0.113.1" }, { sourcePort: 10000 });
    expect(translated).toMatchObject({
      sourceIp: "203.0.113.1",
      payload: { sourcePort: 10000, destinationPort: 443 },
    });
    expect(packet.sourceIp).toBe("192.168.10.10");
    expect((packet.payload as { sourcePort: number }).sourcePort).toBe(51000);
  });

  it("rejects invalid ports and malformed IPv4 addresses", () => {
    expect(() => createIpv4Packet({
      sourceIp: "999.1.1.1", destinationIp: "198.51.100.20",
      ttl: 64, identification: 1, protocol: "udp",
      payload: { sourcePort: 0, destinationPort: 53, payload: "" },
    })).toThrow();
  });
});
