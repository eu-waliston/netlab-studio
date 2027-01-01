import type { EthernetFrame, FrameForwardingResult, MacAddressEntry, NetworkPort, PortStatus, SpanningTreePortState, VirtualSwitchSnapshot, Vlan } from "./types.js";

export class SwitchCore {
  private readonly vlans = new Map<number, Vlan>();
  private readonly ports = new Map<string, NetworkPort>();
  private readonly macAddressTable = new Map<string, MacAddressEntry>();
  private hostname: string;
  private bridgePriority = 32768;

  constructor(readonly id = "switch-1", portCount = 8, hostname = "Switch") {
    if (!Number.isInteger(portCount) || portCount < 1 || portCount > 256) {
      throw new RangeError("portCount must be an integer between 1 and 256");
    }
    this.hostname = hostname.trim() || "Switch";
    this.vlans.set(1, { id: 1, name: "default", status: "active" });
    for (let index = 1; index <= portCount; index += 1) {
      const name = `GigabitEthernet0/${index}`;
      this.ports.set(name, {
        id: name, name, mode: "access", accessVlan: 1, allowedVlans: [1],
        adminStatus: "up", operationalStatus: "down", spanningTreeState: "forwarding",
      });
    }
  }

  getHostname(): string { return this.hostname; }

  getBridgePriority(): number { return this.bridgePriority; }

  setBridgePriority(priority: number): void {
    if (!Number.isInteger(priority) || priority < 0 || priority > 61440 || priority % 4096 !== 0) {
      throw new RangeError("Bridge priority must be a multiple of 4096 between 0 and 61440");
    }
    this.bridgePriority = priority;
  }

  setSpanningTreeState(portName: string, state: SpanningTreePortState): NetworkPort {
    const port = this.requirePort(portName);
    port.spanningTreeState = state;
    if (state !== "forwarding") this.clearMacAddressTable({ portId: portName });
    return this.clonePort(port);
  }

  setHostname(hostname: string): void {
    const value = hostname.trim();
    if (!value) throw new Error("Hostname cannot be empty");
    this.hostname = value;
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
    const assigned = [...this.ports.values()].some(
      (port) => port.mode === "access" ? port.accessVlan === id : port.allowedVlans.includes(id),
    );
    if (assigned) throw new Error(`VLAN ${id} is assigned to one or more ports`);
    this.clearMacAddressTable({ vlanId: id });
    this.vlans.delete(id);
  }

  configureAccessPort(portName: string, vlanId: number): NetworkPort {
    this.requireVlan(vlanId);
    const port = this.requirePort(portName);
    port.mode = "access";
    port.accessVlan = vlanId;
    port.allowedVlans = [vlanId];
    this.clearMacAddressTable({ portId: portName });
    return this.clonePort(port);
  }

  configureTrunkPort(portName: string, allowedVlans: number[]): NetworkPort {
    const port = this.requirePort(portName);
    if (allowedVlans.length === 0) throw new Error("A trunk must allow at least one VLAN");
    const unique = [...new Set(allowedVlans)];
    unique.forEach((id) => this.requireVlan(id));
    port.mode = "trunk";
    port.allowedVlans = unique.sort((a, b) => a - b);
    this.clearMacAddressTable({ portId: portName, exceptVlans: port.allowedVlans });
    return this.clonePort(port);
  }

  setPortAdminStatus(portName: string, status: PortStatus): NetworkPort {
    const port = this.requirePort(portName);
    port.adminStatus = status;
    if (status === "down") {
      port.operationalStatus = "down";
      this.clearMacAddressTable({ portId: portName });
    }
    return this.clonePort(port);
  }

  setPortOperationalStatus(portName: string, status: PortStatus): NetworkPort {
    const port = this.requirePort(portName);
    port.operationalStatus = port.adminStatus === "up" ? status : "down";
    if (port.operationalStatus === "down") this.clearMacAddressTable({ portId: portName });
    return this.clonePort(port);
  }

  learnMacAddress(macAddress: string, vlanId: number, portName: string): MacAddressEntry {
    this.requireVlan(vlanId);
    const port = this.requirePort(portName);
    const mac = this.normalizeMacAddress(macAddress);
    const carriesVlan = port.mode === "access"
      ? port.accessVlan === vlanId
      : port.allowedVlans.includes(vlanId);
    if (!carriesVlan) throw new Error(`Port ${portName} does not carry VLAN ${vlanId}`);
    const key = this.macKey(mac, vlanId);
    const entry: MacAddressEntry = { macAddress: mac, vlanId, portId: portName, learnedAt: Date.now() };
    this.macAddressTable.set(key, entry);
    return { ...entry };
  }

  lookupMacAddress(macAddress: string, vlanId: number): MacAddressEntry | null {
    this.requireVlan(vlanId);
    const entry = this.macAddressTable.get(this.macKey(this.normalizeMacAddress(macAddress), vlanId));
    return entry ? { ...entry } : null;
  }

  removeMacAddress(macAddress: string, vlanId: number): boolean {
    return this.macAddressTable.delete(this.macKey(this.normalizeMacAddress(macAddress), vlanId));
  }

