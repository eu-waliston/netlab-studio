import { describe, expect, it } from "vitest";
import {
  AccessControlList,
  NetworkTopology,
  RouterCore,
  SwitchCore,
  VirtualPc,
  createIpv4Packet,
  readArpPacket,
  readSerializedIpv4Packet,
} from "./index.js";

function createNatForwardingTopology(options: {
  clientIp?: string;
  serverIp?: string;
  staticMapping?: { insideLocalIp: string; insideGlobalIp: string };
} = {}) {
  const topology = new NetworkTopology();
  const sw = new SwitchCore("nat-edge-switch", 4);
  sw.createVlan(10, "INSIDE");
  sw.createVlan(20, "OUTSIDE");
  sw.configureAccessPort("GigabitEthernet0/1", 10);
  sw.configureAccessPort("GigabitEthernet0/2", 20);
  sw.configureAccessPort("GigabitEthernet0/3", 10);
  sw.configureAccessPort("GigabitEthernet0/4", 20);

  const clientIp = options.clientIp ?? "192.168.10.20";
  const serverIp = options.serverIp ?? "203.0.113.50";
  const client = new VirtualPc("inside-client", "02:00:00:00:10:20");
  client.configureIpv4({
    ipAddress: clientIp,
    subnetMask: "255.255.255.0",
    defaultGateway: "192.168.10.1",
  });
  const server = new VirtualPc("outside-server", "02:00:00:00:20:50");
  server.configureIpv4({
    ipAddress: serverIp,
    subnetMask: "255.255.255.0",
    defaultGateway: "203.0.113.1",
  });

  const router = new RouterCore("nat-edge", "NAT-EDGE");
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
  topology.connect(server.id, sw.id, "GigabitEthernet0/2");
  topology.connectRouter(router.id, sw.id, "GigabitEthernet0/3", "G0/0.10");
  topology.connectRouter(router.id, sw.id, "GigabitEthernet0/4", "G0/1.20");

  return { topology, router, client, server };
}

function createUdpPacket(config: {
  sourceIp: string;
  destinationIp: string;
  sourcePort: number;
  destinationPort: number;
  identification: number;
  payload: string;
}) {
  return createIpv4Packet({
    sourceIp: config.sourceIp,
    destinationIp: config.destinationIp,
    ttl: 64,
    identification: config.identification,
    protocol: "udp",
    payload: {
      sourcePort: config.sourcePort,
      destinationPort: config.destinationPort,
      payload: config.payload,
    },
  });
}

