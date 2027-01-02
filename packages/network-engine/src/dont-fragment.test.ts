import { describe, expect, it } from "vitest";
import {
  NetworkTopology,
  RouterCore,
  SwitchCore,
  VirtualPc,
  createIpv4Packet,
  fragmentIpv4Packet,
  readSerializedIpv4Packet,
  serializeIpv4Packet,
} from "./index.js";
import { forwardStructuredIpv4Packet } from "./forwarding.js";

function createLargeDfPacket() {
  return createIpv4Packet({
    sourceIp: "192.0.2.10",
    destinationIp: "198.51.100.20",
    ttl: 64,
    identification: 42,
    dontFragment: true,
    protocol: "udp",
    payload: { sourcePort: 53000, destinationPort: 8080, payload: "payload-".repeat(30) },
  });
}

describe("IPv4 Don't Fragment and Path MTU errors", () => {
  it("preserves the DF bit through wire serialization and parsing", () => {
    const packet = createLargeDfPacket();
    const bytes = serializeIpv4Packet(packet);
    expect(new DataView(bytes.buffer).getUint16(6, false) & 0x4000).toBe(0x4000);
    expect(readSerializedIpv4Packet(bytes)).toEqual(packet);
  });

  it("refuses to fragment a datagram whose DF flag is set", () => {
    expect(() => fragmentIpv4Packet(createLargeDfPacket(), 100))
      .toThrow("Don't Fragment flag set");
  });

  it("returns ICMP destination-unreachable code 4 with the outgoing MTU", () => {
    const router = new RouterCore("df-router", "DF-Router");
    router.addInterface({
      name: "lan",
      ipAddress: "192.0.2.1",
      subnetMask: "255.255.255.0",
      macAddress: "02:00:00:00:00:01",
    });
    router.addInterface({
      name: "wan",
      ipAddress: "198.51.100.1",
      subnetMask: "255.255.255.0",
      macAddress: "02:00:00:00:00:02",
      mtu: 100,
    });
    const packet = createIpv4Packet({
      sourceIp: "192.0.2.10",
      destinationIp: "198.51.100.20",
      ttl: 64,
      identification: 44,
      dontFragment: true,
      protocol: "udp",
      payload: { sourcePort: 53000, destinationPort: 8080, payload: "large-".repeat(40) },
    });

    const result = forwardStructuredIpv4Packet(router, "lan", packet);
    expect(result).toMatchObject({
      forwarded: false,
      reason: "fragmentation-needed",
      egressInterface: "wan",
      icmpErrorPacket: {
        sourceIp: "198.51.100.1",
        destinationIp: "192.0.2.10",
        protocol: "icmp",
        payload: { type: "destination-unreachable", code: 4, nextHopMtu: 100 },
      },
    });

    const wireError = serializeIpv4Packet(result.icmpErrorPacket!);
    expect(readSerializedIpv4Packet(wireError)).toMatchObject({
      payload: { type: "destination-unreachable", code: 4, nextHopMtu: 100 },
    });
  });

  it("delivers the fragmentation-needed error through the real Ethernet topology", () => {
    const topology = new NetworkTopology();
    const sw = new SwitchCore("df-switch", 4);
    sw.createVlan(10, "CLIENTS");
    sw.createVlan(20, "SERVERS");
    sw.configureAccessPort("GigabitEthernet0/1", 10);
    sw.configureAccessPort("GigabitEthernet0/2", 10);
    sw.configureAccessPort("GigabitEthernet0/3", 20);
    sw.configureAccessPort("GigabitEthernet0/4", 20);

    const client = new VirtualPc("df-client", "02:00:00:00:10:10");
    client.configureIpv4({ ipAddress: "192.0.2.10", subnetMask: "255.255.255.0", defaultGateway: "192.0.2.1" });
    const server = new VirtualPc("df-server", "02:00:00:00:20:20");
    server.configureIpv4({ ipAddress: "198.51.100.20", subnetMask: "255.255.255.0", defaultGateway: "198.51.100.1" });

    const router = new RouterCore("df-edge", "DF-Edge");
    router.addInterface({
      name: "lan",
      ipAddress: "192.0.2.1",
      subnetMask: "255.255.255.0",
      vlanId: 10,
      macAddress: "02:00:00:00:10:01",
    });
    router.addInterface({
      name: "wan",
      ipAddress: "198.51.100.1",
      subnetMask: "255.255.255.0",
      vlanId: 20,
      macAddress: "02:00:00:00:20:01",
      mtu: 100,
    });

    topology.addSwitch(sw);
    topology.addDevice(client);
    topology.addDevice(server);
    topology.addRouter(router);
    topology.connect(client.id, sw.id, "GigabitEthernet0/1");
    topology.connectRouter(router.id, sw.id, "GigabitEthernet0/2", "lan");
    topology.connect(server.id, sw.id, "GigabitEthernet0/3");
    topology.connectRouter(router.id, sw.id, "GigabitEthernet0/4", "wan");

    const packet = createIpv4Packet({
      sourceIp: "192.0.2.10",
      destinationIp: "198.51.100.20",
      ttl: 64,
      identification: 45,
      dontFragment: true,
      protocol: "udp",
      payload: { sourcePort: 53000, destinationPort: 8080, payload: "large-datagram-".repeat(20) },
    });
    const result = topology.forwardIpv4Packet(router.id, "lan", packet);

    expect(result.forwarding).toMatchObject({
      forwarded: false,
      reason: "fragmentation-needed",
      icmpErrorPacket: { payload: { type: "destination-unreachable", code: 4, nextHopMtu: 100 } },
    });
    expect(result.deliveredTo).toEqual([client.id]);
    const serverReceivedIpv4 = server.getReceivedFrames().some((frame) => {
      try {
        return readSerializedIpv4Packet(frame.payload as Uint8Array).protocol === "udp";
      } catch {
        return false;
      }
    });
    expect(serverReceivedIpv4).toBe(false);

    const receivedError = client.getReceivedFrames()
      .map((frame) => frame.payload)
      .filter((payload): payload is Uint8Array => payload instanceof Uint8Array)
      .map((payload) => {
        try { return readSerializedIpv4Packet(payload); } catch { return undefined; }
      })
      .find((candidate) => candidate?.protocol === "icmp");
    expect(receivedError).toMatchObject({
      sourceIp: "198.51.100.1",
      destinationIp: "192.0.2.10",
      payload: { type: "destination-unreachable", code: 4, nextHopMtu: 100 },
    });
  });
});
