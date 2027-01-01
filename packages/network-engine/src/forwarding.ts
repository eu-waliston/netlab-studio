import { decrementIpv4Ttl, rewriteIpv4Packet, type Ipv4Packet, type TcpSegment, type UdpDatagram } from "./packet.js";
import type { RouterCore } from "./router-core.js";
import type { AclPacket } from "./acl.js";

export interface StructuredForwardingResult {
  forwarded: boolean;
  reason: "forwarded" | "no-route" | "interface-down" | "acl-denied" | "nat-unmatched" | "ttl-expired" | "unsupported-nat-protocol";
  ingressInterface: string;
  egressInterface?: string;
  originalPacket: Ipv4Packet;
  forwardedPacket?: Ipv4Packet;
  natApplied: boolean;
}

/** Applies router ACL, NAT/PAT, route lookup and TTL processing to a typed IPv4 packet. */
export function forwardStructuredIpv4Packet(router: RouterCore, ingressInterface: string, packet: Ipv4Packet): StructuredForwardingResult {
  const initialTransport = packet.payload as TcpSegment | UdpDatagram;
  const aclPacket: AclPacket = packet.protocol === "tcp" || packet.protocol === "udp"
    ? { protocol: packet.protocol, sourceIp: packet.sourceIp, destinationIp: packet.destinationIp,
        sourcePort: initialTransport.sourcePort, destinationPort: initialTransport.destinationPort }
    : { protocol: "icmp", sourceIp: packet.sourceIp, destinationIp: packet.destinationIp };
  if (!router.evaluateAccess(ingressInterface, "inbound", aclPacket).permitted) {
    return { forwarded: false, reason: "acl-denied", ingressInterface, originalPacket: packet, natApplied: false };
  }
  let candidate = packet;
  let natApplied = false;
  const role = router.getNatInterfaceRoles().find((entry) => entry.interfaceName === ingressInterface)?.role;
  if (role) {
    if (packet.protocol !== "tcp" && packet.protocol !== "udp") {
      return { forwarded: false, reason: "unsupported-nat-protocol", ingressInterface, originalPacket: packet, natApplied: false };
    }
    const transport = packet.payload as TcpSegment | UdpDatagram;
    const natPacket = { protocol: packet.protocol, sourceIp: packet.sourceIp, sourcePort: transport.sourcePort,
      destinationIp: packet.destinationIp, destinationPort: transport.destinationPort };
    if (role === "inside") {
      const translated = router.translateNatOutbound(natPacket);
      candidate = rewriteIpv4Packet(packet, { sourceIp: translated.sourceIp },
        { sourcePort: translated.sourcePort, destinationPort: translated.destinationPort });
    } else {
      const translated = router.translateNatInbound(natPacket);
      if (!translated) return { forwarded: false, reason: "nat-unmatched", ingressInterface, originalPacket: packet, natApplied: false };
      candidate = rewriteIpv4Packet(packet, { destinationIp: translated.destinationIp },
        { sourcePort: translated.sourcePort, destinationPort: translated.destinationPort });
    }
    natApplied = true;
  }
  const route = router.route(candidate.destinationIp);
  if (!route.reachable || !route.egressInterface) {
    return { forwarded: false, reason: route.reason === "interface-down" ? "interface-down" : "no-route",
      ingressInterface, originalPacket: packet, natApplied };
  }
  const egressTransport = candidate.payload as TcpSegment | UdpDatagram;
  if (!router.evaluateAccess(route.egressInterface, "outbound", {
    protocol: candidate.protocol, sourceIp: candidate.sourceIp, destinationIp: candidate.destinationIp,
    ...(candidate.protocol === "tcp" || candidate.protocol === "udp"
      ? { sourcePort: egressTransport.sourcePort, destinationPort: egressTransport.destinationPort } : {}),
  }).permitted) {
    return { forwarded: false, reason: "acl-denied", ingressInterface, egressInterface: route.egressInterface,
      originalPacket: packet, natApplied };
  }
  try {
    const forwardedPacket = decrementIpv4Ttl(candidate);
    return { forwarded: true, reason: "forwarded", ingressInterface, egressInterface: route.egressInterface,
      originalPacket: packet, forwardedPacket, natApplied };
  } catch {
    return { forwarded: false, reason: "ttl-expired", ingressInterface, egressInterface: route.egressInterface,
      originalPacket: packet, natApplied };
  }
}
