import { getIpv4Network, ipv4ToNumber, isInSameSubnet } from "./ipv4.js";
import type { PortStatus } from "./types.js";
import { AccessControlList, type AclDecision, type AclDirection, type AclPacket } from "./acl.js";
import { NatCore, type NatIcmpErrorTranslation, type NatIcmpPacket, type NatIcmpTranslation, type NatPacket, type NatQuotedPacket, type NatTranslation } from "./nat.js";
import { Ipv4ReassemblyBuffer, type Ipv4ReassemblyStats } from "./fragmentation.js";

export type NatInterfaceRole = "inside" | "outside";

export interface RouterInterfaceConfig {
  name: string;
  ipAddress: string;
  subnetMask: string;
  vlanId?: number;
  macAddress: string;
  status?: PortStatus;
  /** Maximum IPv4 datagram size accepted on this interface. Defaults to 1500 bytes. */
  mtu?: number;
}

export interface RouterInterface extends RouterInterfaceConfig {
  status: PortStatus;
  mtu: number;
  networkAddress: string;
  prefixLength: number;
}

export interface StaticRouteConfig {
  networkAddress: string;
  subnetMask: string;
  nextHop: string;
  interfaceName: string;
  administrativeDistance?: number;
}

export interface RouteEntry {
  networkAddress: string;
  subnetMask: string;
  prefixLength: number;
  nextHop?: string;
  interfaceName: string;
  source: "connected" | "static";
  administrativeDistance: number;
}

export interface RouteDecision {
  reachable: boolean;
  destinationIp: string;
  egressInterface?: string;
  vlanId?: number;
  nextHopIp?: string;
  routeSource?: "connected" | "static";
  reason: "connected" | "static-route" | "no-route" | "interface-down";
}

export class RouterCore {
  private readonly interfaces = new Map<string, RouterInterface>();
  private readonly staticRoutes: RouteEntry[] = [];
  private readonly interfaceAcls = new Map<string, { inbound?: AccessControlList; outbound?: AccessControlList }>();
  private readonly nat = new NatCore();
  private readonly natInterfaceRoles = new Map<string, NatInterfaceRole>();
  private readonly ipv4Reassembly = new Ipv4ReassemblyBuffer();

  constructor(readonly id = "router-1", readonly hostname = "Router") {
    if (!id.trim()) throw new Error("Router ID cannot be empty");
  }

  attachAccessList(interfaceName: string, direction: AclDirection, acl: AccessControlList): void {
    this.requireInterface(interfaceName);
    const current = this.interfaceAcls.get(interfaceName) ?? {};
    if (current[direction]) throw new Error(`An ${direction} ACL is already attached to interface ${interfaceName}`);
    this.interfaceAcls.set(interfaceName, { ...current, [direction]: acl });
  }
  detachAccessList(interfaceName: string, direction: AclDirection): boolean {
    this.requireInterface(interfaceName);
    const current = this.interfaceAcls.get(interfaceName);
    if (!current?.[direction]) return false;
    const next = { ...current }; delete next[direction];
    if (!next.inbound && !next.outbound) this.interfaceAcls.delete(interfaceName); else this.interfaceAcls.set(interfaceName, next);
    return true;
  }
  evaluateAccess(interfaceName: string, direction: AclDirection, packet: AclPacket): AclDecision {
    this.requireInterface(interfaceName);
    const acl = this.interfaceAcls.get(interfaceName)?.[direction];
    return acl ? acl.evaluate(packet) : { permitted: true, reason: "no-acl" };
  }
  configureNatInterface(interfaceName: string, role: NatInterfaceRole): void {
    this.requireInterface(interfaceName);
    if (role === "outside" && [...this.natInterfaceRoles.entries()].some(([name, current]) => name !== interfaceName && current === "outside")) {
      throw new Error("Only one NAT outside interface is supported");
    }
    this.natInterfaceRoles.set(interfaceName, role);
  }

