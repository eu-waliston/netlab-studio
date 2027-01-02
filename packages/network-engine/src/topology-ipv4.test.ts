import { describe, expect, it } from "vitest";
import {
  NetworkTopology,
  RouterCore,
  SwitchCore,
  VirtualPc,
  createIpv4Packet,
  calculatePacketChecksums,
  readArpPacket,
  readSerializedIpv4Packet,
} from "./index.js";

function createRoutedTopology() {
  const topology = new NetworkTopology();
  const sw = new SwitchCore("sw-core", 3);
  sw.createVlan(10, "USERS");
  sw.createVlan(20, "SERVERS");
  sw.configureAccessPort("GigabitEthernet0/1", 10);
  sw.configureAccessPort("GigabitEthernet0/2", 20);
  sw.configureTrunkPort("GigabitEthernet0/3", [10, 20]);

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

  const router = new RouterCore("r1", "R1");
  router.addInterface({
    name: "G0/0.10",
    ipAddress: "192.168.10.1",
    subnetMask: "255.255.255.0",
    vlanId: 10,
    macAddress: "02:00:00:00:10:01",
  });
  router.addInterface({
    name: "G0/0.20",
    ipAddress: "192.168.20.1",
    subnetMask: "255.255.255.0",
    vlanId: 20,
    macAddress: "02:00:00:00:20:01",
  });

  topology.addSwitch(sw);
  topology.addDevice(client);
  topology.addDevice(server);
  topology.addRouter(router);
  topology.connect(client.id, sw.id, "GigabitEthernet0/1");
  topology.connect(server.id, sw.id, "GigabitEthernet0/2");
  topology.connectRouter(router.id, sw.id, "GigabitEthernet0/3", "G0/0.10");
  topology.connectRouter(router.id, sw.id, "GigabitEthernet0/3", "G0/0.20");
  return { topology, router, client, server };
}

