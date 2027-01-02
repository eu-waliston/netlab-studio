import { describe, expect, it } from "vitest";
import {
  createIpv4Packet,
  forwardStructuredIpv4Packet,
  readIcmpQuotedPacket,
  readSerializedIpv4Packet,
  RouterCore,
  serializeIpv4Packet,
  type IcmpMessage,
  type Ipv4Packet,
} from "./index.js";

function createNatRouter(): RouterCore {
  const router = new RouterCore("icmp-nat-router", "ICMP-NAT");
  router.addInterface({
    name: "lan",
    ipAddress: "192.168.1.1",
    subnetMask: "255.255.255.0",
    macAddress: "02:00:00:00:01:01",
  });
  router.addInterface({
    name: "wan",
    ipAddress: "203.0.113.1",
    subnetMask: "255.255.255.0",
    macAddress: "02:00:00:00:02:01",
  });
  router.configureNatInterface("lan", "inside");
  router.configureNatInterface("wan", "outside");
  return router;
}

function createQuotedError(packet: Ipv4Packet, destinationIp = packet.sourceIp): Ipv4Packet {
  return createIpv4Packet({
    sourceIp: "203.0.113.254",
    destinationIp,
    ttl: 64,
    identification: 900,
    protocol: "icmp",
    payload: {
      type: "destination-unreachable",
      code: 3,
      quotedPacket: serializeIpv4Packet(packet).slice(0, 28),
    },
  });
}

function translatedOutbound(router: RouterCore, packet: Ipv4Packet): Ipv4Packet {
  const result = forwardStructuredIpv4Packet(router, "lan", packet);
  expect(result.forwarded).toBe(true);
  expect(result.natApplied).toBe(true);
  expect(result.forwardedPacket).toBeDefined();
  return result.forwardedPacket!;
}

