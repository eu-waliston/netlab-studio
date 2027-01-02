import type { EthernetFrame, FrameForwardingResult, PortStatus } from "./types.js";
import { readEthernetFrame, serializeEthernetFrame, ETHERTYPE_ARP, ETHERTYPE_IPV4 } from "./ethernet-wire.js";
import { readArpPacket, serializeArpPacket } from "./arp-wire.js";
import { readSerializedIpv4Packet, serializeIpv4Packet } from "./wire.js";
import { Ipv4ReassemblyBuffer, fragmentSerializedIpv4Datagram, isIpv4Fragment, type Ipv4ReassemblyStats } from "./fragmentation.js";
import { SwitchCore } from "./switch-core.js";
import { RouterCore } from "./router-core.js";
import type { NatPacket, NatTranslation } from "./nat.js";
import type { Ipv4Packet } from "./packet.js";
import { forwardStructuredIpv4Packet, type StructuredForwardingResult } from "./forwarding.js";
import { validatePacketChecksums, type PacketChecksums } from "./checksums.js";
import type { TransportCore, TransportResult } from "./transport.js";
import type { DhcpLease, DhcpServer } from "./dhcp.js";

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
  private readonly ipv4Reassembly = new Ipv4ReassemblyBuffer();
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
  receive(frame: EthernetFrame): boolean {
    if (this.networkInterface.status !== "up") return false;
    if (frame.payload instanceof Uint8Array && isIpv4Fragment(frame.payload)) {
      const reassembled = this.ipv4Reassembly.push(frame.payload);
      if (!reassembled) return false;
      this.receivedFrames.push({ ...frame, payload: reassembled });
      return true;
    }
    this.receivedFrames.push({ ...frame });
    return true;
  }
  getReceivedFrames(): EthernetFrame[] { return this.receivedFrames.map((frame) => ({ ...frame })); }
  clearReceivedFrames(): void {
    this.receivedFrames.length = 0;
    this.ipv4Reassembly.clear();
  }
  advanceIpv4ReassemblyTime(ticks = 1): number { return this.ipv4Reassembly.advanceTime(ticks); }
  getIpv4ReassemblyStats(): Ipv4ReassemblyStats { return this.ipv4Reassembly.getStats(); }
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

export interface SwitchLink {
  id: string;
  firstSwitch: SwitchCore;
  firstPortId: string;
  secondSwitch: SwitchCore;
  secondPortId: string;
  status: PortStatus;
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

export type Ipv4TraceEvent =
  | { type: "packet-start"; sourceIp: string; destinationIp: string; sourceDeviceId: string }
  | { type: "switch-hop"; switchId: string; sourceIp: string; destinationIp: string }
  | { type: "router-hop"; routerId: string; ingressInterface: string; egressInterface?: string; sourceIp: string; destinationIp: string; forwarded: boolean; reason?: string }
  | { type: "packet-delivered"; destinationDeviceId: string; sourceIp: string; destinationIp: string }
  | { type: "packet-dropped"; deviceId?: string; sourceIp: string; destinationIp: string; reason: string };

export type Ipv4TraceObserver = (event: Ipv4TraceEvent) => void;

export interface NatForwardingResult {
  routerId: string;
  direction: "outbound" | "inbound";
  ingressInterface: string;
  egressInterface: string;
  originalPacket: NatPacket;
  translatedPacket: NatTranslation;
}

export class NetworkTopology {
  private readonly devices = new Map<string, VirtualPc>();
  private readonly switches = new Map<string, SwitchCore>();
  private readonly links = new Map<string, NetworkLink>();
  private readonly portLinks = new Map<string, NetworkLink>();
  private readonly switchLinks = new Map<string, SwitchLink>();
  private readonly switchPortLinks = new Map<string, SwitchLink>();
  private readonly routers = new Map<string, RouterCore>();
  private readonly routerPorts = new Map<string, { router: RouterCore; interfaceName: string; switchDevice: SwitchCore; switchPortId: string; status: PortStatus }>();
  private readonly routerArpCache = new Map<string, string>();
  private readonly transportHosts = new Map<string, TransportCore>();
  private readonly dhcpServers = new Map<string, DhcpServer>();

  addSwitch(device: SwitchCore): void {
    if (this.switches.has(device.id)) throw new Error(`Switch ${device.id} already exists`);
    this.switches.set(device.id, device);
    this.recalculateSpanningTree();
  }

  addRouter(router: RouterCore): void {
    if (this.routers.has(router.id)) throw new Error(`Router ${router.id} already exists`);
    this.routers.set(router.id, router);
  }

  connectRouter(routerId: string, switchId: string, switchPortId: string, interfaceName: string): void {
    const router = this.routers.get(routerId);
    if (!router) throw new Error(`Router ${routerId} does not exist`);
    const switchDevice = this.requireSwitch(switchId);
    const iface = router.getInterfaces().find((item) => item.name === interfaceName);
    if (!iface) throw new Error(`Router interface ${interfaceName} does not exist`);
    const key = `${switchId}:${switchPortId}`;
    if (this.portLinks.has(key)) throw new Error(`Switch port ${switchPortId} is already connected`);
    const existingRouterPort = [...this.routerPorts.values()].filter((link) => `${link.switchDevice.id}:${link.switchPortId}` === key);
    if (existingRouterPort.some((link) => link.router.id !== routerId || link.switchDevice.id !== switchId)) throw new Error(`Switch port ${switchPortId} is already connected`);
    if ([...this.routerPorts.values()].some((link) => link.router.id === routerId && link.interfaceName === interfaceName)) throw new Error(`Router interface ${interfaceName} is already connected`);
    const port = switchDevice.getPorts().find((item) => item.id === switchPortId);
    if (!port) throw new Error(`Switch port ${switchPortId} does not exist`);
    if (iface.vlanId === undefined && port.mode !== "trunk") throw new Error("A physical router interface must connect to a trunk port");
    if (iface.vlanId !== undefined && (port.mode === "access" ? port.accessVlan !== iface.vlanId : !port.allowedVlans.includes(iface.vlanId))) throw new Error(`Switch port ${switchPortId} does not carry VLAN ${iface.vlanId}`);
    switchDevice.setPortOperationalStatus(switchPortId, "up");
    this.routerPorts.set(`${routerId}:${interfaceName}`, { router, interfaceName, switchDevice, switchPortId, status: "up" });
  }

