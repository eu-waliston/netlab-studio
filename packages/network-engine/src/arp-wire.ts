export interface ArpPacket {
  operation: "request" | "reply";
  senderMac: string;
  senderIp: string;
  targetMac: string;
  targetIp: string;
}

/** RFC 826 Ethernet/IPv4 ARP packet (28 bytes). */
export function serializeArpPacket(packet: ArpPacket): Uint8Array {
  validateMac(packet.senderMac); validateMac(packet.targetMac);
  validateIp(packet.senderIp); validateIp(packet.targetIp);
  const bytes = new Uint8Array(28);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 1, false);       // Ethernet
  view.setUint16(2, 0x0800, false);  // IPv4
  view.setUint8(4, 6);
  view.setUint8(5, 4);
  view.setUint16(6, packet.operation === "request" ? 1 : 2, false);
  writeMac(view, 8, packet.senderMac);
  writeIp(view, 14, packet.senderIp);
  writeMac(view, 18, packet.targetMac);
  writeIp(view, 24, packet.targetIp);
  return bytes;
}

export function readArpPacket(bytes: Uint8Array): ArpPacket {
  if (bytes.length !== 28) throw new Error("ARP Ethernet/IPv4 packet must be exactly 28 bytes");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0, false) !== 1 || view.getUint16(2, false) !== 0x0800 || view.getUint8(4) !== 6 || view.getUint8(5) !== 4) {
    throw new Error("Unsupported ARP hardware or protocol format");
  }
  const operation = view.getUint16(6, false);
  if (operation !== 1 && operation !== 2) throw new Error("Unsupported ARP operation");
  const packet: ArpPacket = {
    operation: operation === 1 ? "request" : "reply",
    senderMac: readMac(view, 8), senderIp: readIp(view, 14),
    targetMac: readMac(view, 18), targetIp: readIp(view, 24),
  };
  validateMac(packet.senderMac); validateMac(packet.targetMac);
  return packet;
}
function validateMac(value: string): void {
  if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(value)) throw new Error("Invalid ARP MAC address");
}
function validateIp(value: string): void {
  const parts = value.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) throw new Error("Invalid ARP IPv4 address");
}
function writeMac(view: DataView, offset: number, value: string): void {
  value.split(":").forEach((part, index) => view.setUint8(offset + index, Number.parseInt(part, 16)));
}
function readMac(view: DataView, offset: number): string {
  return Array.from({ length: 6 }, (_, index) => view.getUint8(offset + index).toString(16).padStart(2, "0")).join(":");
}
function writeIp(view: DataView, offset: number, value: string): void {
  value.split(".").forEach((part, index) => view.setUint8(offset + index, Number(part)));
}
function readIp(view: DataView, offset: number): string {
  return Array.from({ length: 4 }, (_, index) => view.getUint8(offset + index)).join(".");
}
