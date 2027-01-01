import { describe, expect, it } from "vitest";
import { NetworkTopology, SwitchCore, VirtualPc } from "./index.js";
import { serializeEthernetFrame, ETHERTYPE_ARP } from "./ethernet-wire.js";

describe("serialized Ethernet topology", () => {
  it("decodes a wire frame and forwards its payload through switching", () => {
    const topology = new NetworkTopology();
    const sw = new SwitchCore("sw-1", 2);
    const source = new VirtualPc("pc-1", "02:00:00:00:00:01");
    const target = new VirtualPc("pc-2", "02:00:00:00:00:02");
    topology.addSwitch(sw);
    topology.addDevice(source);
    topology.addDevice(target);
    topology.connect("pc-1", "sw-1", "GigabitEthernet0/1");
    topology.connect("pc-2", "sw-1", "GigabitEthernet0/2");
    const bytes = serializeEthernetFrame({ sourceMac: source.networkInterface.macAddress, destinationMac: "ff:ff:ff:ff:ff:ff" }, ETHERTYPE_ARP, new Uint8Array([8, 6, 1]));
    const result = topology.transmitSerializedFrame("pc-1", bytes);
    expect(result.deliveredTo).toContain("pc-2");
    expect(result.etherType).toBe(ETHERTYPE_ARP);
    expect(target.getReceivedFrames()[0]?.payload).toEqual(new Uint8Array([8, 6, 1]));
    expect(result.serializedFrame).toEqual(bytes);
  });
});