  setRouterInterfaceStatus(routerId: string, interfaceName: string, status: PortStatus): void {
    const router = this.routers.get(routerId);
    if (!router) throw new Error(`Router ${routerId} does not exist`);
    router.setInterfaceStatus(interfaceName, status);
    const link = this.routerPorts.get(`${routerId}:${interfaceName}`);
    if (link) {
      link.status = status;
      const physicalPortHasActiveInterface = [...this.routerPorts.values()].some(
        (entry) => entry.switchDevice.id === link.switchDevice.id
          && entry.switchPortId === link.switchPortId
          && entry.status === "up",
      );
      link.switchDevice.setPortOperationalStatus(
        link.switchPortId,
        physicalPortHasActiveInterface ? "up" : "down",
      );
    }
  }

  connectSwitches(firstSwitchId: string, firstPortId: string, secondSwitchId: string, secondPortId: string, linkId = `switch-link-${this.switchLinks.size + 1}`): SwitchLink {
    const firstSwitch = this.requireSwitch(firstSwitchId);
    const secondSwitch = this.requireSwitch(secondSwitchId);
    if (firstSwitchId === secondSwitchId) throw new Error("A switch cannot connect to itself");
    if (this.switchLinks.has(linkId)) throw new Error(`Switch link ${linkId} already exists`);
    const firstKey = `${firstSwitchId}:${firstPortId}`;
    const secondKey = `${secondSwitchId}:${secondPortId}`;
    if (this.portLinks.has(firstKey) || this.switchPortLinks.has(firstKey)) throw new Error(`Switch port ${firstPortId} is already connected`);
    if (this.portLinks.has(secondKey) || this.switchPortLinks.has(secondKey)) throw new Error(`Switch port ${secondPortId} is already connected`);
    const firstPort = firstSwitch.getPorts().find((port) => port.id === firstPortId);
    const secondPort = secondSwitch.getPorts().find((port) => port.id === secondPortId);
    if (!firstPort || !secondPort) throw new Error("Switch link references an unknown port");
    if (firstPort.mode !== "trunk" || secondPort.mode !== "trunk") throw new Error("Both switch ports must be configured as trunks");
    if (!firstPort.allowedVlans.some((vlan) => secondPort.allowedVlans.includes(vlan))) throw new Error("Switch trunks must share at least one allowed VLAN");
    const link: SwitchLink = { id: linkId, firstSwitch, firstPortId, secondSwitch, secondPortId, status: "up" };
    firstSwitch.setPortOperationalStatus(firstPortId, "up");
    secondSwitch.setPortOperationalStatus(secondPortId, "up");
    this.switchLinks.set(linkId, link);
    this.switchPortLinks.set(firstKey, link);
    this.switchPortLinks.set(secondKey, link);
    this.recalculateSpanningTree();
    return link;
  }

  setSwitchLinkStatus(linkId: string, status: PortStatus): void {
    const link = this.switchLinks.get(linkId);
    if (!link) throw new Error(`Switch link ${linkId} does not exist`);
    link.status = status;
    link.firstSwitch.setPortOperationalStatus(link.firstPortId, status);
    link.secondSwitch.setPortOperationalStatus(link.secondPortId, status);
    this.recalculateSpanningTree();
  }

  disconnectSwitches(linkId: string): void {
    const link = this.switchLinks.get(linkId);
    if (!link) throw new Error(`Switch link ${linkId} does not exist`);
    this.setSwitchLinkStatus(linkId, "down");
    this.switchPortLinks.delete(`${link.firstSwitch.id}:${link.firstPortId}`);
    this.switchPortLinks.delete(`${link.secondSwitch.id}:${link.secondPortId}`);
    this.switchLinks.delete(linkId);
    this.recalculateSpanningTree();
  }


  getSwitchLinks(): Array<{ id: string; status: PortStatus; firstSwitchId: string; firstPortId: string; secondSwitchId: string; secondPortId: string }> {
    return [...this.switchLinks.values()].map((link) => ({
      id: link.id, status: link.status, firstSwitchId: link.firstSwitch.id, firstPortId: link.firstPortId,
      secondSwitchId: link.secondSwitch.id, secondPortId: link.secondPortId,
    }));
  }

  private recalculateSpanningTree(): void {
    const activeSwitches = [...this.switches.values()].sort((a, b) =>
      a.getBridgePriority() - b.getBridgePriority() || a.id.localeCompare(b.id),
    );
    for (const link of this.switchLinks.values()) {
      const state = link.status === "up" ? "forwarding" : "disabled";
      link.firstSwitch.setSpanningTreeState(link.firstPortId, state);
      link.secondSwitch.setSpanningTreeState(link.secondPortId, state);
    }
    if (activeSwitches.length === 0) return;

    const visited = new Set<string>();
    const forwardingLinks = new Set<string>();
    const queue = [activeSwitches[0]!];
    visited.add(activeSwitches[0]!.id);
    while (queue.length > 0) {
      const current = queue.shift()!;
      const adjacent = [...this.switchLinks.values()]
        .filter((link) => link.status === "up" && (link.firstSwitch.id === current.id || link.secondSwitch.id === current.id))
        .sort((a, b) => a.id.localeCompare(b.id));
      for (const link of adjacent) {
        const next = link.firstSwitch.id === current.id ? link.secondSwitch : link.firstSwitch;
        if (visited.has(next.id)) continue;
        visited.add(next.id);
        forwardingLinks.add(link.id);
        queue.push(next);
      }
    }
    for (const link of this.switchLinks.values()) {
      if (link.status !== "up" || forwardingLinks.has(link.id)) continue;
      link.firstSwitch.setSpanningTreeState(link.firstPortId, "blocking");
      link.secondSwitch.setSpanningTreeState(link.secondPortId, "blocking");
    }
  }

  attachDhcpServer(server: DhcpServer): void {
    if (this.dhcpServers.has(server.id)) throw new Error(`DHCP server ${server.id} is already attached`);
    this.dhcpServers.set(server.id, server);
  }

  detachDhcpServer(serverId: string): boolean {
    return this.dhcpServers.delete(serverId);
  }

  requestDhcpLease(deviceId: string, serverId: string): DhcpLease {
    const device = this.requireDevice(deviceId);
    const server = this.dhcpServers.get(serverId);
    if (!server) throw new Error(`DHCP server ${serverId} does not exist`);
    return server.discover(device);
  }

  attachTransportHost(deviceId: string, transport: TransportCore): void {
    this.requireDevice(deviceId);
    this.transportHosts.set(deviceId, transport);
  }

