import type { EthernetFrame, FrameForwardingResult, PortStatus } from "./types.js";
import { SwitchCore } from "./switch-core.js";

export interface NetworkInterface {
  id: string;
  name: string;
  macAddress: string;
  ipAddress?: string;
  subnetMask?: string;
  defaultGateway?: string;
  dnsServer?: string;
  status: PortStatus;
}

export class VirtualPc {
  private readonly receivedFrames: EthernetFrame[] = [];
  private readonly arpCache = new Map<string, string>();
  readonly networkInterface: NetworkInterface;

  constructor(readonly id: string, macAddress: string, ipAddress?: string) {
    if (!id.trim()) throw new Error("Device ID cannot be empty");
    const mac = normalizeMac(macAddress);
    if (isMulticast(mac)) throw new Error("A host interface must use a unicast MAC address");
    if (ipAddress !== undefined && !isValidIpv4(ipAddress)) throw new Error("Invalid IPv4 address");
    this.networkInterface = { id: `${id}:eth0`, name: "Ethernet0", macAddress: mac, ipAddress, status: "down" };
  }

  setStatus(status: PortStatus): void { this.networkInterface.status = status; }

  configureIpv4(configuration: { ipAddress: string; subnetMask: string; defaultGateway?: string; dnsServer?: string }): void {
    if (!isValidIpv4(configuration.ipAddress) || !isValidIpv4(configuration.subnetMask)) {
      throw new Error("Invalid IPv4 configuration");
    }
    if (configuration.defaultGateway !== undefined && !isValidIpv4(configuration.defaultGateway)) {
      throw new Error("Invalid default gateway");
    }
    if (configuration.dnsServer !== undefined && !isValidIpv4(configuration.dnsServer)) {
      throw new Error("Invalid DNS server");
    }
    this.networkInterface.ipAddress = configuration.ipAddress;
    this.networkInterface.subnetMask = configuration.subnetMask;
    this.networkInterface.defaultGateway = configuration.defaultGateway;
    this.networkInterface.dnsServer = configuration.dnsServer;
  }

  clearIpv4Configuration(): void {
    this.networkInterface.ipAddress = undefined;
    this.networkInterface.subnetMask = undefined;
    this.networkInterface.defaultGateway = undefined;
    this.networkInterface.dnsServer = undefined;
  }
  receive(frame: EthernetFrame): void {
    if (this.networkInterface.status === "up") this.receivedFrames.push({ ...frame });
  }
  getReceivedFrames(): EthernetFrame[] { return this.receivedFrames.map((frame) => ({ ...frame })); }
  clearReceivedFrames(): void { this.receivedFrames.length = 0; }
  cacheArp(ipAddress: string, macAddress: string): void {
    if (!isValidIpv4(ipAddress)) throw new Error("Invalid ARP IPv4 address");
    this.arpCache.set(ipAddress, normalizeMac(macAddress));
  }
  resolveArp(ipAddress: string): string | undefined { return this.arpCache.get(ipAddress); }
  clearArpCache(): void { this.arpCache.clear(); }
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

export interface PingResult {
  reachable: boolean;
  destinationIp: string;
  reason: "echo-reply" | "host-unreachable" | "arp-failed" | "echo-timeout";
  arpResolved: boolean;
  echoReplies: number;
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


  ping(sourceDeviceId: string, destinationIp: string, vlanId?: number): PingResult {
    if (!isValidIpv4(destinationIp)) throw new Error("Invalid destination IPv4 address");
    const source = this.requireDevice(sourceDeviceId);
    const sourceIp = source.networkInterface.ipAddress;
    if (!sourceIp) throw new Error(`Device ${sourceDeviceId} has no IPv4 address`);
    const sourceLink = [...this.links.values()].find((candidate) => candidate.device.id === sourceDeviceId);
    if (!sourceLink || sourceLink.getStatus() !== "up") throw new Error(`Device ${sourceDeviceId} is not connected`);

    let destination = [...this.devices.values()].find((device) => device.networkInterface.ipAddress === destinationIp);
    if (!destination) return { reachable: false, destinationIp, reason: "host-unreachable", arpResolved: false, echoReplies: 0 };

    const destinationLink = [...this.links.values()].find((candidate) => candidate.device.id === destination!.id);
    if (!destinationLink || destinationLink.getStatus() !== "up" || destinationLink.switchDevice.id !== sourceLink.switchDevice.id) {
      return { reachable: false, destinationIp, reason: "host-unreachable", arpResolved: false, echoReplies: 0 };
    }
    if (destination.id === sourceDeviceId) {
      return { reachable: true, destinationIp, reason: "echo-reply", arpResolved: true, echoReplies: 1 };
    }

    const cachedMac = source.resolveArp(destinationIp);
    const targetMac = destination.networkInterface.macAddress;
    let arpResolved = cachedMac === targetMac;
    if (!arpResolved) {
      const arpRequest = this.transmit(sourceDeviceId, "ff:ff:ff:ff:ff:ff", `ARP_REQUEST|${sourceIp}|${destinationIp}`, vlanId);
      if (!arpRequest.deliveredTo.includes(destination.id)) {
        return { reachable: false, destinationIp, reason: "arp-failed", arpResolved: false, echoReplies: 0 };
      }
      this.transmit(destination.id, source.networkInterface.macAddress, `ARP_REPLY|${destinationIp}|${targetMac}`, vlanId);
      source.cacheArp(destinationIp, targetMac);
      destination.cacheArp(sourceIp, source.networkInterface.macAddress);
      arpResolved = true;
    }

    const request = this.transmit(sourceDeviceId, targetMac, `ICMP_ECHO_REQUEST|${sourceIp}|${destinationIp}`, vlanId);
    if (!request.deliveredTo.includes(destination.id)) {
      return { reachable: false, destinationIp, reason: "echo-timeout", arpResolved, echoReplies: 0 };
    }
    const reply = this.transmit(destination.id, source.networkInterface.macAddress, `ICMP_ECHO_REPLY|${destinationIp}|${sourceIp}`, vlanId);
    const echoReplies = reply.deliveredTo.includes(sourceDeviceId) ? 1 : 0;
    return { reachable: echoReplies === 1, destinationIp, reason: echoReplies ? "echo-reply" : "echo-timeout", arpResolved, echoReplies };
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
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255);
}
