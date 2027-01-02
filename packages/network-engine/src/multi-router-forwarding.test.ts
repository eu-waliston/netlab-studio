import { describe, expect, it } from "vitest";
import {
  NetworkTopology,
  RouterCore,
  SwitchCore,
  VirtualPc,
  createIpv4Packet,
  readArpPacket,
  readSerializedIpv4Packet,
} from "./index.js";

function createTwoRouterTopology() {
  const topology = new NetworkTopology();

  const userSwitch = new SwitchCore("sw-users", 2);
  userSwitch.createVlan(10, "USERS");
  userSwitch.configureAccessPort("GigabitEthernet0/1", 10);
  userSwitch.configureAccessPort("GigabitEthernet0/2", 10);

  const transitSwitch = new SwitchCore("sw-transit", 2);
  transitSwitch.createVlan(100, "TRANSIT");
  transitSwitch.configureAccessPort("GigabitEthernet0/1", 100);
  transitSwitch.configureAccessPort("GigabitEthernet0/2", 100);

  const serverSwitch = new SwitchCore("sw-servers", 2);
  serverSwitch.createVlan(20, "SERVERS");
  serverSwitch.configureAccessPort("GigabitEthernet0/1", 20);
  serverSwitch.configureAccessPort("GigabitEthernet0/2", 20);

  const client = new VirtualPc("client", "02:00:00:00:10:10");
  client.configureIpv4({
    ipAddress: "192.168.10.10",
    subnetMask: "255.255.255.0",
    defaultGateway: "192.168.10.1",
  });
  const server = new VirtualPc("server", "02:00:00:00:20:20");
  server.configureIpv4({
    ipAddress: "192.168.20.20",
    subnetMask: "255.255.255.0",
    defaultGateway: "192.168.20.1",
  });

  const r1 = new RouterCore("r1", "R1");
  r1.addInterface({
    name: "G0/0.10",
    ipAddress: "192.168.10.1",
    subnetMask: "255.255.255.0",
    vlanId: 10,
    macAddress: "02:00:00:00:10:01",
  });
  r1.addInterface({
    name: "G0/1.100",
    ipAddress: "10.0.0.1",
    subnetMask: "255.255.255.252",
    vlanId: 100,
    macAddress: "02:00:00:00:00:01",
  });

  const r2 = new RouterCore("r2", "R2");
  r2.addInterface({
    name: "G0/1.100",
    ipAddress: "10.0.0.2",
    subnetMask: "255.255.255.252",
    vlanId: 100,
    macAddress: "02:00:00:00:00:02",
  });
  r2.addInterface({
    name: "G0/0.20",
    ipAddress: "192.168.20.1",
    subnetMask: "255.255.255.0",
    vlanId: 20,
    macAddress: "02:00:00:00:20:01",
  });

  r1.addStaticRoute({
    networkAddress: "192.168.20.0",
    subnetMask: "255.255.255.0",
    nextHop: "10.0.0.2",
    interfaceName: "G0/1.100",
  });
  r2.addStaticRoute({
    networkAddress: "192.168.10.0",
    subnetMask: "255.255.255.0",
    nextHop: "10.0.0.1",
    interfaceName: "G0/1.100",
  });

  topology.addSwitch(userSwitch);
  topology.addSwitch(transitSwitch);
  topology.addSwitch(serverSwitch);
  topology.addDevice(client);
  topology.addDevice(server);
  topology.addRouter(r1);
  topology.addRouter(r2);

  topology.connect(client.id, userSwitch.id, "GigabitEthernet0/1");
  topology.connectRouter(r1.id, userSwitch.id, "GigabitEthernet0/2", "G0/0.10");
  topology.connectRouter(r1.id, transitSwitch.id, "GigabitEthernet0/1", "G0/1.100");
  topology.connectRouter(r2.id, transitSwitch.id, "GigabitEthernet0/2", "G0/1.100");
  topology.connectRouter(r2.id, serverSwitch.id, "GigabitEthernet0/1", "G0/0.20");
  topology.connect(server.id, serverSwitch.id, "GigabitEthernet0/2");

  return { topology, client, server, r1, r2 };
}

function createUdpPacket(destinationIp: string, identification: number, ttl = 64) {
  return createIpv4Packet({
    sourceIp: "192.168.10.10",
    destinationIp,
    ttl,
    identification,
    protocol: "udp",
    payload: { sourcePort: 53000, destinationPort: 8080, payload: "two-router payload" },
  });
}

