import { describe, expect, it } from "vitest";
import {
  AccessControlList,
  NetworkTopology,
  RouterCore,
  SwitchCore,
  VirtualPc,
  createIpv4Packet,
  readSerializedIpv4Packet,
} from "./index.js";

function createIcmpNatTopology(options: {
  clientIp?: string;
  serverIp?: string;
  staticMapping?: { insideLocalIp: string; insideGlobalIp: string };
} = {}) {
  const topology = new NetworkTopology();
  const sw = new SwitchCore("icmp-nat-switch", 4);
  sw.createVlan(10, "INSIDE");
  sw.createVlan(20, "OUTSIDE");
  sw.configureAccessPort("GigabitEthernet0/1", 10);
  sw.configureAccessPort("GigabitEthernet0/2", 10);
  sw.configureAccessPort("GigabitEthernet0/3", 20);
  sw.configureAccessPort("GigabitEthernet0/4", 20);

  const clientIp = options.clientIp ?? "192.168.10.20";
  const serverIp = options.serverIp ?? "203.0.113.50";
  const client = new VirtualPc("icmp-client", "02:00:00:00:10:20");
  client.configureIpv4({
    ipAddress: clientIp,
    subnetMask: "255.255.255.0",
    defaultGateway: "192.168.10.1",
  });
  const server = new VirtualPc("icmp-server", "02:00:00:00:20:50");
  server.configureIpv4({
    ipAddress: serverIp,
    subnetMask: "255.255.255.0",
    defaultGateway: "203.0.113.1",
  });

  const router = new RouterCore("icmp-nat-edge", "ICMP-NAT-EDGE");
  router.addInterface({
    name: "G0/0.10",
    ipAddress: "192.168.10.1",
    subnetMask: "255.255.255.0",
    vlanId: 10,
    macAddress: "02:00:00:00:10:01",
  });
  router.addInterface({
    name: "G0/1.20",
    ipAddress: "203.0.113.1",
    subnetMask: "255.255.255.0",
    vlanId: 20,
    macAddress: "02:00:00:00:20:01",
  });
  router.configureNatInterface("G0/0.10", "inside");
  router.configureNatInterface("G0/1.20", "outside");
  if (options.staticMapping) {
    router.addStaticNatMapping(
      options.staticMapping.insideLocalIp,
      options.staticMapping.insideGlobalIp,
    );
  }

  topology.addSwitch(sw);
  topology.addDevice(client);
  topology.addDevice(server);
  topology.addRouter(router);
  topology.connect(client.id, sw.id, "GigabitEthernet0/1");
  topology.connectRouter(router.id, sw.id, "GigabitEthernet0/2", "G0/0.10");
  topology.connect(server.id, sw.id, "GigabitEthernet0/3");
  topology.connectRouter(router.id, sw.id, "GigabitEthernet0/4", "G0/1.20");

  return { topology, router, client, server };
}

function echoPacket(config: {
  sourceIp: string;
  destinationIp: string;
  type: "echo-request" | "echo-reply";
  identifier: number;
  identification: number;
}) {
  return createIpv4Packet({
    sourceIp: config.sourceIp,
    destinationIp: config.destinationIp,
    ttl: 64,
    identification: config.identification,
    protocol: "icmp",
    payload: { type: config.type, identifier: config.identifier, sequence: 1 },
  });
}