  detachTransportHost(deviceId: string): boolean {
    return this.transportHosts.delete(deviceId);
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

  transmit(sourceDeviceId: string, destinationMac: string, payload: unknown = "", vlanId?: number): TransmissionResult {
    const source = this.requireDevice(sourceDeviceId);
    const sourceLink = [...this.links.values()].find((candidate) => candidate.device.id === sourceDeviceId);
    if (!sourceLink || sourceLink.getStatus() !== "up" || source.networkInterface.status !== "up") throw new Error(`Device ${sourceDeviceId} is not connected`);
    const frame: EthernetFrame = { sourceMac: source.networkInterface.macAddress, destinationMac: normalizeMac(destinationMac), payload, ...(vlanId === undefined ? {} : { vlanId }) };
    const initial = sourceLink.switchDevice.forwardFrame(sourceLink.switchPortId, frame);
    const deliveredTo = new Set<string>();
    const visitedSwitches = new Set<string>([sourceLink.switchDevice.id]);
    const queue: Array<{ switchDevice: SwitchCore; forwarding: FrameForwardingResult }> = [{ switchDevice: sourceLink.switchDevice, forwarding: initial }];
    while (queue.length > 0) {
      const current = queue.shift()!;
      onSwitch?.(current.switchDevice.id);
      for (const egress of current.forwarding.egress) {
        const portKey = `${current.switchDevice.id}:${egress.portId}`;
        const endpoint = this.portLinks.get(portKey);
        if (endpoint?.getStatus() === "up") {
          if (endpoint.device.id !== sourceDeviceId
            && endpoint.device.receive({ ...frame, vlanId: egress.vlanId })) {
            deliveredTo.add(endpoint.device.id);
          }
          continue;
        }
        const switchLink = this.switchPortLinks.get(portKey);
        if (!switchLink || switchLink.status !== "up") continue;
        const isFirst = switchLink.firstSwitch.id === current.switchDevice.id && switchLink.firstPortId === egress.portId;
        const nextSwitch = isFirst ? switchLink.secondSwitch : switchLink.firstSwitch;
        const nextPortId = isFirst ? switchLink.secondPortId : switchLink.firstPortId;
        if (visitedSwitches.has(nextSwitch.id)) continue;
        visitedSwitches.add(nextSwitch.id);
        const nextForwarding = nextSwitch.forwardFrame(nextPortId, { ...frame, vlanId: egress.vlanId });
        queue.push({ switchDevice: nextSwitch, forwarding: nextForwarding });
      }
    }
    return { forwarding: initial, deliveredTo: [...deliveredTo] };
  }


  /** Decodes an Ethernet II byte frame and forwards its contents through the same switching path as transmit(). */
  transmitSerializedFrame(sourceDeviceId: string, bytes: Uint8Array): TransmissionResult & { etherType: number; serializedFrame: Uint8Array } {
    const decoded = readEthernetFrame(bytes);
    const result = this.transmit(sourceDeviceId, decoded.frame.destinationMac, decoded.payload, decoded.frame.vlanId);
    return { ...result, etherType: decoded.etherType, serializedFrame: bytes.slice() };
  }

  private encodeDecodeEthernetFrame(frame: EthernetFrame, etherType: number, payload: Uint8Array): EthernetFrame {
    const decoded = readEthernetFrame(serializeEthernetFrame(frame, etherType, payload));
    return { ...decoded.frame, payload: decoded.payload };
  }
  private forwardFromSwitch(
    startSwitch: SwitchCore,
    ingressPortId: string,
    frame: EthernetFrame,
    onSwitch?: (switchId: string) => void,
  ): { egressPorts: Set<string>; deliveredTo: Set<string> } {
    const initial = startSwitch.forwardFrame(ingressPortId, frame);
    const egressPorts = new Set<string>();
    const deliveredTo = new Set<string>();
    const visitedSwitches = new Set<string>([startSwitch.id]);
    const queue: Array<{ switchDevice: SwitchCore; forwarding: FrameForwardingResult }> = [
      { switchDevice: startSwitch, forwarding: initial },
    ];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const egress of current.forwarding.egress) {
        const key = `${current.switchDevice.id}:${egress.portId}`;
        egressPorts.add(key);
        const endpoint = this.portLinks.get(key);
        if (endpoint?.getStatus() === "up") {
          if (endpoint.device.receive({ ...frame, vlanId: egress.vlanId })) {
            deliveredTo.add(endpoint.device.id);
          }
          continue;
        }
        const routerPort = [...this.routerPorts.values()].find(
          (entry) => `${entry.switchDevice.id}:${entry.switchPortId}` === key && entry.status === "up",
        );
        if (routerPort) continue;
        const link = this.switchPortLinks.get(key);
        if (!link || link.status !== "up") continue;
        const isFirst = link.firstSwitch.id === current.switchDevice.id && link.firstPortId === egress.portId;
        const nextSwitch = isFirst ? link.secondSwitch : link.firstSwitch;
        const nextPortId = isFirst ? link.secondPortId : link.firstPortId;
        if (visitedSwitches.has(nextSwitch.id)) continue;
        visitedSwitches.add(nextSwitch.id);
        queue.push({
          switchDevice: nextSwitch,
          forwarding: nextSwitch.forwardFrame(nextPortId, { ...frame, vlanId: egress.vlanId }),
        });
      }
    }
    return { egressPorts, deliveredTo };
  }

