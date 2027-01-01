import type {
  MacAddressEntry,
  NetworkPort,
  PortStatus,
  VirtualSwitchSnapshot,
  Vlan,
} from "./types.js";

export class SwitchCore {
  private readonly vlans = new Map<number, Vlan>();
  private readonly ports = new Map<string, NetworkPort>();
  private readonly macAddressTable = new Map<string, MacAddressEntry>();
  private hostname: string;

  constructor(
    readonly id = "switch-1",
    portCount = 8,
    hostname = "Switch",
  ) {
    if (!Number.isInteger(portCount) || portCount < 1 || portCount > 256) {
      throw new RangeError("portCount must be an integer between 1 and 256");
    }

    this.hostname = hostname;
    this.vlans.set(1, { id: 1, name: "default", status: "active" });

    for (let index = 1; index <= portCount; index += 1) {
      const name = `GigabitEthernet0/${index}`;
      this.ports.set(name, {
        id: name,
        name,
        mode: "access",
        accessVlan: 1,
        allowedVlans: [1],
        adminStatus: "up",
        operationalStatus: "down",
      });
    }
  }

  getHostname(): string {
    return this.hostname;
  }

  setHostname(hostname: string): void {
    const normalized = hostname.trim();
    if (!normalized) throw new Error("Hostname cannot be empty");
    this.hostname = normalized;
  }

  createVlan(id: number, name = `VLAN${id}`): Vlan {
    this.assertVlanId(id);
    if (this.vlans.has(id)) throw new Error(`VLAN ${id} already exists`);
    const vlan = { id, name: this.validateVlanName(name), status: "active" as const };
    this.vlans.set(id, vlan);
    return { ...vlan };
  }

  renameVlan(id: number, name: string): Vlan {
    const vlan = this.requireVlan(id);
    vlan.name = this.validateVlanName(name);
    return { ...vlan };
  }

  deleteVlan(id: number): void {
    if (id === 1) throw new Error("The default VLAN 1 cannot be deleted");
    this.requireVlan(id);

    const assignedPorts = [...this.ports.values()].filter(
      (port) => port.accessVlan === id || port.allowedVlans.includes(id),
    );
    if (assignedPorts.length > 0) {
      throw new Error(`VLAN ${id} is assigned to one or more ports`);
    }

    this.vlans.delete(id);
    for (const [key, entry] of this.macAddressTable) {
      if (entry.vlanId === id) this.macAddressTable.delete(key);
    }
  }

  configureAccessPort(portName: string, vlanId: number): NetworkPort {
    this.requireVlan(vlanId);
    const port = this.requirePort(portName);
    port.mode = "access";
    port.accessVlan = vlanId;
    port.allowedVlans = [vlanId];
    return this.clonePort(port);
  }

  configureTrunkPort(portName: string, allowedVlans: number[]): NetworkPort {
    const port = this.requirePort(portName);
    if (allowedVlans.length === 0) throw new Error("A trunk must allow at least one VLAN");
    const uniqueVlans = [...new Set(allowedVlans)];
    uniqueVlans.forEach((id) => this.requireVlan(id));
    port.mode = "trunk";
    port.allowedVlans = uniqueVlans.sort((a, b) => a - b);
    return this.clonePort(port);
  }

  setPortAdminStatus(portName: string, status: PortStatus): NetworkPort {
    const port = this.requirePort(portName);
    port.adminStatus = status;
    if (status === "down") port.operationalStatus = "down";
    return this.clonePort(port);
  }

  setPortOperationalStatus(portName: string, status: PortStatus): NetworkPort {
    const port = this.requirePort(portName);
    port.operationalStatus = port.adminStatus === "up" ? status : "down";
    return this.clonePort(port);
  }

  learnMacAddress(macAddress: string, vlanId: number, portName: string): MacAddressEntry {
    this.requireVlan(vlanId);
    this.requirePort(portName);
    const normalizedMac = macAddress.trim().toLowerCase();
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(normalizedMac)) {
      throw new Error("MAC address must use the format xx:xx:xx:xx:xx:xx");
    }

    const key = `${vlanId}:${normalizedMac}`;
    const entry = { macAddress: normalizedMac, vlanId, portId: portName, learnedAt: Date.now() };
    this.macAddressTable.set(key, entry);
    return { ...entry };
  }

  getVlans(): Vlan[] {
    return [...this.vlans.values()].map((vlan) => ({ ...vlan })).sort((a, b) => a.id - b.id);
  }

  getPorts(): NetworkPort[] {
    return [...this.ports.values()].map((port) => this.clonePort(port));
  }

  getMacAddressTable(): MacAddressEntry[] {
    return [...this.macAddressTable.values()].map((entry) => ({ ...entry }));
  }

  snapshot(): VirtualSwitchSnapshot {
    return {
      id: this.id,
      hostname: this.hostname,
      vlans: this.getVlans(),
      ports: this.getPorts(),
      macAddressTable: this.getMacAddressTable(),
    };
  }

  private assertVlanId(id: number): void {
    if (!Number.isInteger(id) || id < 1 || id > 4094) {
      throw new RangeError("VLAN ID must be an integer between 1 and 4094");
    }
  }

  private validateVlanName(name: string): string {
    const normalized = name.trim();
    if (!normalized || normalized.length > 32) {
      throw new Error("VLAN name must contain between 1 and 32 characters");
    }
    return normalized;
  }

  private requireVlan(id: number): Vlan {
    const vlan = this.vlans.get(id);
    if (!vlan) throw new Error(`VLAN ${id} does not exist`);
    return vlan;
  }

  private requirePort(name: string): NetworkPort {
    const port = this.ports.get(name);
    if (!port) throw new Error(`Port ${name} does not exist`);
    return port;
  }

  private clonePort(port: NetworkPort): NetworkPort {
    return { ...port, allowedVlans: [...port.allowedVlans] };
  }
}