describe("quoted ICMP errors and NAT translation", () => {
  it("serializes and parses the original IPv4 header plus eight transport bytes", () => {
    const router = createNatRouter();
    const packet = createIpv4Packet({
      sourceIp: "192.168.1.10",
      destinationIp: "203.0.113.20",
      ttl: 64,
      identification: 10,
      protocol: "udp",
      payload: { sourcePort: 53000, destinationPort: 53, payload: "dns-query" },
    });
    const outbound = translatedOutbound(router, packet);
    const error = createQuotedError(outbound);
    const decoded = readSerializedIpv4Packet(serializeIpv4Packet(error));
    const quote = (decoded.payload as IcmpMessage).quotedPacket!;

    expect(quote).toHaveLength(28);
    expect(readIcmpQuotedPacket(quote)).toMatchObject({
      protocol: "udp",
      sourceIp: outbound.sourceIp,
      destinationIp: outbound.destinationIp,
      sourcePort: (outbound.payload as { sourcePort: number }).sourcePort,
      destinationPort: 53,
    });
  });

  it("restores a PAT TCP tuple and outer destination for an inbound ICMP error", () => {
    const router = createNatRouter();
    const outbound = translatedOutbound(router, createIpv4Packet({
      sourceIp: "192.168.1.10",
      destinationIp: "203.0.113.20",
      ttl: 64,
      identification: 11,
      protocol: "tcp",
      payload: {
        sourcePort: 51000, destinationPort: 443, sequenceNumber: 1,
        acknowledgementNumber: 0, flags: ["syn"], windowSize: 4096, payload: "",
      },
    }));
    const result = forwardStructuredIpv4Packet(router, "wan", createQuotedError(outbound));

    expect(result).toMatchObject({
      forwarded: true,
      natApplied: true,
      forwardedPacket: { destinationIp: "192.168.1.10", protocol: "icmp" },
    });
    const quote = (result.forwardedPacket!.payload as IcmpMessage).quotedPacket!;
    expect(readIcmpQuotedPacket(quote)).toMatchObject({
      protocol: "tcp",
      sourceIp: "192.168.1.10",
      destinationIp: "203.0.113.20",
      sourcePort: 51000,
      destinationPort: 443,
    });
    expect(readSerializedIpv4Packet(serializeIpv4Packet(result.forwardedPacket!)).destinationIp)
      .toBe("192.168.1.10");
  });

  it("restores a PAT UDP tuple and adjusts the quoted UDP checksum", () => {
    const router = createNatRouter();
    const outbound = translatedOutbound(router, createIpv4Packet({
      sourceIp: "192.168.1.11",
      destinationIp: "203.0.113.53",
      ttl: 64,
      identification: 12,
      protocol: "udp",
      payload: { sourcePort: 53001, destinationPort: 53, payload: "dns-query" },
    }));
    const outboundQuote = serializeIpv4Packet(outbound).slice(0, 28);
    const outboundUdpChecksum = new DataView(outboundQuote.buffer).getUint16(26, false);
    const result = forwardStructuredIpv4Packet(router, "wan", createQuotedError(outbound));
    const returnedQuote = (result.forwardedPacket!.payload as IcmpMessage).quotedPacket!;
    const returnedUdpChecksum = new DataView(returnedQuote.buffer).getUint16(26, false);

    expect(result.forwarded).toBe(true);
    expect(readIcmpQuotedPacket(returnedQuote)).toMatchObject({
      protocol: "udp", sourceIp: "192.168.1.11", sourcePort: 53001,
      destinationIp: "203.0.113.53", destinationPort: 53,
    });
    expect(returnedUdpChecksum).not.toBe(outboundUdpChecksum);
    expect(readSerializedIpv4Packet(serializeIpv4Packet(result.forwardedPacket!)).protocol).toBe("icmp");
  });

  it("restores a PAT ICMP Echo identifier and embedded ICMP checksum", () => {
    const router = createNatRouter();
    const outbound = translatedOutbound(router, createIpv4Packet({
      sourceIp: "192.168.1.12",
      destinationIp: "203.0.113.8",
      ttl: 64,
      identification: 13,
      protocol: "icmp",
      payload: { type: "echo-request", identifier: 321, sequence: 7, data: "ping" },
    }));
    const result = forwardStructuredIpv4Packet(router, "wan", createQuotedError(outbound));
    const quote = (result.forwardedPacket!.payload as IcmpMessage).quotedPacket!;

    expect(result.forwarded).toBe(true);
    expect(readIcmpQuotedPacket(quote)).toMatchObject({
      protocol: "icmp",
      sourceIp: "192.168.1.12",
      destinationIp: "203.0.113.8",
      icmpType: "echo-request",
      icmpIdentifier: 321,
    });
  });

  it("translates static NAT addresses in the outer packet and quoted source", () => {
    const router = createNatRouter();
    router.addStaticNatMapping("192.168.1.40", "203.0.113.40");
    const outbound = translatedOutbound(router, createIpv4Packet({
      sourceIp: "192.168.1.40",
      destinationIp: "203.0.113.25",
      ttl: 64,
      identification: 14,
      protocol: "udp",
      payload: { sourcePort: 40000, destinationPort: 9000, payload: "static" },
    }));
    expect(outbound.sourceIp).toBe("203.0.113.40");
    const result = forwardStructuredIpv4Packet(router, "wan", createQuotedError(outbound));

    expect(result.forwarded).toBe(true);
    expect(result.forwardedPacket?.destinationIp).toBe("192.168.1.40");
    expect(readIcmpQuotedPacket((result.forwardedPacket!.payload as IcmpMessage).quotedPacket!))
      .toMatchObject({ sourceIp: "192.168.1.40", sourcePort: 40000 });
  });

  it("rejects an ICMP error whose quote has no matching NAT state", () => {
    const router = createNatRouter();
    const unrelated = createIpv4Packet({
      sourceIp: "203.0.113.1",
      destinationIp: "203.0.113.99",
      ttl: 63,
      identification: 15,
      protocol: "udp",
      payload: { sourcePort: 12345, destinationPort: 53, payload: "untracked" },
    });
    const result = forwardStructuredIpv4Packet(router, "wan", createQuotedError(unrelated));
    expect(result.forwarded).toBe(false);
    expect(result.reason).toBe("nat-unmatched");
  });
  it("quotes the original datagram in generated destination-unreachable and time-exceeded errors", () => {
    const noRouteRouter = new RouterCore("no-route-router", "NoRoute");
    noRouteRouter.addInterface({
      name: "lan", ipAddress: "192.0.2.1", subnetMask: "255.255.255.0",
      macAddress: "02:00:00:00:03:01",
    });
    const originalNoRoute = createIpv4Packet({
      sourceIp: "192.0.2.10", destinationIp: "198.51.100.10",
      ttl: 32, identification: 21, protocol: "udp",
      payload: { sourcePort: 54000, destinationPort: 53, payload: "dns" },
    });
    const noRoute = forwardStructuredIpv4Packet(noRouteRouter, "lan", originalNoRoute);
    const unreachable = noRoute.icmpErrorPacket!;
    expect((unreachable.payload as IcmpMessage).type).toBe("destination-unreachable");
    expect(readIcmpQuotedPacket((unreachable.payload as IcmpMessage).quotedPacket!)).toMatchObject({
      protocol: "udp", sourceIp: "192.0.2.10", destinationIp: "198.51.100.10",
      sourcePort: 54000, destinationPort: 53,
    });

    const ttlRouter = new RouterCore("ttl-router", "TTL");
    ttlRouter.addInterface({
      name: "lan", ipAddress: "192.0.2.1", subnetMask: "255.255.255.0",
      macAddress: "02:00:00:00:04:01",
    });
    ttlRouter.addInterface({
      name: "wan", ipAddress: "198.51.100.1", subnetMask: "255.255.255.0",
      macAddress: "02:00:00:00:04:02",
    });
    const originalExpired = createIpv4Packet({
      sourceIp: "192.0.2.11", destinationIp: "198.51.100.20",
      ttl: 1, identification: 22, protocol: "udp",
      payload: { sourcePort: 54001, destinationPort: 53, payload: "dns" },
    });
    const expired = forwardStructuredIpv4Packet(ttlRouter, "lan", originalExpired);
    const timeExceeded = expired.icmpErrorPacket!;
    expect((timeExceeded.payload as IcmpMessage).type).toBe("time-exceeded");
    expect(readIcmpQuotedPacket((timeExceeded.payload as IcmpMessage).quotedPacket!)).toMatchObject({
      protocol: "udp", sourceIp: "192.0.2.11", destinationIp: "198.51.100.20",
      sourcePort: 54001, destinationPort: 53,
    });
    expect(readSerializedIpv4Packet(serializeIpv4Packet(timeExceeded)).protocol).toBe("icmp");
  });

});