  /**
   * Sends a structured IPv4 packet through the actual ingress and egress
   * Ethernet switching paths around a connected router.
   *
   * This deterministic host-level model resolves destination hosts from the
   * topology registry; it does not serialize Ethernet/IP wire bytes.
   */
  forwardIpv4Packet(
    routerId: string,
    ingressInterfaceName: string,
    packet: Ipv4Packet,
    expectedChecksums?: PacketChecksums,
    onTrace?: Ipv4TraceObserver,
  ): { forwarding: StructuredForwardingResult; deliveredTo: string[]; arp?: { ingressResolved: boolean; egressResolved: boolean }; transport?: TransportResult } {
    const router = this.routers.get(routerId);
    if (!router) throw new Error(`Router ${routerId} does not exist`);
    const ingress = this.routerPorts.get(`${routerId}:${ingressInterfaceName}`);
    if (!ingress || ingress.status !== "up") {
      throw new Error(`Router interface ${ingressInterfaceName} is not connected and up`);
    }
    const ingressInterface = router.getInterfaces().find((item) => item.name === ingressInterfaceName);
    if (!ingressInterface || ingressInterface.status !== "up") {
      throw new Error(`Router interface ${ingressInterfaceName} is down`);
    }

    const source = [...this.devices.values()].find(
      (device) => device.networkInterface.ipAddress === packet.sourceIp,
    );
    const sourceLink = source && [...this.links.values()].find(
      (link) => link.device.id === source.id && link.getStatus() === "up",
    );
    if (!source || !sourceLink || source.networkInterface.status !== "up") {
      throw new Error(`Source host ${packet.sourceIp} is not connected and up`);
    }

    const ingressVlan = ingressInterface.vlanId ?? sourceVlan(sourceLink);
    if (sourceLink.switchDevice.id !== ingress.switchDevice.id && !this.hasSwitchPath(sourceLink.switchDevice.id, ingress.switchDevice.id, ingressVlan)) {
      throw new Error("Source host cannot reach the router ingress VLAN through the switch topology");
    }

    onTrace?.({ type: "packet-start", sourceIp: packet.sourceIp, destinationIp: packet.destinationIp, sourceDeviceId: source.id });

    // Resolve the directly connected router interface with an Ethernet ARP broadcast.
    let ingressArpResolved = source.resolveArp(ingressInterface.ipAddress) === ingressInterface.macAddress;
    if (!ingressArpResolved) {
      const arpRequest = this.forwardFromSwitch(sourceLink.switchDevice, sourceLink.switchPortId, this.encodeDecodeEthernetFrame({
        sourceMac: source.networkInterface.macAddress, destinationMac: "ff:ff:ff:ff:ff:ff", vlanId: ingressVlan,
      }, ETHERTYPE_ARP, serializeArpPacket({ operation: "request", senderMac: source.networkInterface.macAddress, senderIp: source.networkInterface.ipAddress ?? packet.sourceIp, targetMac: "00:00:00:00:00:00", targetIp: ingressInterface.ipAddress })));
      if (!arpRequest.egressPorts.has(`${ingress.switchDevice.id}:${ingress.switchPortId}`)) {
        throw new Error("ARP request did not reach the router ingress interface");
      }
      const requestBytes = serializeArpPacket({ operation: "request", senderMac: source.networkInterface.macAddress, senderIp: source.networkInterface.ipAddress ?? packet.sourceIp, targetMac: "00:00:00:00:00:00", targetIp: ingressInterface.ipAddress });
      const request = readArpPacket(requestBytes);
      const replyBytes = serializeArpPacket({ operation: "reply", senderMac: ingressInterface.macAddress, senderIp: ingressInterface.ipAddress, targetMac: request.senderMac, targetIp: request.senderIp });
      const reply = readArpPacket(replyBytes);
      const arpReply = this.forwardFromSwitch(ingress.switchDevice, ingress.switchPortId, this.encodeDecodeEthernetFrame({ sourceMac: reply.senderMac, destinationMac: reply.targetMac, vlanId: ingressVlan }, ETHERTYPE_ARP, replyBytes));
      if (!arpReply.deliveredTo.has(source.id)) throw new Error("Binary ARP reply did not reach the source host");
      source.cacheArp(reply.senderIp, reply.senderMac);
      ingressArpResolved = true;
    }
    const ingressWire = serializeEthernetFrame({
      sourceMac: source.networkInterface.macAddress,
      destinationMac: source.resolveArp(ingressInterface.ipAddress) ?? ingressInterface.macAddress,
      vlanId: ingressVlan,
    }, ETHERTYPE_IPV4, serializeIpv4Packet(packet));
    const decodedIngress = readEthernetFrame(ingressWire);
    const ingressFrame = this.forwardFromSwitch(sourceLink.switchDevice, sourceLink.switchPortId, {
      ...decodedIngress.frame,
      payload: decodedIngress.payload,
    }, (switchId) => onTrace?.({ type: "switch-hop", switchId, sourceIp: packet.sourceIp, destinationIp: packet.destinationIp }));
    if (!ingressFrame.egressPorts.has(`${ingress.switchDevice.id}:${ingress.switchPortId}`)) {
      throw new Error("IPv4 frame did not reach the router ingress interface");
    }

    if (expectedChecksums && !validatePacketChecksums(packet, expectedChecksums)) {
      return {
        forwarding: {
          forwarded: false,
          reason: "checksum-invalid",
          ingressInterface: ingressInterfaceName,
          originalPacket: packet,
          natApplied: false,
        },
        deliveredTo: [],
        arp: { ingressResolved: ingressArpResolved, egressResolved: false },
      };
    }

    let currentRouter = router;
    let currentRouterId = routerId;
    let currentIngressInterfaceName = ingressInterfaceName;
    let currentPacket = packet;
    let lastForwarding: StructuredForwardingResult | undefined;
    let lastEgressArpResolved = false;
    let natAppliedOnPath = false;
    const visitedRouters = new Set<string>();
    const maxRouterHops = 16;

    for (let hop = 0; hop < maxRouterHops; hop += 1) {
      if (visitedRouters.has(currentRouterId)) {
        const forwarding = {
          ...(lastForwarding ?? {
            forwarded: false,
            reason: "no-route" as const,
            ingressInterface: currentIngressInterfaceName,
            originalPacket: currentPacket,
            natApplied: false,
          }),
          forwarded: false,
          reason: "no-route" as const,
          forwardedPacket: undefined,
        };
        return {
          forwarding,
          deliveredTo: [],
          arp: { ingressResolved: ingressArpResolved, egressResolved: lastEgressArpResolved },
        };
      }
      visitedRouters.add(currentRouterId);

      const hopForwarding = forwardStructuredIpv4Packet(currentRouter, currentIngressInterfaceName, currentPacket);
      natAppliedOnPath ||= hopForwarding.natApplied;
      lastForwarding = hopForwarding;
      onTrace?.({
        type: "router-hop",
        routerId: currentRouterId,
        ingressInterface: currentIngressInterfaceName,
        ...(hopForwarding.egressInterface ? { egressInterface: hopForwarding.egressInterface } : {}),
        sourceIp: currentPacket.sourceIp,
        destinationIp: currentPacket.destinationIp,
        forwarded: hopForwarding.forwarded,
        ...(!hopForwarding.forwarded ? { reason: hopForwarding.reason } : {}),
      });
      if (!hopForwarding.forwarded || !hopForwarding.forwardedPacket || !hopForwarding.egressInterface) {
        if (!hopForwarding.icmpErrorPacket) {
          return {
            forwarding: hopForwarding,
            deliveredTo: [],
            arp: { ingressResolved: ingressArpResolved, egressResolved: lastEgressArpResolved },
          };
        }
        // Preserve the current lab behavior: routing errors are returned to the
        // original source host through its directly connected access segment.
        const errorFrame = this.forwardFromSwitch(
          ingress.switchDevice,
          ingress.switchPortId,
          this.encodeDecodeEthernetFrame({
            sourceMac: ingressInterface.macAddress,
            destinationMac: source.networkInterface.macAddress,
            vlanId: ingressVlan,
          }, ETHERTYPE_IPV4, serializeIpv4Packet(hopForwarding.icmpErrorPacket)),
        );
        return {
          forwarding: hopForwarding,
          deliveredTo: errorFrame.deliveredTo.has(source.id) ? [source.id] : [],
          arp: { ingressResolved: ingressArpResolved, egressResolved: lastEgressArpResolved },
        };
      }

      const egress = this.routerPorts.get(`${currentRouterId}:${hopForwarding.egressInterface}`);
      if (!egress || egress.status !== "up") {
        throw new Error(`Router egress interface ${hopForwarding.egressInterface} is not connected and up`);
      }
      const egressInterface = currentRouter.getInterfaces().find(
        (item) => item.name === hopForwarding.egressInterface,
      );
      if (!egressInterface || egressInterface.status !== "up") {
        throw new Error(`Router egress interface ${hopForwarding.egressInterface} is down`);
      }

      // RouterCore resolves recursive static routes to the directly connected
      // next hop. Each L3 hop must resolve that neighbor on its own L2 segment.
      const route = currentRouter.route(hopForwarding.forwardedPacket.destinationIp);
      const nextHopIp = route.nextHopIp ?? hopForwarding.forwardedPacket.destinationIp;
      const nextRouterEntry = [...this.routerPorts.entries()].find(([, entry]) => {
        if (entry.router.id === currentRouterId || entry.status !== "up") return false;
        const iface = entry.router.getInterfaces().find((item) => item.name === entry.interfaceName);
        return iface?.status === "up" && iface.ipAddress === nextHopIp;
      });
      const nextRouter = nextRouterEntry?.[1];
      const nextRouterInterface = nextRouter?.router.getInterfaces().find(
        (item) => item.name === nextRouter.interfaceName,
      );
      const destination = nextRouter
        ? undefined
        : [...this.devices.values()].find((device) => device.networkInterface.ipAddress === nextHopIp);
      const destinationLink = destination && [...this.links.values()].find(
        (link) => link.device.id === destination.id && link.getStatus() === "up",
      );

      if (!nextRouter && (!destination || !destinationLink || destination.networkInterface.status !== "up")) {
        return {
          forwarding: { ...hopForwarding, forwarded: false, reason: "no-route", forwardedPacket: undefined },
          deliveredTo: [],
          arp: { ingressResolved: ingressArpResolved, egressResolved: false },
        };
      }

      const targetSwitch = nextRouter?.switchDevice ?? destinationLink!.switchDevice;
      const targetPortId = nextRouter?.switchPortId ?? destinationLink!.switchPortId;
      const targetPortKey = `${targetSwitch.id}:${targetPortId}`;
      const egressVlan = egressInterface.vlanId
        ?? nextRouterInterface?.vlanId
        ?? (destinationLink ? sourceVlan(destinationLink) : 1);

      if (targetSwitch.id !== egress.switchDevice.id
        && !this.hasSwitchPath(egress.switchDevice.id, targetSwitch.id, egressVlan)) {
        return {
          forwarding: { ...hopForwarding, forwarded: false, reason: "no-route", forwardedPacket: undefined },
          deliveredTo: [],
          arp: { ingressResolved: ingressArpResolved, egressResolved: false },
        };
      }

      const targetMac = nextRouterInterface?.macAddress ?? destination?.networkInterface.macAddress;
      if (!targetMac) {
        return {
          forwarding: { ...hopForwarding, forwarded: false, reason: "no-route", forwardedPacket: undefined },
          deliveredTo: [],
          arp: { ingressResolved: ingressArpResolved, egressResolved: false },
        };
      }

      const routerArpKey = `${currentRouterId}:${hopForwarding.egressInterface}:${nextHopIp}`;
      let egressArpResolved = this.routerArpCache.get(routerArpKey) === targetMac;
      if (!egressArpResolved) {
        const arpRequestBytes = serializeArpPacket({
          operation: "request",
          senderMac: egressInterface.macAddress,
          senderIp: egressInterface.ipAddress,
          targetMac: "00:00:00:00:00:00",
          targetIp: nextHopIp,
        });
        const arpRequest = this.forwardFromSwitch(
          egress.switchDevice,
          egress.switchPortId,
          this.encodeDecodeEthernetFrame({
            sourceMac: egressInterface.macAddress,
            destinationMac: "ff:ff:ff:ff:ff:ff",
            vlanId: egressVlan,
          }, ETHERTYPE_ARP, arpRequestBytes),
        );
        const requestReachedNeighbor = nextRouter
          ? arpRequest.egressPorts.has(targetPortKey)
          : arpRequest.deliveredTo.has(destination!.id);
        if (!requestReachedNeighbor) {
          return {
            forwarding: { ...hopForwarding, forwarded: false, reason: "no-route", forwardedPacket: undefined },
            deliveredTo: [],
            arp: { ingressResolved: ingressArpResolved, egressResolved: false },
          };
        }

        const request = readArpPacket(arpRequestBytes);
        const replyBytes = serializeArpPacket({
          operation: "reply",
          senderMac: targetMac,
          senderIp: nextHopIp,
          targetMac: request.senderMac,
          targetIp: request.senderIp,
        });
        const reply = readArpPacket(replyBytes);
        const arpReply = this.forwardFromSwitch(
          targetSwitch,
          targetPortId,
          this.encodeDecodeEthernetFrame({
            sourceMac: reply.senderMac,
            destinationMac: reply.targetMac,
            vlanId: egressVlan,
          }, ETHERTYPE_ARP, replyBytes),
        );
        if (!arpReply.egressPorts.has(`${egress.switchDevice.id}:${egress.switchPortId}`)) {
          return {
            forwarding: { ...hopForwarding, forwarded: false, reason: "no-route", forwardedPacket: undefined },
            deliveredTo: [],
            arp: { ingressResolved: ingressArpResolved, egressResolved: false },
          };
        }
        this.routerArpCache.set(routerArpKey, reply.senderMac);
        egressArpResolved = true;
      }
      lastEgressArpResolved = egressArpResolved;

      // Enforce the outgoing interface MTU at every L3 hop. Fragments are
      // separate Ethernet frames; a downstream router reassembles before its
      // next route lookup and may fragment again for its own egress MTU.
      const serializedDatagram = serializeIpv4Packet(hopForwarding.forwardedPacket);
      const egressFragments = fragmentSerializedIpv4Datagram(serializedDatagram, egressInterface.mtu);
      const deliveredAtDestination = new Set<string>();
      let reassembledAtNextRouter: Uint8Array | undefined;

      for (const fragmentBytes of egressFragments) {
        const egressWire = serializeEthernetFrame({
          sourceMac: egressInterface.macAddress,
          destinationMac: this.routerArpCache.get(routerArpKey)!,
          vlanId: egressVlan,
        }, ETHERTYPE_IPV4, fragmentBytes);
        const decodedEgress = readEthernetFrame(egressWire);
        const egressFrame = this.forwardFromSwitch(
          egress.switchDevice,
          egress.switchPortId,
          { ...decodedEgress.frame, payload: decodedEgress.payload },
          (switchId) => onTrace?.({ type: "switch-hop", switchId, sourceIp: hopForwarding.forwardedPacket!.sourceIp, destinationIp: hopForwarding.forwardedPacket!.destinationIp }),
        );

        if (nextRouter) {
          if (!egressFrame.egressPorts.has(targetPortKey)) {
            return {
              forwarding: { ...hopForwarding, forwarded: false, reason: "no-route", forwardedPacket: undefined },
              deliveredTo: [],
              arp: { ingressResolved: ingressArpResolved, egressResolved: egressArpResolved },
            };
          }
          if (isIpv4Fragment(decodedEgress.payload)) {
            reassembledAtNextRouter = nextRouter.router.reassembleIpv4Fragment(decodedEgress.payload)
              ?? reassembledAtNextRouter;
          } else {
            reassembledAtNextRouter = decodedEgress.payload.slice();
          }
        } else if (egressFrame.deliveredTo.has(destination!.id)) {
          deliveredAtDestination.add(destination!.id);
        }
      }

      if (nextRouter) {
        if (!reassembledAtNextRouter) {
          return {
            forwarding: { ...hopForwarding, forwarded: false, reason: "no-route", forwardedPacket: undefined },
            deliveredTo: [],
            arp: { ingressResolved: ingressArpResolved, egressResolved: egressArpResolved },
          };
        }
        currentRouter = nextRouter.router;
        currentRouterId = nextRouter.router.id;
        currentIngressInterfaceName = nextRouter.interfaceName;
        currentPacket = readSerializedIpv4Packet(reassembledAtNextRouter);
        continue;
      }

      const deliveredTo = deliveredAtDestination.has(destination!.id) ? [destination!.id] : [];
      if (deliveredTo.length === 0) {
        return {
          forwarding: { ...hopForwarding, forwarded: false, reason: "no-route", forwardedPacket: undefined },
          deliveredTo,
          arp: { ingressResolved: ingressArpResolved, egressResolved: egressArpResolved },
        };
      }
      const decodedPacket = readSerializedIpv4Packet(serializedDatagram);
      const transportHost = this.transportHosts.get(destination!.id);
      const transport = transportHost
        && (decodedPacket.protocol === "udp" || decodedPacket.protocol === "tcp")
        ? transportHost.deliverPacket(decodedPacket)
        : undefined;
      const responseDeliveries: string[] = [];
      if (transport?.delivered && transportHost) {
        for (const responsePacket of transportHost.drainOutgoingPackets()) {
          const response = this.forwardIpv4Packet(currentRouterId, hopForwarding.egressInterface, responsePacket);
          responseDeliveries.push(...response.deliveredTo);
        }
      }
      onTrace?.({ type: "packet-delivered", destinationDeviceId: destination!.id, sourceIp: packet.sourceIp, destinationIp: packet.destinationIp });
      return {
        forwarding: { ...hopForwarding, natAppliedOnPath },
        deliveredTo: [...new Set([...deliveredTo, ...responseDeliveries])],
        arp: { ingressResolved: ingressArpResolved, egressResolved: egressArpResolved },
        ...(transport ? { transport } : {}),
      };
    }

    onTrace?.({ type: "packet-dropped", sourceIp: packet.sourceIp, destinationIp: packet.destinationIp, reason: "no-route" });
    const forwarding = {
      ...(lastForwarding ?? {
        forwarded: false,
        reason: "no-route" as const,
        ingressInterface: currentIngressInterfaceName,
        originalPacket: currentPacket,
        natApplied: false,
      }),
      forwarded: false,
      reason: "no-route" as const,
      forwardedPacket: undefined,
    };
    return {
      forwarding,
      deliveredTo: [],
      arp: { ingressResolved: ingressArpResolved, egressResolved: lastEgressArpResolved },
    };
  }