describe("NetworkTopology NAT and ACL packet forwarding", () => {
  it("forwards outbound PAT and translates the reply through the same Ethernet topology", () => {
    const { topology, router, client, server } = createNatForwardingTopology();

    const outbound = topology.forwardIpv4Packet(
      router.id,
      "G0/0.10",
      createUdpPacket({
        sourceIp: "192.168.10.20",
        destinationIp: "203.0.113.50",
        sourcePort: 53000,
        destinationPort: 53,
        identification: 201,
        payload: "dns-query",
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
        payload: { sourcePort: 10000, destinationPort: 53, payload: "dns-query" },
      },
    });
    expect(outbound.deliveredTo).toEqual([server.id]);
    expect(router.getNatTranslations()).toMatchObject([
      {
        protocol: "udp",
        insideIp: "192.168.10.20",
        insidePort: 53000,
        publicIp: "203.0.113.1",
        publicPort: 10000,
        remoteIp: "203.0.113.50",
        remotePort: 53,
      },
    ]);
    const receivedOutbound = readSerializedIpv4Packet(
      server.getReceivedFrames().at(-1)!.payload as Uint8Array,
    );
    expect(receivedOutbound).toMatchObject({
      sourceIp: "203.0.113.1",
      destinationIp: "203.0.113.50",
      ttl: 63,
      payload: { sourcePort: 10000, destinationPort: 53, payload: "dns-query" },
    });

    const inbound = topology.forwardIpv4Packet(
      router.id,
      "G0/1.20",
      createUdpPacket({
        sourceIp: "203.0.113.50",
        destinationIp: "203.0.113.1",
        sourcePort: 53,
        destinationPort: 10000,
        identification: 202,
        payload: "dns-response",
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
        payload: { sourcePort: 53, destinationPort: 53000, payload: "dns-response" },
      },
    });
    expect(inbound.deliveredTo).toEqual([client.id]);
    const receivedInbound = readSerializedIpv4Packet(
      client.getReceivedFrames().at(-1)!.payload as Uint8Array,
    );
    expect(receivedInbound).toMatchObject({
      sourceIp: "203.0.113.50",
      destinationIp: "192.168.10.20",
      ttl: 63,
      payload: { sourcePort: 53, destinationPort: 53000, payload: "dns-response" },
    });
  });

  it("translates static NAT on an inbound packet and delivers it to the private host", () => {
    const { topology, router, client, server } = createNatForwardingTopology({
      clientIp: "192.168.10.50",
      serverIp: "203.0.113.60",
      staticMapping: {
        insideLocalIp: "192.168.10.50",
        insideGlobalIp: "203.0.113.50",
      },
    });

    const result = topology.forwardIpv4Packet(
      router.id,
      "G0/1.20",
      createUdpPacket({
        sourceIp: "203.0.113.60",
        destinationIp: "203.0.113.50",
        sourcePort: 40000,
        destinationPort: 8080,
        identification: 203,
        payload: "static-nat-request",
      }),
    );

    expect(result.forwarding).toMatchObject({
      forwarded: true,
      natApplied: true,
      egressInterface: "G0/0.10",
      forwardedPacket: {
        sourceIp: "203.0.113.60",
        destinationIp: "192.168.10.50",
        ttl: 63,
        payload: { destinationPort: 8080, payload: "static-nat-request" },
      },
    });
    expect(result.deliveredTo).toEqual([client.id]);
    expect(readSerializedIpv4Packet(client.getReceivedFrames().at(-1)!.payload as Uint8Array)).toMatchObject({
      sourceIp: "203.0.113.60",
      destinationIp: "192.168.10.50",
      payload: { destinationPort: 8080 },
    });
    expect(router.getStaticNatMappings()).toEqual([
      { insideLocalIp: "192.168.10.50", insideGlobalIp: "203.0.113.50" },
    ]);
    expect(server.getReceivedFrames()).toHaveLength(1);
    expect(readArpPacket(server.getReceivedFrames()[0]?.payload as Uint8Array)).toMatchObject({
      operation: "reply",
      senderIp: "203.0.113.1",
    });
  });

  it("applies inbound ACLs before NAT and prevents denied packets from reaching the inside host", () => {
    const { topology, router, client } = createNatForwardingTopology({
      clientIp: "192.168.10.50",
      serverIp: "203.0.113.60",
      staticMapping: {
        insideLocalIp: "192.168.10.50",
        insideGlobalIp: "203.0.113.50",
      },
    });
    const acl = new AccessControlList("OUTSIDE-IN");
    acl.addRule({
      id: "deny-untrusted-source",
      action: "deny",
      protocol: "udp",
      sourceNetwork: "203.0.113.0",
      sourceMask: "255.255.255.0",
      destinationPort: 8080,
    });
    router.attachAccessList("G0/1.20", "inbound", acl);

    const result = topology.forwardIpv4Packet(
      router.id,
      "G0/1.20",
      createUdpPacket({
        sourceIp: "203.0.113.60",
        destinationIp: "203.0.113.50",
        sourcePort: 40000,
        destinationPort: 8080,
        identification: 204,
        payload: "blocked",
      }),
    );

    expect(result.forwarding).toMatchObject({
      forwarded: false,
      reason: "acl-denied",
      natApplied: false,
    });
    expect(result.deliveredTo).toEqual([]);
    expect(client.getReceivedFrames().every((frame) => {
      try {
        readSerializedIpv4Packet(frame.payload as Uint8Array);
        return false;
      } catch {
        return true;
      }
    })).toBe(true);
  });

  it("applies outbound ACLs after PAT translation and blocks the translated packet", () => {
    const { topology, router, server } = createNatForwardingTopology();
    const acl = new AccessControlList("OUTSIDE-OUT");
    acl.addRule({
      id: "deny-dns",
      action: "deny",
      protocol: "udp",
      destinationPort: 53,
    });
    router.attachAccessList("G0/1.20", "outbound", acl);

    const result = topology.forwardIpv4Packet(
      router.id,
      "G0/0.10",
      createUdpPacket({
        sourceIp: "192.168.10.20",
        destinationIp: "203.0.113.50",
        sourcePort: 53000,
        destinationPort: 53,
        identification: 205,
        payload: "blocked-dns",
      }),
    );

    expect(result.forwarding).toMatchObject({
      forwarded: false,
      reason: "acl-denied",
      natApplied: true,
    });
    expect(result.deliveredTo).toEqual([]);
    expect(server.getReceivedFrames()).toHaveLength(0);
  });
});