describe("NetworkTopology structured IPv4 forwarding", () => {
  it("forwards a typed packet through ingress and egress Ethernet switching", () => {
    const { topology, client, server } = createRoutedTopology();
    const packet = createIpv4Packet({
      sourceIp: "192.168.10.10",
      destinationIp: "192.168.20.20",
      ttl: 64,
      identification: 7,
      protocol: "udp",
      payload: { sourcePort: 53000, destinationPort: 8080, payload: "hello server" },
    });

    const result = topology.forwardIpv4Packet("r1", "G0/0.10", packet);

    expect(result.forwarding).toMatchObject({
      forwarded: true,
      reason: "forwarded",
      ingressInterface: "G0/0.10",
      egressInterface: "G0/0.20",
      forwardedPacket: { ttl: 63, sourceIp: "192.168.10.10", destinationIp: "192.168.20.20" },
    });
    expect(result.deliveredTo).toEqual([server.id]);
    expect(result.arp).toEqual({ ingressResolved: true, egressResolved: true });
    expect(server.getReceivedFrames()).toHaveLength(2);
    expect(readArpPacket(server.getReceivedFrames()[0]?.payload as Uint8Array)).toMatchObject({ operation: "request", senderIp: "192.168.20.1", targetIp: "192.168.20.20" });
    expect(readSerializedIpv4Packet(server.getReceivedFrames()[1]?.payload as Uint8Array)).toMatchObject({ protocol: "udp", payload: { payload: "hello server" } });
    expect(client.getReceivedFrames()).toHaveLength(1);
    expect(readArpPacket(client.getReceivedFrames()[0]?.payload as Uint8Array)).toMatchObject({
      operation: "reply",
      senderIp: "192.168.10.1",
    });
  });

  it("reuses host and router ARP entries on subsequent routed packets", () => {
    const { topology, server } = createRoutedTopology();
    const first = createIpv4Packet({
      sourceIp: "192.168.10.10",
      destinationIp: "192.168.20.20",
      ttl: 64,
      identification: 21,
      protocol: "udp",
      payload: { sourcePort: 53001, destinationPort: 8080, payload: "first" },
    });
    topology.forwardIpv4Packet("r1", "G0/0.10", first);
    server.clearReceivedFrames();

    const second = createIpv4Packet({
      sourceIp: "192.168.10.10",
      destinationIp: "192.168.20.20",
      ttl: 64,
      identification: 22,
      protocol: "udp",
      payload: { sourcePort: 53001, destinationPort: 8080, payload: "second" },
    });
    const result = topology.forwardIpv4Packet("r1", "G0/0.10", second);

    expect(result.arp).toEqual({ ingressResolved: true, egressResolved: true });
    expect(server.getReceivedFrames()).toHaveLength(1);
    expect(readSerializedIpv4Packet(server.getReceivedFrames()[0]?.payload as Uint8Array)).toMatchObject({ identification: 22, payload: { payload: "second" } });
  });

  it("returns ICMP destination-unreachable to the source host when no route exists", () => {
    const { topology, client } = createRoutedTopology();
    const packet = createIpv4Packet({
      sourceIp: "192.168.10.10",
      destinationIp: "198.51.100.9",
      ttl: 32,
      identification: 31,
      protocol: "udp",
      payload: { sourcePort: 53002, destinationPort: 443, payload: "unreachable" },
    });

    const result = topology.forwardIpv4Packet("r1", "G0/0.10", packet);

    expect(result.forwarding).toMatchObject({ forwarded: false, reason: "no-route" });
    expect(result.forwarding.icmpErrorPacket).toMatchObject({
      protocol: "icmp",
      sourceIp: "192.168.10.1",
      destinationIp: "192.168.10.10",
      payload: { type: "destination-unreachable", code: 0 },
    });
    expect(result.deliveredTo).toEqual([client.id]);
    expect(client.getReceivedFrames()).toHaveLength(2);
    expect(readSerializedIpv4Packet(client.getReceivedFrames()[1]?.payload as Uint8Array)).toMatchObject({ protocol: "icmp", payload: { type: "destination-unreachable" } });
  });

  it("returns ICMP time-exceeded to the source host when TTL is exhausted", () => {
    const { topology, client } = createRoutedTopology();
    const packet = createIpv4Packet({
      sourceIp: "192.168.10.10",
      destinationIp: "192.168.20.20",
      ttl: 1,
      identification: 32,
      protocol: "icmp",
      payload: { type: "echo-request", identifier: 7, sequence: 1 },
    });

    const result = topology.forwardIpv4Packet("r1", "G0/0.10", packet);

    expect(result.forwarding).toMatchObject({ forwarded: false, reason: "ttl-expired" });
    expect(result.forwarding.icmpErrorPacket).toMatchObject({
      protocol: "icmp",
      payload: { type: "time-exceeded", code: 0 },
    });
    expect(result.deliveredTo).toEqual([client.id]);
    expect(client.getReceivedFrames()).toHaveLength(2);
    expect(readSerializedIpv4Packet(client.getReceivedFrames()[1]?.payload as Uint8Array)).toMatchObject({ protocol: "icmp", payload: { type: "time-exceeded", code: 0 } });
  });

  it("rejects a packet whose IPv4 header changed after checksum capture", () => {
    const { topology, server } = createRoutedTopology();
    const packet = createIpv4Packet({
      sourceIp: "192.168.10.10",
      destinationIp: "192.168.20.20",
      ttl: 64,
      identification: 99,
      protocol: "udp",
      payload: { sourcePort: 53000, destinationPort: 8080, payload: "integrity check" },
    });
    const captured = calculatePacketChecksums(packet);
    const corrupted = { ...packet, ttl: 63 };

    const result = topology.forwardIpv4Packet("r1", "G0/0.10", corrupted, captured);

    expect(result.forwarding).toMatchObject({ forwarded: false, reason: "checksum-invalid" });
    expect(result.deliveredTo).toEqual([]);
    expect(server.getReceivedFrames().filter((frame) => typeof frame.payload !== "string")).toHaveLength(0);
  });

  it("returns ICMP destination-unreachable when the selected egress interface is down", () => {
    const { topology, router, client, server } = createRoutedTopology();
    const packet = createIpv4Packet({
      sourceIp: "192.168.10.10",
      destinationIp: "192.168.20.20",
      ttl: 64,
      identification: 8,
      protocol: "udp",
      payload: { sourcePort: 53000, destinationPort: 8080, payload: "blocked" },
    });
    router.setInterfaceStatus("G0/0.20", "down");
    const result = topology.forwardIpv4Packet("r1", "G0/0.10", packet);
    expect(result.forwarding).toMatchObject({
      forwarded: false,
      reason: "interface-down",
      icmpErrorPacket: { protocol: "icmp", payload: { type: "destination-unreachable", code: 1 } },
    });
    expect(result.deliveredTo).toEqual([client.id]);
    expect(client.getReceivedFrames()).toHaveLength(2);
    expect(server.getReceivedFrames()).toHaveLength(0);
  });
});
