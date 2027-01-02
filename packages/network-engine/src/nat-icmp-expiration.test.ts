import { describe, expect, it } from "vitest";
import { NatCore } from "./nat.js";

describe("NatCore ICMP PAT and deterministic expiry", () => {
  it("translates ICMP echo request identifiers and restores them on the echo reply", () => {
    const nat = new NatCore();
    const outbound = nat.translateIcmpOutbound({
      protocol: "icmp",
      icmpType: "echo-request",
      sourceIp: "192.168.10.20",
      destinationIp: "203.0.113.50",
      identifier: 77,
    }, "203.0.113.1");

    expect(outbound).toMatchObject({
      sourceIp: "203.0.113.1",
      destinationIp: "203.0.113.50",
      identifier: 1,
      type: "pat",
    });
    expect(nat.getIcmpPatTranslations()).toMatchObject([{
      insideIp: "192.168.10.20",
      insideIdentifier: 77,
      publicIp: "203.0.113.1",
      publicIdentifier: 1,
      remoteIp: "203.0.113.50",
      createdAt: 0,
      lastUsedAt: 0,
    }]);

    const inbound = nat.translateIcmpInbound({
      protocol: "icmp",
      icmpType: "echo-reply",
      sourceIp: "203.0.113.50",
      destinationIp: "203.0.113.1",
      identifier: 1,
    });

    expect(inbound).toMatchObject({
      sourceIp: "203.0.113.50",
      destinationIp: "192.168.10.20",
      identifier: 77,
      type: "pat",
    });
    expect(nat.getIcmpPatTranslations()[0]?.lastUsedAt).toBe(0);
  });

  it("uses a static NAT mapping for inbound echo requests and outbound echo replies", () => {
    const nat = new NatCore();
    nat.addStaticMapping("192.168.10.50", "203.0.113.50");

    const inbound = nat.translateIcmpInbound({
      protocol: "icmp",
      icmpType: "echo-request",
      sourceIp: "203.0.113.60",
      destinationIp: "203.0.113.50",
      identifier: 99,
    });
    expect(inbound).toMatchObject({
      destinationIp: "192.168.10.50",
      identifier: 99,
      type: "static",
    });

    const outbound = nat.translateIcmpOutbound({
      protocol: "icmp",
      icmpType: "echo-reply",
      sourceIp: "192.168.10.50",
      destinationIp: "203.0.113.60",
      identifier: 99,
    }, "203.0.113.1");
    expect(outbound).toMatchObject({
      sourceIp: "203.0.113.50",
      identifier: 99,
      type: "static",
    });
    expect(nat.getIcmpPatTranslations()).toHaveLength(0);
  });

  it("expires idle TCP/UDP and ICMP PAT entries after the configured number of simulation ticks", () => {
    const nat = new NatCore(5);
    nat.translateOutbound({
      protocol: "udp",
      sourceIp: "192.168.10.20",
      sourcePort: 53000,
      destinationIp: "203.0.113.50",
      destinationPort: 53,
    }, "203.0.113.1");
    nat.translateIcmpOutbound({
      protocol: "icmp",
      icmpType: "echo-request",
      sourceIp: "192.168.10.20",
      destinationIp: "203.0.113.50",
      identifier: 7,
    }, "203.0.113.1");

    expect(nat.advanceTime(4)).toEqual({ tcpUdp: 0, icmp: 0, total: 0 });
    expect(nat.getLogicalTime()).toBe(4);

    // Reusing the same flow refreshes its idle timestamp.
    nat.translateOutbound({
      protocol: "udp",
      sourceIp: "192.168.10.20",
      sourcePort: 53000,
      destinationIp: "203.0.113.50",
      destinationPort: 53,
    }, "203.0.113.1");

    expect(nat.advanceTime(4)).toEqual({ tcpUdp: 0, icmp: 1, total: 1 });
    expect(nat.getPatTranslations()).toHaveLength(1);
    expect(nat.getIcmpPatTranslations()).toHaveLength(0);

    expect(nat.advanceTime(1)).toEqual({ tcpUdp: 1, icmp: 0, total: 1 });
    expect(nat.getPatTranslations()).toHaveLength(0);
    expect(nat.translateInbound({
      protocol: "udp",
      sourceIp: "203.0.113.50",
      sourcePort: 53,
      destinationIp: "203.0.113.1",
      destinationPort: 10000,
    })).toBeUndefined();
  });

  it("does not create PAT state for inbound echo requests or unsupported ICMP errors", () => {
    const nat = new NatCore();
    expect(nat.translateIcmpInbound({
      protocol: "icmp",
      icmpType: "echo-request",
      sourceIp: "203.0.113.50",
      destinationIp: "203.0.113.1",
      identifier: 12,
    })).toBeUndefined();

    expect(() => nat.translateIcmpOutbound({
      protocol: "icmp",
      icmpType: "echo-reply",
      sourceIp: "192.168.10.20",
      destinationIp: "203.0.113.50",
      identifier: 12,
    }, "203.0.113.1")).not.toThrow();
    expect(nat.getIcmpPatTranslations()).toHaveLength(0);
  });
});
