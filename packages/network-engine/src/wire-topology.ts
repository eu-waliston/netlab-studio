import type { NetworkTopology } from "./device-link.js";
import type { RouterCore } from "./router-core.js";
import type { Ipv4Packet } from "./packet.js";
import { readArpPacket, serializeArpPacket } from "./arp-wire.js";
import { readEthernetFrame, serializeEthernetFrame, ETHERTYPE_ARP, ETHERTYPE_IPV4 } from "./ethernet-wire.js";
import { readSerializedIpv4Packet, serializeIpv4Packet } from "./wire.js";

export interface WireIpv4ForwardingResult {
  /** Binary ARP request/reply round-trip for the ingress next-hop resolution. */
  arpExchange: { request: Uint8Array; reply: Uint8Array };
  /** Ethernet frame carrying the serialized IPv4 datagram into the router path. */
  ingressFrame: Uint8Array;
  /** Ethernet frame carrying the serialized IPv4 datagram after router forwarding. */
  egressFrame?: Uint8Array;
  forwarding: ReturnType<NetworkTopology["forwardIpv4Packet"]>;
}

/**
 * Runs the existing single-router topology forwarding path through real
 * Ethernet/ARP/IPv4 codecs at its wire boundary. The router core remains the
 * source of routing/ACL/NAT decisions; this adapter does not emulate extra hops.
 */
export function forwardIpv4PacketOnWire(
  topology: NetworkTopology,
  router: RouterCore,
  ingressInterfaceName: string,
  packet: Ipv4Packet,
): WireIpv4ForwardingResult {
  const source = topology.getDevices().find((device) => device.networkInterface.ipAddress === packet.sourceIp);
  const ingress = router.getInterfaces().find((item) => item.name === ingressInterfaceName);
  if (!source || !ingress) throw new Error("IPv4 wire ingress source or router interface was not found");
  if (!source.networkInterface.ipAddress) throw new Error("Source host has no IPv4 address");

  const arpRequestBytes = serializeArpPacket({
    operation: "request",
    senderMac: source.networkInterface.macAddress,
    senderIp: source.networkInterface.ipAddress,
    targetMac: "00:00:00:00:00:00",
    targetIp: ingress.ipAddress,
  });
  const arpRequestFrame = serializeEthernetFrame({
    sourceMac: source.networkInterface.macAddress,
    destinationMac: "ff:ff:ff:ff:ff:ff",
  }, ETHERTYPE_ARP, arpRequestBytes);
  const decodedRequestFrame = readEthernetFrame(arpRequestFrame);
  const decodedRequest = readArpPacket(decodedRequestFrame.payload);
  if (decodedRequest.operation !== "request" || decodedRequest.targetIp !== ingress.ipAddress) {
    throw new Error("Invalid serialized ARP request at router ingress");
  }

  const arpReplyBytes = serializeArpPacket({
    operation: "reply",
    senderMac: ingress.macAddress,
    senderIp: ingress.ipAddress,
    targetMac: source.networkInterface.macAddress,
    targetIp: source.networkInterface.ipAddress,
  });
  const decodedReplyFrame = readEthernetFrame(serializeEthernetFrame({
    sourceMac: ingress.macAddress,
    destinationMac: source.networkInterface.macAddress,
  }, ETHERTYPE_ARP, arpReplyBytes));
  const decodedReply = readArpPacket(decodedReplyFrame.payload);
  if (decodedReply.operation !== "reply" || decodedReply.senderIp !== ingress.ipAddress) {
    throw new Error("Invalid serialized ARP reply at router ingress");
  }

  const datagram = serializeIpv4Packet(packet);
  const ingressFrame = serializeEthernetFrame({
    sourceMac: source.networkInterface.macAddress,
    destinationMac: ingress.macAddress,
  }, ETHERTYPE_IPV4, datagram);
  const decodedIngress = readEthernetFrame(ingressFrame);
  if (decodedIngress.etherType !== ETHERTYPE_IPV4) throw new Error("Expected IPv4 Ethernet payload");
  const decodedPacket = readSerializedIpv4Packet(decodedIngress.payload);
  const forwarding = topology.forwardIpv4Packet(router.id, ingressInterfaceName, decodedPacket);

  let egressFrame: Uint8Array | undefined;
  const forwardedPacket = forwarding.forwarding.forwardedPacket;
  if (forwardedPacket) {
    const forwardedBytes = serializeIpv4Packet(forwardedPacket);
    egressFrame = serializeEthernetFrame({
      sourceMac: ingress.macAddress,
      destinationMac: "ff:ff:ff:ff:ff:ff",
    }, ETHERTYPE_IPV4, forwardedBytes);
  }
  return {
    arpExchange: { request: arpRequestFrame, reply: serializeEthernetFrame({
      sourceMac: ingress.macAddress,
      destinationMac: source.networkInterface.macAddress,
    }, ETHERTYPE_ARP, arpReplyBytes) },
    ingressFrame,
    ...(egressFrame ? { egressFrame } : {}),
    forwarding,
  };
}
