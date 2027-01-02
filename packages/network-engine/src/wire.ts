import {
  calculatePacketChecksums,
} from "./checksums.js";
import {
  createIpv4Packet,
  type IcmpMessage,
  type IpProtocol,
  type Ipv4Packet,
  type TcpFlag,
  type TcpSegment,
  type UdpDatagram,
} from "./packet.js";

const protocolNumbers: Record<IpProtocol, number> = { icmp: 1, tcp: 6, udp: 17 };
const protocolNames: Record<number, IpProtocol> = { 1: "icmp", 6: "tcp", 17: "udp" };
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/** Serializes the supported IPv4 model into an actual IPv4 datagram byte array. */
export function serializeIpv4Packet(packet: Ipv4Packet): Uint8Array {
  const transport = serializeTransport(packet);
  const totalLength = 20 + transport.length;
  if (totalLength > 65535) throw new RangeError("IPv4 packet exceeds the maximum datagram size");

  const checksums = calculatePacketChecksums(packet);
  const bytes = new Uint8Array(totalLength);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, 0x45);
  view.setUint8(1, 0);
  view.setUint16(2, totalLength, false);
  view.setUint16(4, packet.identification, false);
  view.setUint16(6, packet.dontFragment ? 0x4000 : 0, false);
  view.setUint8(8, packet.ttl);
  view.setUint8(9, protocolNumbers[packet.protocol]);
  view.setUint16(10, checksums.ipv4Header, false);
  writeIpv4(view, 12, packet.sourceIp);
  writeIpv4(view, 16, packet.destinationIp);

  const transportChecksumOffset = packet.protocol === "tcp" ? 16 : packet.protocol === "udp" ? 6 : 2;
  new DataView(transport.buffer).setUint16(transportChecksumOffset, checksums.transport, false);
  bytes.set(transport, 20);
  return bytes;
}

/**
 * Validates an IPv4 datagram received as bytes. Unsupported protocols, malformed
 * lengths, invalid UTF-8 payloads and checksum mismatches are rejected.
 */
export function validateSerializedIpv4Packet(bytes: Uint8Array): boolean {
  try {
    if (bytes.length < 28) return false;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const versionAndIhl = view.getUint8(0);
    if ((versionAndIhl >>> 4) !== 4) return false;
    const headerLength = (versionAndIhl & 0x0f) * 4;
    if (headerLength !== 20 || bytes.length < headerLength) return false;
    const totalLength = view.getUint16(2, false);
    if (totalLength !== bytes.length || totalLength < headerLength + 8) return false;
    const flagsAndOffset = view.getUint16(6, false);
    if ((flagsAndOffset & 0x8000) !== 0 || (flagsAndOffset & 0x3fff) !== 0) return false;
    const protocol = protocolNames[view.getUint8(9)];
    if (!protocol) return false;
    const packet = deserializeSupportedPacket(bytes, headerLength, protocol);
    const expected = calculatePacketChecksums(packet);
    if (internetChecksum(bytes.subarray(0, headerLength)) !== 0) return false;
    const transportOffset = headerLength + (protocol === "tcp" ? 16 : protocol === "udp" ? 6 : 2);
    return view.getUint16(transportOffset, false) === expected.transport;
  } catch {
    return false;
  }
}

export function readSerializedIpv4Packet(bytes: Uint8Array): Ipv4Packet {
  if (!validateSerializedIpv4Packet(bytes)) throw new Error("Invalid IPv4 datagram or checksum mismatch");
  const protocol = protocolNames[new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint8(9)]!;
  return deserializeSupportedPacket(bytes, 20, protocol);
}

