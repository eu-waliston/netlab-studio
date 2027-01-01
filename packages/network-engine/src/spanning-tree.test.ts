import { describe, expect, it } from "vitest";
import { NetworkTopology, SwitchCore, VirtualPc } from "./index.js";

describe("Spanning Tree Protocol", () => {
  it("blocks a redundant switch link and keeps a loop-free forwarding tree", () => {
    const topology = new NetworkTopology();
    const swA = new SwitchCore("sw-a", 4);
    const swB = new SwitchCore("sw-b", 4);
    const swC = new SwitchCore("sw-c", 4);
    for (const sw of [swA, swB, swC]) {
      sw.configureTrunkPort("GigabitEthernet0/3", [1]);
      sw.configureTrunkPort("GigabitEthernet0/4", [1]);
      topology.addSwitch(sw);
    }
    topology.connectSwitches("sw-a", "GigabitEthernet0/3", "sw-b", "GigabitEthernet0/3", "link-ab");
    topology.connectSwitches("sw-a", "GigabitEthernet0/4", "sw-c", "GigabitEthernet0/3", "link-ac");
    topology.connectSwitches("sw-b", "GigabitEthernet0/4", "sw-c", "GigabitEthernet0/4", "link-bc");

    expect(swB.getPorts().find((port) => port.id === "GigabitEthernet0/4")?.spanningTreeState).toBe("blocking");
    expect(swC.getPorts().find((port) => port.id === "GigabitEthernet0/4")?.spanningTreeState).toBe("blocking");

    const pcA = new VirtualPc("pc-a", "02:00:00:00:00:01");
    const pcB = new VirtualPc("pc-b", "02:00:00:00:00:02");
    const pcC = new VirtualPc("pc-c", "02:00:00:00:00:03");
    topology.addDevice(pcA);
    topology.addDevice(pcB);
    topology.addDevice(pcC);
    topology.connect("pc-a", "sw-a", "GigabitEthernet0/1");
    topology.connect("pc-b", "sw-b", "GigabitEthernet0/1");
    topology.connect("pc-c", "sw-c", "GigabitEthernet0/1");

    const result = topology.transmit("pc-a", "ff:ff:ff:ff:ff:ff", "stp-broadcast");
    expect(result.deliveredTo.sort()).toEqual(["pc-b", "pc-c"]);
  });

  it("recalculates the tree when a redundant link goes down", () => {
    const topology = new NetworkTopology();
    const switches = [new SwitchCore("sw-a", 2), new SwitchCore("sw-b", 2), new SwitchCore("sw-c", 2)];
    switches.forEach((sw) => {
      sw.configureTrunkPort("GigabitEthernet0/1", [1]);
      sw.configureTrunkPort("GigabitEthernet0/2", [1]);
      topology.addSwitch(sw);
    });
    topology.connectSwitches("sw-a", "GigabitEthernet0/1", "sw-b", "GigabitEthernet0/1", "ab");
    topology.connectSwitches("sw-a", "GigabitEthernet0/2", "sw-c", "GigabitEthernet0/1", "ac");
    topology.connectSwitches("sw-b", "GigabitEthernet0/2", "sw-c", "GigabitEthernet0/2", "bc");
    topology.setSwitchLinkStatus("ac", "down");
    expect(switches[0]!.getPorts().find((port) => port.id === "GigabitEthernet0/2")?.spanningTreeState).toBe("disabled");
    expect(switches[1]!.getPorts().find((port) => port.id === "GigabitEthernet0/2")?.spanningTreeState).toBe("forwarding");
    expect(switches[2]!.getPorts().find((port) => port.id === "GigabitEthernet0/2")?.spanningTreeState).toBe("forwarding");
  });

  it("validates bridge priority in 4096 increments", () => {
    const sw = new SwitchCore("sw-priority");
    sw.setBridgePriority(4096);
    expect(sw.getBridgePriority()).toBe(4096);
    expect(() => sw.setBridgePriority(1000)).toThrow("multiple of 4096");
  });
});