  private hasSwitchPath(startSwitchId: string, destinationSwitchId: string, vlanId: number): boolean {
    if (startSwitchId === destinationSwitchId) return true;
    const visited = new Set<string>([startSwitchId]);
    const queue = [startSwitchId];
    while (queue.length > 0) {
      const currentId = queue.shift()!;
      for (const link of this.switchLinks.values()) {
        if (link.status !== "up") continue;
        const firstPort = link.firstSwitch.getPorts().find((port) => port.id === link.firstPortId);
        const secondPort = link.secondSwitch.getPorts().find((port) => port.id === link.secondPortId);
        if (!firstPort?.allowedVlans.includes(vlanId) || !secondPort?.allowedVlans.includes(vlanId)) continue;
        const nextId = link.firstSwitch.id === currentId
          ? link.secondSwitch.id
          : link.secondSwitch.id === currentId ? link.firstSwitch.id : undefined;
        if (!nextId || visited.has(nextId)) continue;
        if (nextId === destinationSwitchId) return true;
        visited.add(nextId);
        queue.push(nextId);
      }
    }
    return false;
  }

  /**
   * @deprecated Translation-only compatibility helper. Use forwardIpv4Packet()
   * to apply NAT while delivering the serialized packet through the topology.
   */
  forwardNatPacket(routerId: string, ingressInterfaceName: string, packet: NatPacket): NatForwardingResult {
    const router = this.routers.get(routerId);
    if (!router) throw new Error(`Router ${routerId} does not exist`);
    const ingress = this.routerPorts.get(`${routerId}:${ingressInterfaceName}`);
    if (!ingress || ingress.status !== "up") throw new Error(`Router interface ${ingressInterfaceName} is not connected and up`);
    const ingressRole = router.getNatInterfaceRoles().find((entry) => entry.interfaceName === ingressInterfaceName)?.role;
    if (!ingressRole) throw new Error(`NAT role is not configured on interface ${ingressInterfaceName}`);

    const direction = ingressRole === "inside" ? "outbound" : "inbound";
    const aclPacket = { protocol: packet.protocol, sourceIp: packet.sourceIp, destinationIp: packet.destinationIp, sourcePort: packet.sourcePort, destinationPort: packet.destinationPort };
    if (!router.evaluateAccess(ingressInterfaceName, "inbound", aclPacket).permitted) throw new Error("NAT packet denied by ingress ACL");

    const translatedPacket = direction === "outbound"
      ? router.translateNatOutbound(packet)
      : router.translateNatInbound(packet);
    if (!translatedPacket) throw new Error("No matching inbound NAT translation");

    const route = router.route(translatedPacket.destinationIp);
    if (!route.reachable || !route.egressInterface) throw new Error("No route to translated NAT destination");
    const egress = this.routerPorts.get(`${routerId}:${route.egressInterface}`);
    if (!egress || egress.status !== "up") throw new Error(`Router egress interface ${route.egressInterface} is not connected and up`);
    const expectedRole = direction === "outbound" ? "outside" : "inside";
    const egressRole = router.getNatInterfaceRoles().find((entry) => entry.interfaceName === route.egressInterface)?.role;
    if (egressRole !== expectedRole) throw new Error(`NAT route must exit through an interface configured as ${expectedRole}`);
    if (!router.evaluateAccess(route.egressInterface, "outbound", {
      protocol: translatedPacket.protocol,
      sourceIp: translatedPacket.sourceIp,
      destinationIp: translatedPacket.destinationIp,
      sourcePort: translatedPacket.sourcePort,
      destinationPort: translatedPacket.destinationPort,
    }).permitted) throw new Error("NAT packet denied by egress ACL");

    return {
      routerId, direction, ingressInterface: ingressInterfaceName,
      egressInterface: route.egressInterface, originalPacket: { ...packet },
      translatedPacket: { ...translatedPacket },
    };
  }

