import { describe, expect, it } from "vitest";
import { NatCore } from "./nat.js";

describe("NatCore", () => {
  it("translates a static inside-local address to its inside-global address", () => {
    const nat = new NatCore();
    nat.addStaticMapping("192.168.1.10", "203.0.113.10");
    const translated = nat.translateOutbound({
      protocol: "tcp", sourceIp: "192.168.1.10", sourcePort: 50000,
      destinationIp: "198.51.100.20", destinationPort: 443,
    }, "203.0.113.1");
    expect(translated).toMatchObject({ sourceIp: "203.0.113.10", sourcePort: 50000, type: "static" });
  });

  it("creates deterministic PAT mappings and reuses an existing flow", () => {
    const nat = new NatCore();
    const packet = { protocol: "tcp" as const, sourceIp: "192.168.1.10", sourcePort: 51000, destinationIp: "198.51.100.20", destinationPort: 443 };
    const first = nat.translateOutbound(packet, "203.0.113.1");
    const second = nat.translateOutbound(packet, "203.0.113.1");
    expect(first).toEqual(second);
    expect(first).toMatchObject({ sourceIp: "203.0.113.1", sourcePort: 10000, type: "pat" });
  });

  it("demultiplexes inbound PAT traffic to the original host and port", () => {
    const nat = new NatCore();
    const outbound = nat.translateOutbound({
      protocol: "udp", sourceIp: "192.168.1.20", sourcePort: 53000,
      destinationIp: "198.51.100.53", destinationPort: 53,
    }, "203.0.113.1");
    const inbound = nat.translateInbound({
      protocol: "udp", sourceIp: "198.51.100.53", sourcePort: 53,
      destinationIp: outbound.sourceIp, destinationPort: outbound.sourcePort,
    });
    expect(inbound).toMatchObject({ destinationIp: "192.168.1.20", destinationPort: 53000, type: "pat" });
  });

  it("does not translate unsolicited inbound PAT traffic", () => {
    const nat = new NatCore();
    expect(nat.translateInbound({
      protocol: "tcp", sourceIp: "198.51.100.20", sourcePort: 443,
      destinationIp: "203.0.113.1", destinationPort: 10000,
    })).toBeUndefined();
  });

  it("validates addresses, ports and duplicate static mappings", () => {
    const nat = new NatCore();
    expect(() => nat.addStaticMapping("192.168.1.10", "203.0.113.10")).not.toThrow();
    expect(() => nat.addStaticMapping("192.168.1.10", "203.0.113.11")).toThrow();
    expect(() => nat.translateOutbound({
      protocol: "tcp", sourceIp: "192.168.1.2", sourcePort: 0,
      destinationIp: "198.51.100.1", destinationPort: 80,
    }, "203.0.113.1")).toThrow();
  });

  it("clears dynamic PAT state without removing static mappings", () => {
    const nat = new NatCore();
    nat.addStaticMapping("192.168.1.10", "203.0.113.10");
    nat.translateOutbound({
      protocol: "tcp", sourceIp: "192.168.1.20", sourcePort: 51000,
      destinationIp: "198.51.100.20", destinationPort: 443,
    }, "203.0.113.1");
    nat.clearPatTranslations();
    expect(nat.getPatTranslations()).toHaveLength(0);
    expect(nat.getStaticMappings()).toHaveLength(1);
  });
});