  clearMacAddressTable(filter: { vlanId?: number; portId?: string; exceptVlans?: number[] } = {}): number {
    if (filter.vlanId !== undefined) this.requireVlan(filter.vlanId);
    if (filter.portId !== undefined) this.requirePort(filter.portId);
    let removed = 0;
    for (const [key, entry] of this.macAddressTable) {
      if (filter.vlanId !== undefined && entry.vlanId !== filter.vlanId) continue;
      if (filter.portId !== undefined && entry.portId !== filter.portId) continue;
      if (filter.exceptVlans?.includes(entry.vlanId)) continue;
      this.macAddressTable.delete(key);
      removed += 1;
    }
    return removed;
  }


  forwardFrame(ingressPortName: string, frame: EthernetFrame): FrameForwardingResult {
    const ingress = this.requirePort(ingressPortName);
    if (ingress.adminStatus !== "up" || ingress.operationalStatus !== "up" || ingress.spanningTreeState !== "forwarding") {
      throw new Error(`Ingress port ${ingressPortName} is down`);
    }

    const sourceMac = this.normalizeMacAddress(frame.sourceMac);
    const destinationMac = this.normalizeMacAddress(frame.destinationMac);
    if ((parseInt(sourceMac.slice(0, 2), 16) & 1) !== 0) {
      throw new Error("Source MAC address must be unicast");
    }

    const vlanId = ingress.mode === "access"
      ? ingress.accessVlan
      : frame.vlanId;
    if (vlanId === undefined) throw new Error("A VLAN ID is required on trunk ingress");
    this.requireVlan(vlanId);
    if (ingress.mode === "access" && frame.vlanId !== undefined && frame.vlanId !== vlanId) {
      throw new Error(`Access port ${ingressPortName} does not accept tagged VLAN ${frame.vlanId}`);
    }
    if (ingress.mode === "trunk" && !ingress.allowedVlans.includes(vlanId)) {
      throw new Error(`Trunk port ${ingressPortName} does not allow VLAN ${vlanId}`);
    }

    this.learnMacAddress(sourceMac, vlanId, ingressPortName);

    const isBroadcast = destinationMac === "ff:ff:ff:ff:ff:ff";
    const isMulticast = !isBroadcast && (parseInt(destinationMac.slice(0, 2), 16) & 1) !== 0;
    const destination = isBroadcast || isMulticast ? null : this.lookupMacAddress(destinationMac, vlanId);
    let reason: FrameForwardingResult["reason"];
    let candidates: NetworkPort[];

    if (destination && destination.portId === ingressPortName) {
      reason = "same-port";
      candidates = [];
    } else if (destination) {
      reason = "known-unicast";
      candidates = [this.requirePort(destination.portId)];
    } else {
      reason = isBroadcast ? "broadcast" : isMulticast ? "multicast" : "unknown-unicast";
      candidates = [...this.ports.values()].filter((port) => port.id !== ingressPortName);
    }

    const egress = candidates
      .filter((port) => port.adminStatus === "up" && port.operationalStatus === "up" && port.spanningTreeState === "forwarding")
      .filter((port) => port.mode === "access"
        ? port.accessVlan === vlanId
        : port.allowedVlans.includes(vlanId))
      .map((port) => ({ portId: port.id, vlanId, tagged: port.mode === "trunk" }));

    if (candidates.length > 0 && egress.length === 0 && reason !== "same-port") {
      reason = "no-eligible-egress";
    }

    return {
      switchId: this.id,
      ingressPortId: ingressPortName,
      vlanId,
      sourceMac,
      destinationMac,
      reason,
      learned: true,
      egress,
    };
  }

  getVlans(): Vlan[] {
    return [...this.vlans.values()].map((vlan) => ({ ...vlan })).sort((a, b) => a.id - b.id);
  }

  getPorts(): NetworkPort[] {
    return [...this.ports.values()].map((port) => this.clonePort(port));
  }

  getMacAddressTable(): MacAddressEntry[] {
    return [...this.macAddressTable.values()]
      .map((entry) => ({ ...entry }))
      .sort((a, b) => a.vlanId - b.vlanId || a.macAddress.localeCompare(b.macAddress));
  }

  snapshot(): VirtualSwitchSnapshot {
    return { id: this.id, hostname: this.hostname, vlans: this.getVlans(), ports: this.getPorts(), macAddressTable: this.getMacAddressTable() };
  }

  private assertVlanId(id: number): void {
    if (!Number.isInteger(id) || id < 1 || id > 4094) throw new RangeError("VLAN ID must be an integer between 1 and 4094");
  }

  private validateVlanName(name: string): string {
    const value = name.trim();
    if (!value || value.length > 32) throw new Error("VLAN name must contain between 1 and 32 characters");
    return value;
  }

  private normalizeMacAddress(value: string): string {
    const mac = value.trim().toLowerCase().replaceAll("-", ":");
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)) {
      throw new Error("MAC address must use the format xx:xx:xx:xx:xx:xx");
    }
    return mac;
  }

  private macKey(mac: string, vlanId: number): string { return `${vlanId}:${mac}`; }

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