  ping(sourceDeviceId: string, destinationIp: string, vlanId?: number): PingResult {
    if (!isValidIpv4(destinationIp)) throw new Error("Invalid destination IPv4 address");
    const source = this.requireDevice(sourceDeviceId);
    const sourceIp = source.networkInterface.ipAddress;
    const sourceMask = source.networkInterface.subnetMask;
    if (!sourceIp) throw new Error(`Device ${sourceDeviceId} has no IPv4 address`);
    const sourceLink = [...this.links.values()].find((item) => item.device.id === sourceDeviceId);
    if (!sourceLink || sourceLink.getStatus() !== "up") throw new Error(`Device ${sourceDeviceId} is not connected`);
    const destination = [...this.devices.values()].find((item) => item.networkInterface.ipAddress === destinationIp);
    if (!destination) return { reachable: false, destinationIp, reason: "host-unreachable", arpResolved: false, echoReplies: 0 };
    const destinationLink = [...this.links.values()].find((item) => item.device.id === destination.id);
    if (!destinationLink || destinationLink.getStatus() !== "up") return { reachable: false, destinationIp, reason: "host-unreachable", arpResolved: false, echoReplies: 0 };
    if (destination.id === sourceDeviceId) return { reachable: true, destinationIp, reason: "echo-reply", arpResolved: true, echoReplies: 1 };

    const sameSubnet = sourceMask ? isSameSubnet(sourceIp, destinationIp, sourceMask) : sourceLink.switchDevice.id === destinationLink.switchDevice.id;
    if (sameSubnet) return this.pingOnLocalSegment(source, destination, destinationIp, vlanId);

    const gateway = source.networkInterface.defaultGateway;
    if (!gateway) return { reachable: false, destinationIp, reason: "host-unreachable", arpResolved: false, echoReplies: 0 };
    const routerEntry = [...this.routerPorts.values()].find((entry) => {
      const iface = entry.router.getInterfaces().find((item) => item.name === entry.interfaceName);
      return entry.status === "up" && iface?.status === "up" && iface.ipAddress === gateway;
    });
    if (!routerEntry) return { reachable: false, destinationIp, reason: "host-unreachable", arpResolved: false, echoReplies: 0 };
    const route = routerEntry.router.route(destinationIp);
    if (!route.reachable || !route.egressInterface) return { reachable: false, destinationIp, reason: "host-unreachable", arpResolved: false, echoReplies: 0 };
    const egressEntry = [...this.routerPorts.values()].find((entry) => entry.router.id === routerEntry.router.id && entry.interfaceName === route.egressInterface && entry.status === "up");
    if (!egressEntry) return { reachable: false, destinationIp, reason: "host-unreachable", arpResolved: false, echoReplies: 0 };
    const egressIface = routerEntry.router.getInterfaces().find((item) => item.name === route.egressInterface);
    if (!egressIface || egressIface.status !== "up") return { reachable: false, destinationIp, reason: "host-unreachable", arpResolved: false, echoReplies: 0 };

    let arpResolved = source.resolveArp(gateway) === routerEntry.router.getInterfaces().find((item) => item.name === routerEntry.interfaceName)?.macAddress;
    if (!arpResolved) {
      const gatewayMac = routerEntry.router.getInterfaces().find((item) => item.name === routerEntry.interfaceName)!.macAddress;
      const arp = this.forwardFromSwitch(sourceLink.switchDevice, sourceLink.switchPortId, this.encodeDecodeEthernetFrame({ sourceMac: source.networkInterface.macAddress, destinationMac: "ff:ff:ff:ff:ff:ff", vlanId: vlanId ?? sourceVlan(sourceLink) }, ETHERTYPE_ARP, serializeArpPacket({ operation: "request", senderMac: source.networkInterface.macAddress, senderIp: sourceIp, targetMac: "00:00:00:00:00:00", targetIp: gateway })));
      if (!arp.egressPorts.has(`${routerEntry.switchDevice.id}:${routerEntry.switchPortId}`)) return { reachable: false, destinationIp, reason: "arp-failed", arpResolved: false, echoReplies: 0 };
      const requestPacket = readArpPacket(serializeArpPacket({ operation: "request", senderMac: source.networkInterface.macAddress, senderIp: sourceIp, targetMac: "00:00:00:00:00:00", targetIp: gateway }));
      const replyBytes = serializeArpPacket({ operation: "reply", senderMac: gatewayMac, senderIp: gateway, targetMac: requestPacket.senderMac, targetIp: requestPacket.senderIp });
      const replyPacket = readArpPacket(replyBytes);
      const replyFrame = this.forwardFromSwitch(routerEntry.switchDevice, routerEntry.switchPortId, this.encodeDecodeEthernetFrame({ sourceMac: replyPacket.senderMac, destinationMac: replyPacket.targetMac, vlanId: vlanId ?? sourceVlan(sourceLink) }, ETHERTYPE_ARP, replyBytes));
      if (!replyFrame.deliveredTo.has(source.id)) return { reachable: false, destinationIp, reason: "arp-failed", arpResolved: false, echoReplies: 0 };
      source.cacheArp(replyPacket.senderIp, replyPacket.senderMac);
      arpResolved = true;
    }

    const gatewayIface = routerEntry.router.getInterfaces().find((item) => item.name === routerEntry.interfaceName)!;
    const requestVlan = vlanId ?? sourceVlan(sourceLink);
    const forwardPacket = { protocol: "icmp" as const, sourceIp, destinationIp };
    if (!routerEntry.router.evaluateAccess(routerEntry.interfaceName, "inbound", forwardPacket).permitted || !routerEntry.router.evaluateAccess(route.egressInterface, "outbound", forwardPacket).permitted) return { reachable: false, destinationIp, reason: "echo-timeout", arpResolved, echoReplies: 0 };
    const request = this.forwardFromSwitch(sourceLink.switchDevice, sourceLink.switchPortId, { sourceMac: source.networkInterface.macAddress, destinationMac: gatewayIface.macAddress, vlanId: requestVlan, payload: `ICMP_ECHO_REQUEST|${sourceIp}|${destinationIp}` });
    if (!request.egressPorts.has(`${routerEntry.switchDevice.id}:${routerEntry.switchPortId}`)) return { reachable: false, destinationIp, reason: "echo-timeout", arpResolved, echoReplies: 0 };

    const destinationMac = destination.networkInterface.macAddress;
    const routed = this.forwardFromSwitch(egressEntry.switchDevice, egressEntry.switchPortId, { sourceMac: egressIface.macAddress, destinationMac, vlanId: route.vlanId ?? sourceVlan(destinationLink), payload: `ICMP_ECHO_REQUEST|${sourceIp}|${destinationIp}` });
    if (!routed.deliveredTo.has(destination.id)) return { reachable: false, destinationIp, reason: "echo-timeout", arpResolved, echoReplies: 0 };

    const reverseRoute = routerEntry.router.route(sourceIp);
    if (!reverseRoute.reachable || reverseRoute.egressInterface !== routerEntry.interfaceName) return { reachable: false, destinationIp, reason: "echo-timeout", arpResolved, echoReplies: 0 };
    const reversePacket = { protocol: "icmp" as const, sourceIp: destinationIp, destinationIp: sourceIp };
    if (!routerEntry.router.evaluateAccess(route.egressInterface, "inbound", reversePacket).permitted || !routerEntry.router.evaluateAccess(routerEntry.interfaceName, "outbound", reversePacket).permitted) return { reachable: false, destinationIp, reason: "echo-timeout", arpResolved, echoReplies: 0 };
    const reply = this.forwardFromSwitch(destinationLink.switchDevice, destinationLink.switchPortId, { sourceMac: destinationMac, destinationMac: egressIface.macAddress, vlanId: route.vlanId ?? sourceVlan(destinationLink), payload: `ICMP_ECHO_REPLY|${destinationIp}|${sourceIp}` });
    if (!reply.egressPorts.has(`${egressEntry.switchDevice.id}:${egressEntry.switchPortId}`)) return { reachable: false, destinationIp, reason: "echo-timeout", arpResolved, echoReplies: 0 };
    const returnFrame = this.forwardFromSwitch(routerEntry.switchDevice, routerEntry.switchPortId, { sourceMac: gatewayIface.macAddress, destinationMac: source.networkInterface.macAddress, vlanId: requestVlan, payload: `ICMP_ECHO_REPLY|${destinationIp}|${sourceIp}` });
    const echoReplies = returnFrame.deliveredTo.has(source.id) ? 1 : 0;
    return { reachable: echoReplies === 1, destinationIp, reason: echoReplies ? "echo-reply" : "echo-timeout", arpResolved, echoReplies };
  }

