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


describe("Ethernet frame forwarding", () => {
  const up = (device: SwitchCore, ...ports: string[]) => {
    for (const port of ports) device.setPortOperationalStatus(port, "up");
  };

  it("learns the source MAC and floods unknown unicast only inside its VLAN", () => {
    const device = new SwitchCore();
    device.createVlan(10);
    device.configureAccessPort("GigabitEthernet0/2", 10);
    device.configureAccessPort("GigabitEthernet0/3", 10);
    up(device, "GigabitEthernet0/1", "GigabitEthernet0/2", "GigabitEthernet0/3");
    const result = device.forwardFrame("GigabitEthernet0/2", {
      sourceMac: "00:00:00:00:00:02",
      destinationMac: "00:00:00:00:00:99",
    });
    expect(result.reason).toBe("unknown-unicast");
    expect(result.egress.map((port) => port.portId)).toEqual(["GigabitEthernet0/3"]);
    expect(device.lookupMacAddress("00:00:00:00:00:02", 10)?.portId).toBe("GigabitEthernet0/2");
  });

  it("forwards known unicast to the learned port only", () => {
    const device = new SwitchCore();
    up(device, "GigabitEthernet0/1", "GigabitEthernet0/2", "GigabitEthernet0/3");
    device.learnMacAddress("00:00:00:00:00:02", 1, "GigabitEthernet0/2");
    const result = device.forwardFrame("GigabitEthernet0/1", {
      sourceMac: "00:00:00:00:00:01",
      destinationMac: "00:00:00:00:00:02",
    });
    expect(result.reason).toBe("known-unicast");
    expect(result.egress.map((port) => port.portId)).toEqual(["GigabitEthernet0/2"]);
  });

  it("floods broadcast frames to eligible ports and marks trunk egress as tagged", () => {
    const device = new SwitchCore();
    device.createVlan(20);
    device.configureTrunkPort("GigabitEthernet0/3", [1, 20]);
    up(device, "GigabitEthernet0/1", "GigabitEthernet0/2", "GigabitEthernet0/3");
    const result = device.forwardFrame("GigabitEthernet0/1", {
      sourceMac: "00:00:00:00:00:01",
      destinationMac: "ff:ff:ff:ff:ff:ff",
    });
    expect(result.reason).toBe("broadcast");
    expect(result.egress).toEqual([
      { portId: "GigabitEthernet0/2", vlanId: 1, tagged: false },
      { portId: "GigabitEthernet0/3", vlanId: 1, tagged: true },
    ]);
  });

  it("requires and validates VLAN tags on trunk ingress", () => {
    const device = new SwitchCore();
    device.createVlan(20);
    device.configureTrunkPort("GigabitEthernet0/1", [20]);
    up(device, "GigabitEthernet0/1");
    expect(() => device.forwardFrame("GigabitEthernet0/1", {
      sourceMac: "00:00:00:00:00:01",
      destinationMac: "00:00:00:00:00:02",
    })).toThrow("VLAN ID is required");
    expect(() => device.forwardFrame("GigabitEthernet0/1", {
      sourceMac: "00:00:00:00:00:01",
      destinationMac: "00:00:00:00:00:02",
      vlanId: 1,
    })).toThrow("does not allow VLAN 1");
  });

  it("drops frames when the known destination is on the ingress port", () => {
    const device = new SwitchCore();
    up(device, "GigabitEthernet0/1");
    device.learnMacAddress("00:00:00:00:00:02", 1, "GigabitEthernet0/1");
    const result = device.forwardFrame("GigabitEthernet0/1", {
      sourceMac: "00:00:00:00:00:01",
      destinationMac: "00:00:00:00:00:02",
    });
    expect(result.reason).toBe("same-port");
    expect(result.egress).toHaveLength(0);
  });
});
