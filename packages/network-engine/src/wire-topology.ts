import type { NetworkTopology } from "./device-link.js";
import type { RouterCore } from "./router-core.js";
import type { Ipv4Packet } from "./packet.js";
import { readArpPacket, serializeArpPacket } from "./arp-wire.js";
import { readEthernetFrame, serializeEthernetFrame, ETHERTYPE_ARP, ETHERTYPE_IPV4 } from "./ethernet-wire.js";
import { readSerializedIpv4Packet, serializeIpv4Packet } from "./wire.js";

export interface WireIpv4ForwardingResult {
  arpExchange: { request: Uint8Array; reply: Uint8Array };
  ingressFrame: Uint8Array;
  egressFrame?: Uint8Array;
  forwarding: ReturnType<NetworkTopology["forwardIpv4Packet"]>;
}

/** Applies wire codecs at the boundary of the existing single-router forwarding path. */
export function forwardIpv4PacketOnWire(
  topology: NetworkTopology, router: RouterCore, ingressInterfaceName: string, packet: Ipv4Packet,
): WireIpv4ForwardingResult {
  const source = topology.getDevices().find((device) => device.networkInterface.ipAddress === packet.sourceIp);
  const ingress = router.getInterfaces().find((item) => item.name === ingressInterfaceName);
  if (!source || !ingress?.ipAddress) throw new Error("IPv4 wire ingress source or router interface was not found");

  const arpRequest = serializeEthernetFrame({
    sourceMac: source.networkInterface.macAddress, destinationMac: "ff:ff:ff:ff:ff:ff",
  }, ETHERTYPE_ARP, serializeArpPacket({
    operation: "request", senderMac: source.networkInterface.macAddress, senderIp: packet.sourceIp,
    targetMac: "00:00:00:00:00:00", targetIp: ingress.ipAddress,
  }));
  const decodedRequest = readArpPacket(readEthernetFrame(arpRequest).payload);
  if (decodedRequest.operation !== "request" || decodedRequest.targetIp !== ingress.ipAddress) throw new Error("Invalid serialized ARP request");

  const arpReply = serializeEthernetFrame({
    sourceMac: ingress.macAddress, destinationMac: source.networkInterface.macAddress,
  }, ETHERTYPE_ARP, serializeArpPacket({
    operation: "reply", senderMac: ingress.macAddress, senderIp: ingress.ipAddress,
    targetMac: source.networkInterface.macAddress, targetIp: packet.sourceIp,
  }));
  const decodedReply = readArpPacket(readEthernetFrame(arpReply).payload);
  if (decodedReply.operation !== "reply" || decodedReply.senderIp !== ingress.ipAddress) throw new Error("Invalid serialized ARP reply");

  const ingressFrame = serializeEthernetFrame({
    sourceMac: source.networkInterface.macAddress, destinationMac: ingress.macAddress,
  }, ETHERTYPE_IPV4, serializeIpv4Packet(packet));
  const decodedIngress = readEthernetFrame(ingressFrame);
  if (decodedIngress.etherType !== ETHERTYPE_IPV4) throw new Error("Expected IPv4 Ethernet payload");
  const forwarding = topology.forwardIpv4Packet(router.id, ingressInterfaceName, readSerializedIpv4Packet(decodedIngress.payload));

  let egressFrame: Uint8Array | undefined;
  const forwardedPacket = forwarding.forwarding.forwardedPacket;
  const egressName = forwarding.forwarding.egressInterface;
  if (forwardedPacket && egressName) {
    const egress = router.getInterfaces().find((item) => item.name === egressName);
    const destination = topology.getDevices().find((device) => device.networkInterface.ipAddress === forwardedPacket.destinationIp);
    if (egress && destination) {
      egressFrame = serializeEthernetFrame({
        sourceMac: egress.macAddress, destinationMac: destination.networkInterface.macAddress,
      }, ETHERTYPE_IPV4, serializeIpv4Packet(forwardedPacket));
    }
  }
  return { arpExchange: { request: arpRequest, reply: arpReply }, ingressFrame,
    ...(egressFrame ? { egressFrame } : {}), forwarding };
}