  private pingOnLocalSegment(source: VirtualPc, destination: VirtualPc, destinationIp: string, vlanId?: number): PingResult {
    const targetMac = destination.networkInterface.macAddress;
    const cached = source.resolveArp(destinationIp) === targetMac;
    if (!cached) {
      const requestBytes = serializeArpPacket({ operation: "request", senderMac: source.networkInterface.macAddress, senderIp: source.networkInterface.ipAddress!, targetMac: "00:00:00:00:00:00", targetIp: destinationIp });
      const arp = this.transmit(source.id, "ff:ff:ff:ff:ff:ff", requestBytes, vlanId);
      if (!arp.deliveredTo.includes(destination.id)) return { reachable: false, destinationIp, reason: "arp-failed", arpResolved: false, echoReplies: 0 };
      const requestPacket = readArpPacket(requestBytes);
      const replyBytes = serializeArpPacket({ operation: "reply", senderMac: targetMac, senderIp: destinationIp, targetMac: requestPacket.senderMac, targetIp: requestPacket.senderIp });
      const replyPacket = readArpPacket(replyBytes);
      this.transmit(destination.id, requestPacket.senderMac, replyBytes, vlanId);
      source.cacheArp(replyPacket.senderIp, replyPacket.senderMac);
      destination.cacheArp(source.networkInterface.ipAddress!, source.networkInterface.macAddress);
    }
    const request = this.transmit(source.id, targetMac, `ICMP_ECHO_REQUEST|${source.networkInterface.ipAddress}|${destinationIp}`, vlanId);
    if (!request.deliveredTo.includes(destination.id)) return { reachable: false, destinationIp, reason: "echo-timeout", arpResolved: true, echoReplies: 0 };
    const reply = this.transmit(destination.id, source.networkInterface.macAddress, `ICMP_ECHO_REPLY|${destinationIp}|${source.networkInterface.ipAddress}`, vlanId);
    const echoReplies = reply.deliveredTo.includes(source.id) ? 1 : 0;
    return { reachable: echoReplies === 1, destinationIp, reason: echoReplies ? "echo-reply" : "echo-timeout", arpResolved: true, echoReplies };
  }
  getDevices(): VirtualPc[] { return [...this.devices.values()]; }
  getSwitches(): SwitchCore[] { return [...this.switches.values()]; }
  getRouters(): RouterCore[] { return [...this.routers.values()]; }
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

function isMulticast(mac: string): boolean {
  return (parseInt(mac.slice(0, 2), 16) & 1) !== 0;
}

function isValidIpv4(value: string): boolean {
  const parts = value.split(".");
  return parts.length === 4 && parts.every(
    (part) => /^\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255,
  );
}

function isSameSubnet(first: string, second: string, mask: string): boolean {
  const toNumber = (ip: string) => ip.split(".").reduce((value, part) => (value * 256) + Number(part), 0);
  return (toNumber(first) & toNumber(mask)) === (toNumber(second) & toNumber(mask));
}

function sourceVlan(link: NetworkLink): number {
  const port = link.switchDevice.getPorts().find((item) => item.id === link.switchPortId);
  if (!port) throw new Error(`Switch port ${link.switchPortId} does not exist`);
  return port.mode === "access" ? port.accessVlan : port.allowedVlans[0]!;
}
