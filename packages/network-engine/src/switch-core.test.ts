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

  it("assigns an access port to an existing VLAN", () => {
    const device = new SwitchCore();
    device.createVlan(10, "ADMIN");
    const port = device.configureAccessPort("GigabitEthernet0/1", 10);
    expect(port.mode).toBe("access");
    expect(port.accessVlan).toBe(10);
  });

  it("rejects assigning a port to a missing VLAN", () => {
    const device = new SwitchCore();
    expect(() => device.configureAccessPort("GigabitEthernet0/1", 99)).toThrow("VLAN 99 does not exist");
  });

  it("configures a trunk with existing VLANs only", () => {
    const device = new SwitchCore();
    device.createVlan(10);
    const port = device.configureTrunkPort("GigabitEthernet0/8", [10, 1, 10]);
    expect(port.mode).toBe("trunk");
    expect(port.allowedVlans).toEqual([1, 10]);
  });

  it("prevents deleting VLAN 1 and VLANs assigned to ports", () => {
    const device = new SwitchCore();
    expect(() => device.deleteVlan(1)).toThrow("default VLAN 1");
    device.createVlan(20);
    device.configureAccessPort("GigabitEthernet0/2", 20);
    expect(() => device.deleteVlan(20)).toThrow("assigned");
  });

  it("learns MAC addresses per VLAN", () => {
    const device = new SwitchCore();
    const entry = device.learnMacAddress("AA:BB:CC:DD:EE:FF", 1, "GigabitEthernet0/1");
    expect(entry.macAddress).toBe("aa:bb:cc:dd:ee:ff");
    expect(device.getMacAddressTable()).toHaveLength(1);
  });
});