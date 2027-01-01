import { describe, expect, it } from "vitest";
import { SwitchCore } from "./switch-core.js";

describe("SwitchCore", () => {
  it("starts with VLAN 1 and eight ports", () => {
    const device = new SwitchCore();
    expect(device.getVlans()).toEqual([{ id: 1, name: "default", status: "active" }]);
    expect(device.getPorts()).toHaveLength(8);
  });

  it("creates and renames VLANs", () => {
    const device = new SwitchCore();
    device.createVlan(10);
    device.renameVlan(10, "ADMIN");
    expect(device.getVlans()).toContainEqual({ id: 10, name: "ADMIN", status: "active" });
  });

  it("assigns access ports and rejects missing VLANs", () => {
    const device = new SwitchCore();
    device.createVlan(10, "ADMIN");
    expect(device.configureAccessPort("GigabitEthernet0/1", 10).accessVlan).toBe(10);
    expect(() => device.configureAccessPort("GigabitEthernet0/1", 99)).toThrow("VLAN 99 does not exist");
  });

  it("configures trunks with unique, sorted, existing VLANs", () => {
    const device = new SwitchCore();
    device.createVlan(10);
    expect(device.configureTrunkPort("GigabitEthernet0/8", [10, 1, 10]).allowedVlans).toEqual([1, 10]);
    expect(() => device.configureTrunkPort("GigabitEthernet0/8", [99])).toThrow("VLAN 99 does not exist");
  });

  it("prevents deleting VLAN 1 and VLANs assigned to ports", () => {
    const device = new SwitchCore();
    expect(() => device.deleteVlan(1)).toThrow("default VLAN 1");
    device.createVlan(20);
    device.configureAccessPort("GigabitEthernet0/2", 20);
    expect(() => device.deleteVlan(20)).toThrow("assigned");
  });

  it("learns MAC addresses per VLAN and moves them when seen on another port", () => {
    const device = new SwitchCore();
    const mac = "AA:BB:CC:DD:EE:FF";
    expect(device.learnMacAddress(mac, 1, "GigabitEthernet0/1").macAddress).toBe("aa:bb:cc:dd:ee:ff");
    expect(device.learnMacAddress(mac, 1, "GigabitEthernet0/2").portId).toBe("GigabitEthernet0/2");
    expect(device.getMacAddressTable()).toHaveLength(1);
  });

  it("keeps the same MAC independent across VLANs", () => {
    const device = new SwitchCore();
    device.createVlan(10);
    device.configureAccessPort("GigabitEthernet0/2", 10);
    device.learnMacAddress("00:11:22:33:44:55", 1, "GigabitEthernet0/1");
    device.learnMacAddress("00:11:22:33:44:55", 10, "GigabitEthernet0/2");
    expect(device.getMacAddressTable()).toHaveLength(2);
  });

  it("rejects learning a MAC on a port that does not carry the VLAN", () => {
    const device = new SwitchCore();
    device.createVlan(30);
    expect(() => device.learnMacAddress("00:11:22:33:44:55", 30, "GigabitEthernet0/1"))
      .toThrow("does not carry VLAN 30");
  });

  it("clears learned MACs when a port goes down or changes access VLAN", () => {
    const device = new SwitchCore();
    device.learnMacAddress("00:11:22:33:44:55", 1, "GigabitEthernet0/1");
    device.configureAccessPort("GigabitEthernet0/1", 1);
    expect(device.getMacAddressTable()).toHaveLength(0);
    device.learnMacAddress("00:11:22:33:44:55", 1, "GigabitEthernet0/1");
    device.setPortAdminStatus("GigabitEthernet0/1", "down");
    expect(device.getMacAddressTable()).toHaveLength(0);
  });

  it("supports lookup, removal and filtered table clearing", () => {
    const device = new SwitchCore();
    device.createVlan(10);
    device.configureAccessPort("GigabitEthernet0/2", 10);
    device.learnMacAddress("00:11:22:33:44:55", 1, "GigabitEthernet0/1");
    device.learnMacAddress("00:11:22:33:44:66", 10, "GigabitEthernet0/2");
    expect(device.lookupMacAddress("00:11:22:33:44:55", 1)?.portId).toBe("GigabitEthernet0/1");
    expect(device.removeMacAddress("00:11:22:33:44:55", 1)).toBe(true);
    expect(device.clearMacAddressTable({ vlanId: 10 })).toBe(1);
    expect(device.getMacAddressTable()).toHaveLength(0);
  });
});
