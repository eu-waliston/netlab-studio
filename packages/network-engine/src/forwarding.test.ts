import { describe, expect, it } from "vitest";
import { forwardStructuredIpv4Packet } from "./forwarding.js";
import { createIpv4Packet } from "./packet.js";
import { RouterCore } from "./router-core.js";

describe("structured IPv4 forwarding", () => {
  it("routes a typed UDP packet and decrements TTL", () => {
    const router = new RouterCore();
    router.addInterface({ name: "lan", ipAddress: "10.0.0.1", subnetMask: "255.255.255.0", macAddress: "02:00:00:00:00:01" });
    router.addInterface({ name: "wan", ipAddress: "203.0.113.1", subnetMask: "255.255.255.0", macAddress: "02:00:00:00:00:02" });
    const packet = createIpv4Packet({ sourceIp: "10.0.0.2", destinationIp: "203.0.113.9", ttl: 64, identification: 1,
      protocol: "udp", payload: { sourcePort: 50000, destinationPort: 53, payload: "query" } });
    const result = forwardStructuredIpv4Packet(router, "lan", packet);
    expect(result.forwarded).toBe(true);
    expect(result.forwardedPacket?.ttl).toBe(63);
    expect(result.egressInterface).toBe("wan");
  });
  it("applies PAT before route lookup for inside traffic", () => {
    const router = new RouterCore();
    router.addInterface({ name: "lan", ipAddress: "10.0.0.1", subnetMask: "255.255.255.0", macAddress: "02:00:00:00:00:01" });
    router.addInterface({ name: "wan", ipAddress: "203.0.113.1", subnetMask: "255.255.255.0", macAddress: "02:00:00:00:00:02" });
    router.configureNatInterface("lan", "inside");
    router.configureNatInterface("wan", "outside");
    const packet = createIpv4Packet({ sourceIp: "10.0.0.2", destinationIp: "203.0.113.9", ttl: 64, identification: 2,
      protocol: "tcp", payload: { sourcePort: 50000, destinationPort: 443, sequenceNumber: 1,
        acknowledgementNumber: 0, flags: ["syn"], windowSize: 4096, payload: "" } });
    const result = forwardStructuredIpv4Packet(router, "lan", packet);
    expect(result.forwarded).toBe(true);
    expect(result.natApplied).toBe(true);
    expect(result.forwardedPacket?.sourceIp).toBe("203.0.113.1");
  });
  it("creates an ICMP destination-unreachable response when no route exists", () => {
    const router = new RouterCore();
    router.addInterface({ name: "lan", ipAddress: "10.0.0.1", subnetMask: "255.255.255.0", macAddress: "02:00:00:00:00:01" });
    const packet = createIpv4Packet({
      sourceIp: "10.0.0.2", destinationIp: "198.51.100.9", ttl: 32, identification: 9,
      protocol: "udp", payload: { sourcePort: 40000, destinationPort: 443, payload: "hello" },
    });
    const result = forwardStructuredIpv4Packet(router, "lan", packet);
    expect(result.reason).toBe("no-route");
    expect(result.icmpErrorPacket).toMatchObject({
      sourceIp: "10.0.0.1",
      destinationIp: "10.0.0.2",
      protocol: "icmp",
      payload: { type: "destination-unreachable", code: 0 },
    });
  });

  it("rejects packets whose TTL expires", () => {
    const router = new RouterCore();
    router.addInterface({ name: "lan", ipAddress: "10.0.0.1", subnetMask: "255.255.255.0", macAddress: "02:00:00:00:00:01" });
    router.addInterface({ name: "wan", ipAddress: "203.0.113.1", subnetMask: "255.255.255.0", macAddress: "02:00:00:00:00:02" });
    const packet = createIpv4Packet({ sourceIp: "10.0.0.2", destinationIp: "203.0.113.9", ttl: 1, identification: 3,
      protocol: "icmp", payload: { type: "echo-request" } });
    expect(forwardStructuredIpv4Packet(router, "lan", packet).reason).toBe("ttl-expired");
  });
});
