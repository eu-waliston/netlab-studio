import { createIpv4Packet, decrementIpv4Ttl, rewriteIpv4Packet, type IcmpMessage, type Ipv4Packet, type TcpSegment, type UdpDatagram } from "./packet.js";
import type { RouterCore } from "./router-core.js";
import type { AclPacket } from "./acl.js";
import type { NatIcmpPacket, NatQuotedPacket } from "./nat.js";
import { readIcmpQuotedPacket, rewriteIcmpQuotedPacket, serializeIpv4Packet } from "./wire.js";

export interface StructuredForwardingResult {
  forwarded: boolean;
  reason: "forwarded" | "no-route" | "interface-down" | "acl-denied" | "nat-unmatched" | "ttl-expired" | "unsupported-nat-protocol" | "checksum-invalid" | "fragmentation-needed";
  ingressInterface: string;
  egressInterface?: string;
  originalPacket: Ipv4Packet;
  forwardedPacket?: Ipv4Packet;
  /** Whether NAT was applied by this router. */
  natApplied: boolean;
  /** Whether NAT was applied by this or any previous router in the same topology forwarding operation. */
  natAppliedOnPath?: boolean;
  icmpErrorPacket?: Ipv4Packet;
}

function createRoutingError(
  router: RouterCore,
  ingressInterface: string,
  originalPacket: Ipv4Packet,
  type: IcmpMessage["type"],
  code: number,
  nextHopMtu?: number,
  sourceInterfaceName = ingressInterface,
): Ipv4Packet {
  const sourceIp = router.getInterfaces().find((item) => item.name === sourceInterfaceName)?.ipAddress;
  if (!sourceIp) throw new Error(`Router ingress interface ${ingressInterface} has no IPv4 address`);
  return createIpv4Packet({
    sourceIp,
    destinationIp: originalPacket.sourceIp,
    ttl: 64,
    identification: originalPacket.identification,
    protocol: "icmp",
    payload: {
      type,
      code,
      quotedPacket: serializeIpv4Packet(originalPacket).slice(0, 28),
      ...(nextHopMtu === undefined ? {} : { nextHopMtu }),
    },
  });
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
    if (packet.protocol === "icmp") {
      const message = packet.payload as IcmpMessage;
      const isIcmpError = message.type === "destination-unreachable" || message.type === "time-exceeded";
      if (role === "outside" && isIcmpError) {
        if (!message.quotedPacket) {
          return { forwarded: false, reason: "nat-unmatched", ingressInterface, originalPacket: packet, natApplied: false };
        }
        let quoted: NatQuotedPacket;
        try {
          quoted = readIcmpQuotedPacket(message.quotedPacket);
        } catch {
          return { forwarded: false, reason: "nat-unmatched", ingressInterface, originalPacket: packet, natApplied: false };
        }
        const translated = router.translateNatIcmpErrorInbound(quoted, packet.destinationIp);
        if (!translated) {
          return { forwarded: false, reason: "nat-unmatched", ingressInterface, originalPacket: packet, natApplied: false };
        }
        const quotedPacket = rewriteIcmpQuotedPacket(message.quotedPacket, {
          sourceIp: translated.quotedSourceIp,
          ...(translated.quotedSourcePort === undefined ? {} : { sourcePort: translated.quotedSourcePort }),
          ...(translated.quotedIcmpIdentifier === undefined ? {} : { icmpIdentifier: translated.quotedIcmpIdentifier }),
        });
        const rewrittenOuter = rewriteIpv4Packet(packet, { destinationIp: translated.destinationIp });
        candidate = {
          ...rewrittenOuter,
          payload: { ...(rewrittenOuter.payload as IcmpMessage), quotedPacket },
        };
      } else {
        if (message.identifier === undefined
          || (message.type !== "echo-request" && message.type !== "echo-reply")) {
          return { forwarded: false, reason: "unsupported-nat-protocol", ingressInterface, originalPacket: packet, natApplied: false };
        }
        const natPacket: NatIcmpPacket = {
          protocol: "icmp",
          icmpType: message.type,
          sourceIp: packet.sourceIp,
          destinationIp: packet.destinationIp,
          identifier: message.identifier,
        };
        if (role === "inside") {
          const translated = router.translateNatIcmpOutbound(natPacket);
          if (!translated) {
            return { forwarded: false, reason: "unsupported-nat-protocol", ingressInterface, originalPacket: packet, natApplied: false };
          }
          candidate = rewriteIpv4Packet(packet, { sourceIp: translated.sourceIp }, {
            icmpIdentifier: translated.identifier,
          });
        } else {
          const translated = router.translateNatIcmpInbound(natPacket);
          if (!translated) {
            return { forwarded: false, reason: "nat-unmatched", ingressInterface, originalPacket: packet, natApplied: false };
          }
          candidate = rewriteIpv4Packet(packet, { destinationIp: translated.destinationIp }, {
            icmpIdentifier: translated.identifier,
          });
        }
      }
      natApplied = true;
    } else if (packet.protocol === "tcp" || packet.protocol === "udp") {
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
    } else {
      return { forwarded: false, reason: "unsupported-nat-protocol", ingressInterface, originalPacket: packet, natApplied: false };
    }
  }
  const route = router.route(candidate.destinationIp);
  if (!route.reachable || !route.egressInterface) {
    const reason = route.reason === "interface-down" ? "interface-down" : "no-route";
    return {
      forwarded: false, reason, ingressInterface, originalPacket: packet, natApplied,
      icmpErrorPacket: createRoutingError(router, ingressInterface, packet, "destination-unreachable", reason === "interface-down" ? 1 : 0),
    };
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

  const egressConfig = router.getInterfaces().find((item) => item.name === route.egressInterface);
  if (!egressConfig) throw new Error(`Router egress interface ${route.egressInterface} does not exist`);
  if (candidate.dontFragment && serializeIpv4Packet(candidate).length > egressConfig.mtu) {
    const incomingIcmp = candidate.protocol === "icmp" ? candidate.payload as IcmpMessage : undefined;
    const isIcmpError = incomingIcmp?.type === "destination-unreachable" || incomingIcmp?.type === "time-exceeded";
    return {
      forwarded: false,
      reason: "fragmentation-needed",
      ingressInterface,
      egressInterface: route.egressInterface,
      originalPacket: packet,
      natApplied,
      ...(isIcmpError ? {} : {
        icmpErrorPacket: createRoutingError(
          router, ingressInterface, packet, "destination-unreachable", 4, egressConfig.mtu, route.egressInterface,
        ),
      }),
    };
  }

  try {
    const forwardedPacket = decrementIpv4Ttl(candidate);
    return { forwarded: true, reason: "forwarded", ingressInterface, egressInterface: route.egressInterface,
      originalPacket: packet, forwardedPacket, natApplied };
  } catch {
    return {
      forwarded: false, reason: "ttl-expired", ingressInterface, egressInterface: route.egressInterface,
      originalPacket: packet, natApplied,
      icmpErrorPacket: createRoutingError(router, ingressInterface, packet, "time-exceeded", 0),
    };
  }
}