describe("NetworkTopology ICMP NAT forwarding", () => {
  it("translates outbound echo requests and returns echo replies to the original inside host", () => {
    const { topology, router, client, server } = createIcmpNatTopology();

    const outbound = topology.forwardIpv4Packet(
      router.id,
      "G0/0.10",
      echoPacket({
        sourceIp: "192.168.10.20",
        destinationIp: "203.0.113.50",
        type: "echo-request",
        identifier: 123,
        identification: 301,
      }),
    );

    expect(outbound.forwarding).toMatchObject({
      forwarded: true,
      natApplied: true,
      egressInterface: "G0/1.20",
      forwardedPacket: {
        sourceIp: "203.0.113.1",
        destinationIp: "203.0.113.50",
        ttl: 63,
        payload: { type: "echo-request", identifier: 1, sequence: 1 },
      },
    });
    expect(outbound.deliveredTo).toEqual([server.id]);
    expect(router.getIcmpNatTranslations()).toMatchObject([{
      insideIp: "192.168.10.20",
      insideIdentifier: 123,
      publicIp: "203.0.113.1",
      publicIdentifier: 1,
      remoteIp: "203.0.113.50",
    }]);
    expect(readSerializedIpv4Packet(server.getReceivedFrames().at(-1)!.payload as Uint8Array)).toMatchObject({
      sourceIp: "203.0.113.1",
      destinationIp: "203.0.113.50",
      payload: { type: "echo-request", identifier: 1 },
    });

    const inbound = topology.forwardIpv4Packet(
      router.id,
      "G0/1.20",
      echoPacket({
        sourceIp: "203.0.113.50",
        destinationIp: "203.0.113.1",
        type: "echo-reply",
        identifier: 1,
        identification: 302,
      }),
    );

    expect(inbound.forwarding).toMatchObject({
      forwarded: true,
      natApplied: true,
      egressInterface: "G0/0.10",
      forwardedPacket: {
        sourceIp: "203.0.113.50",
        destinationIp: "192.168.10.20",
        ttl: 63,
        payload: { type: "echo-reply", identifier: 123 },
      },
    });
    expect(inbound.deliveredTo).toEqual([client.id]);
    expect(readSerializedIpv4Packet(client.getReceivedFrames().at(-1)!.payload as Uint8Array)).toMatchObject({
      sourceIp: "203.0.113.50",
      destinationIp: "192.168.10.20",
      payload: { type: "echo-reply", identifier: 123 },
    });
  });

  it("translates inbound echo requests through static NAT and translates the echo reply source", () => {
    const { topology, router, client, server } = createIcmpNatTopology({
      clientIp: "192.168.10.50",
      serverIp: "203.0.113.60",
      staticMapping: {
        insideLocalIp: "192.168.10.50",
        insideGlobalIp: "203.0.113.50",
      },
    });

    const inbound = topology.forwardIpv4Packet(
      router.id,
      "G0/1.20",
      echoPacket({
        sourceIp: "203.0.113.60",
        destinationIp: "203.0.113.50",
        type: "echo-request",
        identifier: 88,
        identification: 303,
      }),
    );

    expect(inbound.forwarding).toMatchObject({
      forwarded: true,
      natApplied: true,
      egressInterface: "G0/0.10",
      forwardedPacket: {
        sourceIp: "203.0.113.60",
        destinationIp: "192.168.10.50",
        payload: { type: "echo-request", identifier: 88 },
      },
    });
    expect(inbound.deliveredTo).toEqual([client.id]);

    const outbound = topology.forwardIpv4Packet(
      router.id,
      "G0/0.10",
      echoPacket({
        sourceIp: "192.168.10.50",
        destinationIp: "203.0.113.60",
        type: "echo-reply",
        identifier: 88,
        identification: 304,
      }),
    );

    expect(outbound.forwarding).toMatchObject({
      forwarded: true,
      natApplied: true,
      egressInterface: "G0/1.20",
      forwardedPacket: {
        sourceIp: "203.0.113.50",
        destinationIp: "203.0.113.60",
        payload: { type: "echo-reply", identifier: 88 },
      },
    });
    expect(outbound.deliveredTo).toEqual([server.id]);
    expect(router.getIcmpNatTranslations()).toHaveLength(0);
  });

  it("expires an idle ICMP PAT mapping and rejects a late echo reply", () => {
    const { topology, router, client, server } = createIcmpNatTopology();

    topology.forwardIpv4Packet(
      router.id,
      "G0/0.10",
      echoPacket({
        sourceIp: "192.168.10.20",
        destinationIp: "203.0.113.50",
        type: "echo-request",
        identifier: 123,
        identification: 305,
      }),
    );
    expect(router.getIcmpNatTranslations()).toHaveLength(1);

    expect(router.advanceNatTime(300)).toMatchObject({ icmp: 1, total: 1 });
    expect(router.getIcmpNatTranslations()).toHaveLength(0);

    const inbound = topology.forwardIpv4Packet(
      router.id,
      "G0/1.20",
      echoPacket({
        sourceIp: "203.0.113.50",
        destinationIp: "203.0.113.1",
        type: "echo-reply",
        identifier: 1,
        identification: 306,
      }),
    );

    expect(inbound.forwarding).toMatchObject({ forwarded: false, reason: "nat-unmatched" });
    expect(inbound.deliveredTo).toEqual([]);
    expect(client.getReceivedFrames().some((frame) => {
      try {
        const packet = readSerializedIpv4Packet(frame.payload as Uint8Array);
        return packet.protocol === "icmp" && "type" in packet.payload && packet.payload.type === "echo-reply";
      } catch {
        return false;
      }
    })).toBe(false);
    expect(server.getReceivedFrames().some((frame) => {
      try {
        const packet = readSerializedIpv4Packet(frame.payload as Uint8Array);
        return packet.protocol === "icmp" && "type" in packet.payload && packet.payload.type === "echo-request";
      } catch {
        return false;
      }
    })).toBe(true);
  });

  it("applies inbound ACL policy to ICMP before attempting address translation", () => {
    const { topology, router, client } = createIcmpNatTopology({
      clientIp: "192.168.10.50",
      serverIp: "203.0.113.60",
      staticMapping: {
        insideLocalIp: "192.168.10.50",
        insideGlobalIp: "203.0.113.50",
      },
    });
    const acl = new AccessControlList("OUTSIDE-ICMP-IN");
    acl.addRule({ id: "deny-echo", action: "deny", protocol: "icmp" });
    router.attachAccessList("G0/1.20", "inbound", acl);

    const result = topology.forwardIpv4Packet(
      router.id,
      "G0/1.20",
      echoPacket({
        sourceIp: "203.0.113.60",
        destinationIp: "203.0.113.50",
        type: "echo-request",
        identifier: 44,
        identification: 307,
      }),
    );

    expect(result.forwarding).toMatchObject({
      forwarded: false,
      reason: "acl-denied",
      natApplied: false,
    });
    expect(result.deliveredTo).toEqual([]);
    expect(router.getIcmpNatTranslations()).toHaveLength(0);
    expect(client.getReceivedFrames().every((frame) => {
      try {
        readSerializedIpv4Packet(frame.payload as Uint8Array);
        return false;
      } catch {
        return true;
      }
    })).toBe(true);
  });
});