function serializeTransport(packet: Ipv4Packet): Uint8Array {
  if (packet.protocol === "tcp") {
    const payload = packet.payload as TcpSegment;
    const data = encoder.encode(payload.payload);
    const bytes = new Uint8Array(20 + data.length);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, payload.sourcePort, false);
    view.setUint16(2, payload.destinationPort, false);
    view.setUint32(4, payload.sequenceNumber, false);
    view.setUint32(8, payload.acknowledgementNumber, false);
    view.setUint8(12, 0x50);
    view.setUint8(13, payload.flags.reduce((bits, flag) => bits | ({ fin: 1, syn: 2, rst: 4, psh: 8, ack: 16, urg: 32 })[flag], 0));
    view.setUint16(14, payload.windowSize, false);
    bytes.set(data, 20);
    return bytes;
  }
  if (packet.protocol === "udp") {
    const payload = packet.payload as UdpDatagram;
    const data = encoder.encode(payload.payload);
    const bytes = new Uint8Array(8 + data.length);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, payload.sourcePort, false);
    view.setUint16(2, payload.destinationPort, false);
    view.setUint16(4, bytes.length, false);
    bytes.set(data, 8);
    return bytes;
  }
  const payload = packet.payload as IcmpMessage;
  const data = encoder.encode(payload.data ?? "");
  const bytes = new Uint8Array(8 + data.length);
  const view = new DataView(bytes.buffer);
  const types: Record<IcmpMessage["type"], number> = {
    "echo-reply": 0, "destination-unreachable": 3, "echo-request": 8, "time-exceeded": 11,
  };
  view.setUint8(0, types[payload.type]);
  view.setUint8(1, payload.code ?? 0);
  if (payload.type === "destination-unreachable" && payload.code === 4) {
    view.setUint16(4, 0, false);
    view.setUint16(6, payload.nextHopMtu ?? 0, false);
  } else {
    view.setUint16(4, payload.identifier ?? 0, false);
    view.setUint16(6, payload.sequence ?? 0, false);
  }
  bytes.set(data, 8);
  return bytes;
}

function deserializeSupportedPacket(bytes: Uint8Array, headerLength: number, protocol: IpProtocol): Ipv4Packet {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sourceIp = readIpv4(view, 12);
  const destinationIp = readIpv4(view, 16);
  const ttl = view.getUint8(8);
  const identification = view.getUint16(4, false);
  const offset = headerLength;
  const dataStart = protocol === "tcp" ? offset + 20 : offset + 8;
  const data = decoder.decode(bytes.subarray(dataStart));
  let payload: Ipv4Packet["payload"];
  if (protocol === "tcp") {
    const flagsByte = view.getUint8(offset + 13);
    const flags: TcpFlag[] = ([
      ["fin", 1], ["syn", 2], ["rst", 4], ["psh", 8], ["ack", 16], ["urg", 32],
    ] as const).filter(([, bit]) => (flagsByte & bit) !== 0).map(([flag]) => flag);
    payload = {
      sourcePort: view.getUint16(offset, false), destinationPort: view.getUint16(offset + 2, false),
      sequenceNumber: view.getUint32(offset + 4, false), acknowledgementNumber: view.getUint32(offset + 8, false),
      flags, windowSize: view.getUint16(offset + 14, false), payload: data,
    };
  } else if (protocol === "udp") {
    if (view.getUint16(offset + 4, false) !== bytes.length - offset) throw new Error("Invalid UDP length");
    payload = { sourcePort: view.getUint16(offset, false), destinationPort: view.getUint16(offset + 2, false), payload: data };
  } else {
    const typeNames: Record<number, IcmpMessage["type"]> = {
      0: "echo-reply", 3: "destination-unreachable", 8: "echo-request", 11: "time-exceeded",
    };
    const type = typeNames[view.getUint8(offset)];
    if (!type) throw new Error("Unsupported ICMP type");
    const code = view.getUint8(offset + 1);
    const data = decoder.decode(bytes.subarray(offset + 8));
    payload = type === "destination-unreachable" && code === 4
      ? { type, code, nextHopMtu: view.getUint16(offset + 6, false), data }
      : {
          type, code,
          identifier: view.getUint16(offset + 4, false), sequence: view.getUint16(offset + 6, false),
          data,
        };
  }
  const dontFragment = (view.getUint16(6, false) & 0x4000) !== 0;
  return createIpv4Packet({
    sourceIp, destinationIp, ttl, identification, protocol, payload,
    ...(dontFragment ? { dontFragment: true } : {}),
  });
}

function internetChecksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let offset = 0; offset < bytes.length; offset += 2) {
    sum += (bytes[offset]! << 8) | (bytes[offset + 1] ?? 0);
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  while (sum >>> 16) sum = (sum & 0xffff) + (sum >>> 16);
  return (~sum) & 0xffff;
}

function writeIpv4(view: DataView, offset: number, address: string): void {
  address.split(".").forEach((part, index) => view.setUint8(offset + index, Number(part)));
}

function readIpv4(view: DataView, offset: number): string {
  return [0, 1, 2, 3].map((index) => view.getUint8(offset + index)).join(".");
}