  removeNatInterfaceRole(interfaceName: string): boolean {
    this.requireInterface(interfaceName);
    return this.natInterfaceRoles.delete(interfaceName);
  }

  addStaticNatMapping(insideLocalIp: string, insideGlobalIp: string): void {
    this.nat.addStaticMapping(insideLocalIp, insideGlobalIp);
  }

  removeStaticNatMapping(insideLocalIp: string): boolean {
    return this.nat.removeStaticMapping(insideLocalIp);
  }

  translateNatOutbound(packet: NatPacket): NatTranslation {
    const inside = [...this.natInterfaceRoles.values()].includes("inside");
    if (!inside) throw new Error("NAT requires at least one inside interface");
    const outsideEntry = [...this.natInterfaceRoles.entries()].find(([, role]) => role === "outside");
    if (!outsideEntry) throw new Error("NAT outside interface is not configured");
    const outside = this.requireInterface(outsideEntry[0]);
    if (outside.status !== "up") throw new Error("NAT outside interface is down");
    return this.nat.translateOutbound(packet, outside.ipAddress);
  }

  translateNatInbound(packet: NatPacket): NatTranslation | undefined {
    const outsideEntry = [...this.natInterfaceRoles.entries()].find(([, role]) => role === "outside");
    if (!outsideEntry) throw new Error("NAT outside interface is not configured");
    const outside = this.requireInterface(outsideEntry[0]);
    if (outside.status !== "up") throw new Error("NAT outside interface is down");
    return this.nat.translateInbound(packet);
  }

  translateNatIcmpOutbound(packet: NatIcmpPacket): NatIcmpTranslation | undefined {
    const inside = [...this.natInterfaceRoles.values()].includes("inside");
    if (!inside) throw new Error("NAT requires at least one inside interface");
    const outsideEntry = [...this.natInterfaceRoles.entries()].find(([, role]) => role === "outside");
    if (!outsideEntry) throw new Error("NAT outside interface is not configured");
    const outside = this.requireInterface(outsideEntry[0]);
    if (outside.status !== "up") throw new Error("NAT outside interface is down");
    return this.nat.translateIcmpOutbound(packet, outside.ipAddress);
  }

  translateNatIcmpInbound(packet: NatIcmpPacket): NatIcmpTranslation | undefined {
    const outsideEntry = [...this.natInterfaceRoles.entries()].find(([, role]) => role === "outside");
    if (!outsideEntry) throw new Error("NAT outside interface is not configured");
    const outside = this.requireInterface(outsideEntry[0]);
    if (outside.status !== "up") throw new Error("NAT outside interface is down");
    return this.nat.translateIcmpInbound(packet);
  }

  translateNatIcmpErrorInbound(
    quoted: NatQuotedPacket,
    outerDestinationIp: string,
  ): NatIcmpErrorTranslation | undefined {
    const outsideEntry = [...this.natInterfaceRoles.entries()].find(([, role]) => role === "outside");
    if (!outsideEntry) throw new Error("NAT outside interface is not configured");
    const outside = this.requireInterface(outsideEntry[0]);
    if (outside.status !== "up") throw new Error("NAT outside interface is down");
    return this.nat.translateIcmpErrorInbound(quoted, outerDestinationIp);
  }

  /** Advance the router's deterministic NAT clock and expire idle PAT mappings. */
  advanceNatTime(ticks = 1) {
    return this.nat.advanceTime(ticks);
  }

  expireNatTranslations(): number {
    return this.nat.expirePatTranslations();
  }

  getNatLogicalTime(): number {
    return this.nat.getLogicalTime();
  }

  getIcmpNatTranslations() {
    return this.nat.getIcmpPatTranslations();
  }

  getNatInterfaceRoles(): Array<{ interfaceName: string; role: NatInterfaceRole }> {
    return [...this.natInterfaceRoles].map(([interfaceName, role]) => ({ interfaceName, role }));
  }

