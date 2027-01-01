import { describe, expect, it } from "vitest";
import { NetworkTopology, VirtualPc, SwitchCore } from "./index.js";

describe("Device and link model", () => {
  it("connects two PCs to a switch and delivers an Ethernet frame", () => {
    const topology = new NetworkTopology();
    const sw = new SwitchCore("sw-1", 4);
    const pc1 = new VirtualPc("pc-1", "02:00:00:00:00:01", "192.168.1.10");
    const pc2 = new VirtualPc("pc-2", "02:00:00:00:00:02", "192.168.1.20");
    topology.addSwitch(sw);
    topology.addDevice(pc1);
    topology.addDevice(pc2);
    topology.connect("pc-1", "sw-1", "GigabitEthernet0/1");
    topology.connect("pc-2", "sw-1", "GigabitEthernet0/2");

    const result = topology.transmit("pc-1", pc2.networkInterface.macAddress, "hello");
    expect(result.forwarding.reason).toBe("unknown-unicast");
    expect(result.deliveredTo).toEqual(["pc-2"]);
    expect(pc2.getReceivedFrames()[0]?.payload).toBe("hello");
    expect(sw.lookupMacAddress(pc1.networkInterface.macAddress, 1)?.portId).toBe("GigabitEthernet0/1");
  });

  it("moves link and interface state down together", () => {
    const topology = new NetworkTopology();
    const sw = new SwitchCore("sw-1", 2);
    const pc = new VirtualPc("pc-1", "02:00:00:00:00:01");
    topology.addSwitch(sw);
    topology.addDevice(pc);
    const link = topology.connect("pc-1", "sw-1", "GigabitEthernet0/1");
    topology.setLinkStatus(link.id, "down");
    expect(pc.networkInterface.status).toBe("down");
    expect(sw.getPorts()[0]?.operationalStatus).toBe("down");
    expect(() => topology.transmit("pc-1", "ff:ff:ff:ff:ff:ff")).toThrow("is not connected");
  });

  it("rejects duplicate device IDs and occupied switch ports", () => {
    const topology = new NetworkTopology();
    topology.addSwitch(new SwitchCore("sw-1", 2));
    topology.addDevice(new VirtualPc("pc-1", "02:00:00:00:00:01"));
    expect(() => topology.addDevice(new VirtualPc("pc-1", "02:00:00:00:00:02"))).toThrow("already exists");
    topology.connect("pc-1", "sw-1", "GigabitEthernet0/1");
    topology.addDevice(new VirtualPc("pc-2", "02:00:00:00:00:03"));
    expect(() => topology.connect("pc-2", "sw-1", "GigabitEthernet0/1")).toThrow("already connected");
  });

  it("disconnects a link and frees the switch port", () => {
    const topology = new NetworkTopology();
    topology.addSwitch(new SwitchCore("sw-1", 2));
    topology.addDevice(new VirtualPc("pc-1", "02:00:00:00:00:01"));
    topology.connect("pc-1", "sw-1", "GigabitEthernet0/1");
    topology.disconnect("link-1");
    expect(topology.getLinks()).toHaveLength(0);
  });
});
