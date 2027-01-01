import { describe, expect, it } from "vitest";
import { NetworkTopology, SwitchCore, VirtualPc } from "./index.js";

describe("multi-switch topology forwarding", () => {
  function createTwoSwitchLab() {
    const topology = new NetworkTopology();
    const first = new SwitchCore("sw-access", 3);
    const second = new SwitchCore("sw-distribution", 3);
    for (const sw of [first, second]) {
      sw.createVlan(10, "USERS");
      sw.configureTrunkPort("GigabitEthernet0/3", [10]);
    }
    first.configureAccessPort("GigabitEthernet0/1", 10);
    second.configureAccessPort("GigabitEthernet0/1", 10);
    const pc1 = new VirtualPc("pc-a", "02:00:00:00:00:0a");
    pc1.configureIpv4({ ipAddress: "192.168.10.10", subnetMask: "255.255.255.0" });
    const pc2 = new VirtualPc("pc-b", "02:00:00:00:00:0b");
    pc2.configureIpv4({ ipAddress: "192.168.10.20", subnetMask: "255.255.255.0" });
    topology.addSwitch(first);
    topology.addSwitch(second);
    topology.addDevice(pc1);
    topology.addDevice(pc2);
    topology.connect(pc1.id, first.id, "GigabitEthernet0/1");
    topology.connect(pc2.id, second.id, "GigabitEthernet0/1");
    topology.connectSwitches(first.id, "GigabitEthernet0/3", second.id, "GigabitEthernet0/3");
    return { topology, first, second, pc1, pc2 };
  }

  it("forwards frames between hosts connected to different switches", () => {
    const { topology, pc1, pc2 } = createTwoSwitchLab();
    const result = topology.transmit(pc1.id, pc2.networkInterface.macAddress, "hello", 10);
    expect(result.deliveredTo).toContain(pc2.id);
    expect(pc2.getReceivedFrames().some((frame) => frame.payload === "hello")).toBe(true);
  });

  it("completes an ARP and ICMP ping across the switch trunk", () => {
    const { topology, pc1, pc2 } = createTwoSwitchLab();
    expect(topology.ping(pc1.id, "192.168.10.20")).toMatchObject({
      reachable: true, reason: "echo-reply", arpResolved: true, echoReplies: 1,
    });
  });

  it("rejects switch links unless both ports are trunks with a shared VLAN", () => {
    const topology = new NetworkTopology();
    const first = new SwitchCore("first", 2);
    const second = new SwitchCore("second", 2);
    first.createVlan(10);
    second.createVlan(20);
    first.configureTrunkPort("GigabitEthernet0/2", [10]);
    second.configureTrunkPort("GigabitEthernet0/2", [20]);
    topology.addSwitch(first);
    topology.addSwitch(second);
    expect(() => topology.connectSwitches(first.id, "GigabitEthernet0/2", second.id, "GigabitEthernet0/2"))
      .toThrow("share at least one allowed VLAN");
  });

  it("stops forwarding when the inter-switch link is down", () => {
    const { topology, first, second, pc1, pc2 } = createTwoSwitchLab();
    topology.setSwitchLinkStatus("switch-link-1", "down");
    const result = topology.transmit(pc1.id, pc2.networkInterface.macAddress, "blocked", 10);
    expect(result.deliveredTo).not.toContain(pc2.id);
    expect(second.getMacAddressTable()).toHaveLength(0);
  });
});
