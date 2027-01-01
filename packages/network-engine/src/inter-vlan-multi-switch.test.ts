import { describe, expect, it } from "vitest";
import { NetworkTopology, RouterCore, SwitchCore, VirtualPc } from "./index.js";

function createRoutedMultiSwitchLab() {
  const topology = new NetworkTopology();
  const access = new SwitchCore("sw-access", 3);
  const distribution = new SwitchCore("sw-distribution", 4);
  const destination = new SwitchCore("sw-destination", 3);

  for (const sw of [access, distribution, destination]) {
    sw.createVlan(10, "USERS");
    sw.createVlan(20, "SERVERS");
  }
  access.configureAccessPort("GigabitEthernet0/1", 10);
  access.configureTrunkPort("GigabitEthernet0/3", [10, 20]);
  distribution.configureTrunkPort("GigabitEthernet0/3", [10, 20]);
  distribution.configureTrunkPort("GigabitEthernet0/4", [10, 20]);
  distribution.configureTrunkPort("GigabitEthernet0/2", [10, 20]);
  destination.configureAccessPort("GigabitEthernet0/1", 20);
  destination.configureTrunkPort("GigabitEthernet0/3", [10, 20]);

  const pc = new VirtualPc("pc-user", "02:00:00:00:10:10");
  pc.configureIpv4({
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

  const router = new RouterCore("r1");
  router.addInterface({
    name: "GigabitEthernet0/0.10",
    ipAddress: "192.168.10.1",
    subnetMask: "255.255.255.0",
    vlanId: 10,
    macAddress: "02:00:00:00:10:01",
  });
  router.addInterface({
    name: "GigabitEthernet0/0.20",
    ipAddress: "192.168.20.1",
    subnetMask: "255.255.255.0",
    vlanId: 20,
    macAddress: "02:00:00:00:20:01",
  });

  topology.addSwitch(access);
  topology.addSwitch(distribution);
  topology.addSwitch(destination);
  topology.addDevice(pc);
  topology.addDevice(server);
  topology.addRouter(router);
  topology.connect(pc.id, access.id, "GigabitEthernet0/1");
  topology.connect(server.id, destination.id, "GigabitEthernet0/1");
  topology.connectSwitches(access.id, "GigabitEthernet0/3", distribution.id, "GigabitEthernet0/3");
  topology.connectSwitches(distribution.id, "GigabitEthernet0/4", destination.id, "GigabitEthernet0/3");
  topology.connectRouter(router.id, distribution.id, "GigabitEthernet0/2", "GigabitEthernet0/0.10");
  topology.connectRouter(router.id, distribution.id, "GigabitEthernet0/2", "GigabitEthernet0/0.20");

  return { topology, access, distribution, destination, pc, server };
}

describe("inter-VLAN routing across multiple switches", () => {
  it("routes an ICMP ping between VLANs on different access switches", () => {
    const { topology, pc, server } = createRoutedMultiSwitchLab();

    expect(topology.ping(pc.id, "192.168.20.20")).toMatchObject({
      reachable: true,
      reason: "echo-reply",
      arpResolved: true,
      echoReplies: 1,
    });
    expect(server.getReceivedFrames().some((frame) => typeof frame.payload === "string" && frame.payload.startsWith("ICMP_ECHO_REQUEST"))).toBe(true);
    expect(pc.getReceivedFrames().some((frame) => typeof frame.payload === "string" && frame.payload.startsWith("ICMP_ECHO_REPLY"))).toBe(true);
  });

  it("fails when the inter-switch path to the destination VLAN is down", () => {
    const { topology, pc } = createRoutedMultiSwitchLab();
    topology.setSwitchLinkStatus("switch-link-2", "down");

    expect(topology.ping(pc.id, "192.168.20.20")).toMatchObject({
      reachable: false,
      reason: "echo-timeout",
      echoReplies: 0,
    });
  });
});