describe("NetworkTopology multi-router IPv4 forwarding", () => {
  it("forwards a packet across two routers with a fresh Ethernet hop and TTL decrement at each router", () => {
    const { topology, server } = createTwoRouterTopology();

    const result = topology.forwardIpv4Packet(
      "r1",
      "G0/0.10",
      createUdpPacket("192.168.20.20", 101),
    );

    expect(result.forwarding).toMatchObject({
      forwarded: true,
      reason: "forwarded",
      ingressInterface: "G0/1.100",
      egressInterface: "G0/0.20",
      forwardedPacket: {
        sourceIp: "192.168.10.10",
        destinationIp: "192.168.20.20",
        ttl: 62,
        identification: 101,
      },
    });
    expect(result.deliveredTo).toEqual(["server"]);
    expect(result.arp).toEqual({ ingressResolved: true, egressResolved: true });
    expect(server.getReceivedFrames()).toHaveLength(2);
    expect(readSerializedIpv4Packet(server.getReceivedFrames()[1]!.payload as Uint8Array)).toMatchObject({
      sourceIp: "192.168.10.10",
      destinationIp: "192.168.20.20",
      ttl: 62,
      payload: { payload: "two-router payload" },
    });
  });

  it("reuses the ARP cache independently on the transit and destination LANs", () => {
    const { topology, server } = createTwoRouterTopology();
    topology.forwardIpv4Packet("r1", "G0/0.10", createUdpPacket("192.168.20.20", 102));
    server.clearReceivedFrames();

    const result = topology.forwardIpv4Packet(
      "r1",
      "G0/0.10",
      createUdpPacket("192.168.20.20", 103),
    );

    expect(result.forwarding.forwarded).toBe(true);
    expect(result.arp).toEqual({ ingressResolved: true, egressResolved: true });
    expect(server.getReceivedFrames()).toHaveLength(1);
    expect(readSerializedIpv4Packet(server.getReceivedFrames()[0]!.payload as Uint8Array)).toMatchObject({
      identification: 103,
      ttl: 62,
    });
  });

  it("stops a routing loop when a packet returns to a router already visited", () => {
    const { topology, client, r1, r2 } = createTwoRouterTopology();
    r1.addStaticRoute({
      networkAddress: "198.51.100.0",
      subnetMask: "255.255.255.0",
      nextHop: "10.0.0.2",
      interfaceName: "G0/1.100",
    });
    r2.addStaticRoute({
      networkAddress: "198.51.100.0",
      subnetMask: "255.255.255.0",
      nextHop: "10.0.0.1",
      interfaceName: "G0/1.100",
    });

    const result = topology.forwardIpv4Packet(
      "r1",
      "G0/0.10",
      createUdpPacket("198.51.100.9", 104),
    );

    expect(result.forwarding).toMatchObject({ forwarded: false, reason: "no-route" });
    expect(result.forwarding.forwardedPacket).toBeUndefined();
    expect(result.deliveredTo).toEqual([]);
    expect(client.getReceivedFrames()).toHaveLength(1);
    expect(readArpPacket(client.getReceivedFrames()[0]?.payload as Uint8Array)).toMatchObject({
      operation: "reply",
      senderIp: "192.168.10.1",
    });
  });
  it("keeps NAT state across a multi-router path and translates the return packet", () => {
    const { topology, client, server, r1 } = createTwoRouterTopology();
    r1.configureNatInterface("G0/0.10", "inside");
    r1.configureNatInterface("G0/1.100", "outside");

    const outbound = topology.forwardIpv4Packet(
      "r1",
      "G0/0.10",
      createUdpPacket("192.168.20.20", 105),
    );

    expect(outbound.forwarding).toMatchObject({
      forwarded: true,
      natApplied: false,
      natAppliedOnPath: true,
      forwardedPacket: {
        sourceIp: "192.168.10.10",
        destinationIp: "192.168.20.20",
        ttl: 62,
        payload: { sourcePort: 53000 },
      },
    });
    expect(outbound.deliveredTo).toEqual([server.id]);
    const receivedRequest = readSerializedIpv4Packet(
      server.getReceivedFrames().at(-1)!.payload as Uint8Array,
    );
    expect(receivedRequest).toMatchObject({
      sourceIp: "10.0.0.1",
      destinationIp: "192.168.20.20",
      ttl: 62,
      payload: { sourcePort: 10000, destinationPort: 8080 },
    });

    const inbound = topology.forwardIpv4Packet(
      "r2",
      "G0/0.20",
      createIpv4Packet({
        sourceIp: "192.168.20.20",
        destinationIp: "10.0.0.1",
        ttl: 64,
        identification: 106,
        protocol: "udp",
        payload: { sourcePort: 8080, destinationPort: 10000, payload: "reply" },
      }),
    );

    expect(inbound.forwarding).toMatchObject({
      forwarded: true,
      natApplied: true,
      natAppliedOnPath: true,
      forwardedPacket: {
        sourceIp: "192.168.20.20",
        destinationIp: "192.168.10.10",
        ttl: 62,
        payload: { sourcePort: 8080, destinationPort: 53000, payload: "reply" },
      },
    });
    expect(inbound.deliveredTo).toEqual([client.id]);
    expect(readSerializedIpv4Packet(
      client.getReceivedFrames().at(-1)!.payload as Uint8Array,
    )).toMatchObject({
      sourceIp: "192.168.20.20",
      destinationIp: "192.168.10.10",
      ttl: 62,
      payload: { sourcePort: 8080, destinationPort: 53000, payload: "reply" },
    });
  });

});
