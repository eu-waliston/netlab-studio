import { describe, expect, it } from "vitest";
import {
  NetworkTopology,
  RouterCore,
  SwitchCore,
  VirtualPc,
  createIpv4Packet,
  readSerializedIpv4Packet,
} from "./index.js";
import type { UdpDatagram } from "./packet.js";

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

  const client = new VirtualPc("mtu-client", "02:00:00:00:10:10");
  client.configureIpv4({
    ipAddress: "192.168.10.10",
    subnetMask: "255.255.255.0",
    defaultGateway: "192.168.10.1",
  });
  const server = new VirtualPc("mtu-server", "02:00:00:00:20:20");
  server.configureIpv4({
    ipAddress: "192.168.20.20",
    subnetMask: "255.255.255.0",
    defaultGateway: "192.168.20.1",
  });

  const r1 = new RouterCore("mtu-r1", "MTU-R1");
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

  const r2 = new RouterCore("mtu-r2", "MTU-R2");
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

function createLargePacket(payloadLength = 240) {
  return createIpv4Packet({
    sourceIp: "192.168.10.10",
    destinationIp: "192.168.20.20",
    ttl: 64,
    identification: 900,
    protocol: "udp",
    payload: {
      sourcePort: 53000,
      destinationPort: 8080,
      payload: "netlab-fragmentation-".repeat(Math.ceil(payloadLength / 21)).slice(0, payloadLength),
    },
  });
}

describe("MTU-aware multi-router IPv4 forwarding", () => {
  it("fragments at each egress MTU, reassembles at the next router and destination host", () => {
    const { topology, server, r1, r2 } = createTwoRouterTopology();
    r1.configureInterfaceMtu("G0/1.100", 100);
    r2.configureInterfaceMtu("G0/0.20", 84);

    const packet = createLargePacket();
    const result = topology.forwardIpv4Packet("mtu-r1", "G0/0.10", packet);

    expect(result.forwarding).toMatchObject({
      forwarded: true,
      reason: "forwarded",
      ingressInterface: "G0/1.100",
      egressInterface: "G0/0.20",
      forwardedPacket: {
        ttl: 62,
        identification: 900,
        destinationIp: "192.168.20.20",
      },
    });
    expect(result.deliveredTo).toEqual([server.id]);

    const delivered = readSerializedIpv4Packet(server.getReceivedFrames().at(-1)!.payload as Uint8Array);
    expect(delivered).toMatchObject({
      sourceIp: "192.168.10.10",
      destinationIp: "192.168.20.20",
      ttl: 62,
      identification: 900,
      payload: { payload: (packet.payload as UdpDatagram).payload },
    });
    expect(r2.getIpv4ReassemblyStats()).toMatchObject({ pendingDatagrams: 0, bufferedBytes: 0 });
    expect(server.getIpv4ReassemblyStats()).toMatchObject({ pendingDatagrams: 0, bufferedBytes: 0 });
  });

  it("keeps the default 1500-byte MTU and validates explicit MTU configuration", () => {
    const router = new RouterCore();
    const iface = router.addInterface({
      name: "lan",
      ipAddress: "192.0.2.1",
      subnetMask: "255.255.255.0",
      macAddress: "02:00:00:00:00:01",
    });
    expect(iface.mtu).toBe(1500);
    expect(router.configureInterfaceMtu("lan", 576).mtu).toBe(576);
    expect(() => router.configureInterfaceMtu("lan", 67)).toThrow("between 68 and 65535");
    expect(() => router.configureInterfaceMtu("lan", 65_536)).toThrow("between 68 and 65535");
  });
});
