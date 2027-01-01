import type { EthernetFrame, FrameForwardingResult, PortStatus } from "./types.js";
import { SwitchCore } from "./switch-core.js";

export interface NetworkInterface {
  id: string;
  name: string;
  macAddress: string;
  ipAddress?: string;
  status: PortStatus;
}

export class VirtualPc {
  private readonly receivedFrames: EthernetFrame[] = [];
  readonly networkInterface: NetworkInterface;

  constructor(readonly id: string, macAddress: string, ipAddress?: string) {
    if (!id.trim()) throw new Error("Device ID cannot be empty");
    const mac = normalizeMac(macAddress);
    if (isMulticast(mac)) throw new Error("A host interface must use a unicast MAC address");
    if (ipAddress !== undefined && !isValidIpv4(ipAddress)) throw new Error("Invalid IPv4 address");
    this.networkInterface = { id: `${id}:eth0`, name: "Ethernet0", macAddress: mac, ipAddress, status: "down" };
  }

  setStatus(status: PortStatus): void { this.networkInterface.status = status; }
  receive(frame: EthernetFrame): void {
    if (this.networkInterface.status === "up") this.receivedFrames.push({ ...frame });
  }
  getReceivedFrames(): EthernetFrame[] { return this.receivedFrames.map((frame) => ({ ...frame })); }
  clearReceivedFrames(): void { this.receivedFrames.length = 0; }
}

export interface LinkSnapshot {
  id: string;
  deviceId: string;
  interfaceId: string;
  switchId: string;
  switchPortId: string;
  status: PortStatus;
}

export class NetworkLink {
  private status: PortStatus = "down";
  constructor(
    readonly id: string,
    readonly device: VirtualPc,
    readonly switchDevice: SwitchCore,
    readonly switchPortId: string,
  ) {
    if (!id.trim()) throw new Error("Link ID cannot be empty");
    if (!switchDevice.getPorts().some((port) => port.id === switchPortId)) {
      throw new Error(`Switch port ${switchPortId} does not exist`);
    }
  }

  setStatus(status: PortStatus): void {
    this.status = status;
    this.device.setStatus(status);
    this.switchDevice.setPortOperationalStatus(this.switchPortId, status);
  }
  getStatus(): PortStatus { return this.status; }
  snapshot(): LinkSnapshot {
    return {
      id: this.id, deviceId: this.device.id, interfaceId: this.device.networkInterface.id,
      switchId: this.switchDevice.id, switchPortId: this.switchPortId, status: this.status,
    };
  }
}

export interface TransmissionResult {
  forwarding: FrameForwardingResult;
  deliveredTo: string[];
}

export class NetworkTopology {
  private readonly devices = new Map<string, VirtualPc>();
  private readonly switches = new Map<string, SwitchCore>();
  private readonly links = new Map<string, NetworkLink>();
  private readonly portLinks = new Map<string, NetworkLink>();

  addSwitch(device: SwitchCore): void {
    if (this.switches.has(device.id)) throw new Error(`Switch ${device.id} already exists`);
    this.switches.set(device.id, device);
  }

  addDevice(device: VirtualPc): void {
    if (this.devices.has(device.id)) throw new Error(`Device ${device.id} already exists`);
    this.devices.set(device.id, device);
  }

  connect(deviceId: string, switchId: string, switchPortId: string, linkId = `link-${this.links.size + 1}`): NetworkLink {
    const device = this.requireDevice(deviceId);
    const switchDevice = this.requireSwitch(switchId);
    if (this.links.has(linkId)) throw new Error(`Link ${linkId} already exists`);
    const portKey = `${switchId}:${switchPortId}`;
    if (this.portLinks.has(portKey)) throw new Error(`Switch port ${switchPortId} is already connected`);
    const link = new NetworkLink(linkId, device, switchDevice, switchPortId);
    this.links.set(linkId, link);
    this.portLinks.set(portKey, link);
    link.setStatus("up");
    return link;
  }

  disconnect(linkId: string): void {
    const link = this.links.get(linkId);
    if (!link) throw new Error(`Link ${linkId} does not exist`);
    link.setStatus("down");
    this.portLinks.delete(`${link.switchDevice.id}:${link.switchPortId}`);
    this.links.delete(linkId);
  }

  setLinkStatus(linkId: string, status: PortStatus): void {
    const link = this.links.get(linkId);
    if (!link) throw new Error(`Link ${linkId} does not exist`);
    link.setStatus(status);
  }

  transmit(sourceDeviceId: string, destinationMac: string, payload = "", vlanId?: number): TransmissionResult {
    const source = this.requireDevice(sourceDeviceId);
    const link = [...this.links.values()].find((candidate) => candidate.device.id === sourceDeviceId);
    if (!link || link.getStatus() !== "up" || source.networkInterface.status !== "up") {
      throw new Error(`Device ${sourceDeviceId} is not connected`);
    }
    const frame: EthernetFrame = {
      sourceMac: source.networkInterface.macAddress,
      destinationMac: normalizeMac(destinationMac),
      payload,
      ...(vlanId === undefined ? {} : { vlanId }),
    };
    const forwarding = link.switchDevice.forwardFrame(link.switchPortId, frame);
    const deliveredTo: string[] = [];
    for (const egress of forwarding.egress) {
      const targetLink = this.portLinks.get(`${link.switchDevice.id}:${egress.portId}`);
      if (!targetLink || targetLink.getStatus() !== "up") continue;
      if (targetLink.device.id === sourceDeviceId) continue;
      targetLink.device.receive({ ...frame, vlanId: forwarding.vlanId });
      deliveredTo.push(targetLink.device.id);
    }
    return { forwarding, deliveredTo };
  }

  getDevices(): VirtualPc[] { return [...this.devices.values()]; }
  getLinks(): LinkSnapshot[] { return [...this.links.values()].map((link) => link.snapshot()); }

  private requireDevice(id: string): VirtualPc {
    const device = this.devices.get(id);
    if (!device) throw new Error(`Device ${id} does not exist`);
    return device;
  }
  private requireSwitch(id: string): SwitchCore {
    const device = this.switches.get(id);
    if (!device) throw new Error(`Switch ${id} does not exist`);
    return device;
  }
}

function normalizeMac(value: string): string {
  const mac = value.trim().toLowerCase().replaceAll("-", ":");
  if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)) throw new Error("Invalid MAC address");
  return mac;
}
function isMulticast(mac: string): boolean { return (parseInt(mac.slice(0, 2), 16) & 1) !== 0; }
function isValidIpv4(value: string): boolean {
  const parts = value.split(".");
  return parts.length === 4 && parts.every((part) => /^\\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255);
}