  getNatTranslations() { return this.nat.getPatTranslations(); }
  getStaticNatMappings() { return this.nat.getStaticMappings(); }
  clearNatTranslations(): void { this.nat.clearPatTranslations(); }

  addInterface(config: RouterInterfaceConfig): RouterInterface {
    if (!config.name.trim()) throw new Error("Router interface name cannot be empty");
    if (this.interfaces.has(config.name)) throw new Error(`Interface ${config.name} already exists`);
    const network = getIpv4Network(config.ipAddress, config.subnetMask);
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(config.macAddress)) throw new Error("Invalid router interface MAC address");
    if ((parseInt(config.macAddress.slice(0, 2), 16) & 1) !== 0) throw new Error("Router interface MAC must be unicast");
    if (config.vlanId !== undefined && (!Number.isInteger(config.vlanId) || config.vlanId < 1 || config.vlanId > 4094)) {
      throw new Error("Router interface VLAN ID must be between 1 and 4094");
    }
    const mtu = config.mtu ?? 1500;
    if (!Number.isInteger(mtu) || mtu < 68 || mtu > 65_535) {
      throw new RangeError("IPv4 interface MTU must be an integer between 68 and 65535 bytes");
    }
    const iface: RouterInterface = {
      ...config,
      macAddress: config.macAddress.toLowerCase(),
      status: config.status ?? "up",
      mtu,
      networkAddress: network.networkAddress,
      prefixLength: network.prefixLength,
    };
    this.interfaces.set(iface.name, iface);
    return { ...iface };
  }

  configureInterfaceAddress(name: string, ipAddress: string, subnetMask: string): RouterInterface {
    const iface = this.requireInterface(name);
    const network = getIpv4Network(ipAddress, subnetMask);
    iface.ipAddress = ipAddress;
    iface.subnetMask = subnetMask;
    iface.networkAddress = network.networkAddress;
    iface.prefixLength = network.prefixLength;
    return { ...iface };
  }

  setInterfaceStatus(name: string, status: PortStatus): RouterInterface {
    const iface = this.requireInterface(name);
    iface.status = status;
    return { ...iface };
  }

  configureInterfaceMtu(name: string, mtu: number): RouterInterface {
    const iface = this.requireInterface(name);
    if (!Number.isInteger(mtu) || mtu < 68 || mtu > 65_535) {
      throw new RangeError("IPv4 interface MTU must be an integer between 68 and 65535 bytes");
    }
    iface.mtu = mtu;
    return { ...iface };
  }

  reassembleIpv4Fragment(fragment: Uint8Array): Uint8Array | undefined {
    return this.ipv4Reassembly.push(fragment);
  }

  advanceIpv4ReassemblyTime(ticks = 1): number {
    return this.ipv4Reassembly.advanceTime(ticks);
  }

  getIpv4ReassemblyStats(): Ipv4ReassemblyStats {
    return this.ipv4Reassembly.getStats();
  }

  addStaticRoute(config: StaticRouteConfig): RouteEntry {
    const network = getIpv4Network(config.networkAddress, config.subnetMask);
    const iface = this.requireInterface(config.interfaceName);
    ipv4ToNumber(config.nextHop);
    const nextHopRoute = this.route(config.nextHop);
    if (!nextHopRoute.reachable) {
      throw new Error("Static route next hop must resolve through an existing route");
    }
    const existing = this.staticRoutes.find((route) =>
      route.networkAddress === network.networkAddress && route.prefixLength === network.prefixLength,
    );
    if (existing) throw new Error("A route for this network and prefix already exists");
    const administrativeDistance = config.administrativeDistance ?? 1;
    if (!Number.isInteger(administrativeDistance) || administrativeDistance < 1 || administrativeDistance > 255) {
      throw new Error("Administrative distance must be an integer between 1 and 255");
    }
    const route: RouteEntry = {
      networkAddress: network.networkAddress,
      subnetMask: config.subnetMask,
      prefixLength: network.prefixLength,
      nextHop: config.nextHop,
      interfaceName: config.interfaceName,
      source: "static",
      administrativeDistance,
    };
    this.staticRoutes.push(route);
    return { ...route };
  }

  removeStaticRoute(networkAddress: string, subnetMask: string): boolean {
    const network = getIpv4Network(networkAddress, subnetMask);
    const index = this.staticRoutes.findIndex((route) =>
      route.networkAddress === network.networkAddress && route.prefixLength === network.prefixLength,
    );
    if (index < 0) return false;
    this.staticRoutes.splice(index, 1);
    return true;
  }

  route(destinationIp: string): RouteDecision {
    return this.resolveRoute(destinationIp, new Set<string>());
  }

  private resolveRoute(destinationIp: string, visitedRoutes: Set<string>): RouteDecision {
    ipv4ToNumber(destinationIp);
    const candidates: RouteEntry[] = [];
    for (const iface of this.interfaces.values()) {
      if (isInSameSubnet(destinationIp, iface.ipAddress, iface.subnetMask)) {
        candidates.push({
          networkAddress: iface.networkAddress,
          subnetMask: iface.subnetMask,
          prefixLength: iface.prefixLength,
          interfaceName: iface.name,
          source: "connected",
          administrativeDistance: 0,
        });
      }
    }
    for (const route of this.staticRoutes) {
      if (isInSameSubnet(destinationIp, route.networkAddress, route.subnetMask)) candidates.push(route);
    }
    candidates.sort((a, b) => b.prefixLength - a.prefixLength || a.administrativeDistance - b.administrativeDistance);
    const selected = candidates[0];
    if (!selected) return { reachable: false, destinationIp, reason: "no-route" };

    if (selected.source === "connected") {
      const iface = this.requireInterface(selected.interfaceName);
      if (iface.status !== "up") return { reachable: false, destinationIp, egressInterface: iface.name, reason: "interface-down" };
      return {
        reachable: true, destinationIp, egressInterface: iface.name,
        ...(iface.vlanId === undefined ? {} : { vlanId: iface.vlanId }),
        nextHopIp: destinationIp, routeSource: "connected", reason: "connected",
      };
    }

    const routeKey = `${selected.networkAddress}/${selected.prefixLength}`;
    if (visitedRoutes.has(routeKey) || !selected.nextHop) {
      return { reachable: false, destinationIp, reason: "no-route" };
    }
    const nextVisited = new Set(visitedRoutes);
    nextVisited.add(routeKey);
    const resolvedNextHop = this.resolveRoute(selected.nextHop, nextVisited);
    if (!resolvedNextHop.reachable || !resolvedNextHop.egressInterface || !resolvedNextHop.nextHopIp) {
      return { reachable: false, destinationIp, reason: resolvedNextHop.reason === "interface-down" ? "interface-down" : "no-route" };
    }
    return {
      reachable: true,
      destinationIp,
      egressInterface: resolvedNextHop.egressInterface,
      ...(resolvedNextHop.vlanId === undefined ? {} : { vlanId: resolvedNextHop.vlanId }),
      nextHopIp: resolvedNextHop.nextHopIp,
      routeSource: "static",
      reason: "static-route",
    };
  }

  getInterfaces(): RouterInterface[] { return [...this.interfaces.values()].map((iface) => ({ ...iface })); }

  getRoutingTable(): RouteEntry[] {
    const connected = [...this.interfaces.values()].map((iface): RouteEntry => ({
      networkAddress: iface.networkAddress,
      subnetMask: iface.subnetMask,
      prefixLength: iface.prefixLength,
      interfaceName: iface.name,
      source: "connected",
      administrativeDistance: 0,
    }));
    return [...connected, ...this.staticRoutes].map((route) => ({ ...route }))
      .sort((a, b) => b.prefixLength - a.prefixLength);
  }

  private requireInterface(name: string): RouterInterface {
    const iface = this.interfaces.get(name);
    if (!iface) throw new Error(`Router interface ${name} does not exist`);
    return iface;
  }
}
