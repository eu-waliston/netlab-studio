import type { EthernetFrame } from "./types.js";

export const ETHERTYPE_IPV4 = 0x0800;
export const ETHERTYPE_ARP = 0x0806;
const VLAN_TPID = 0x8100;

export interface SerializedEthernetFrame {
  frame: EthernetFrame;
  etherType: number;
  payload: Uint8Array;
}

/** Encodes Ethernet II frames, optionally using one 802.1Q VLAN tag. */
export function serializeEthernetFrame(frame: EthernetFrame, etherType: number, payload: Uint8Array): Uint8Array {
  validateMac(frame.sourceMac);
  validateMac(frame.destinationMac);
  if (!Number.isInteger(etherType) || etherType < 0x0600 || etherType > 0xffff) throw new RangeError("Invalid Ethernet EtherType");
  if (frame.vlanId !== undefined && (!Number.isInteger(frame.vlanId) || frame.vlanId < 1 || frame.vlanId > 4094)) {
    throw new RangeError("VLAN ID must be between 1 and 4094");
  }
  const tagged = frame.vlanId !== undefined;
  const bytes = new Uint8Array((tagged ? 18 : 14) + payload.length);
  const view = new DataView(bytes.buffer);
  writeMac(view, 0, frame.destinationMac);
  writeMac(view, 6, frame.sourceMac);
  if (tagged) {
    view.setUint16(12, VLAN_TPID, false);
    view.setUint16(14, frame.vlanId!, false);
    view.setUint16(16, etherType, false);
  } else view.setUint16(12, etherType, false);
  bytes.set(payload, tagged ? 18 : 14);
  return bytes;
}

export function readEthernetFrame(bytes: Uint8Array): SerializedEthernetFrame {
  if (bytes.length < 14) throw new Error("Ethernet frame is shorter than its header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const destinationMac = readMac(view, 0);
  const sourceMac = readMac(view, 6);
  let etherType = view.getUint16(12, false);
  let vlanId: number | undefined;
  let offset = 14;
  if (etherType === VLAN_TPID) {
    if (bytes.length < 18) throw new Error("Truncated 802.1Q Ethernet frame");
    vlanId = view.getUint16(14, false) & 0x0fff;
    if (vlanId === 0 || vlanId === 4095) throw new Error("Reserved VLAN ID");
    etherType = view.getUint16(16, false);
    offset = 18;
  }
  if (etherType < 0x0600) throw new Error("IEEE 802.3 length frames are not supported");
  return { frame: { sourceMac, destinationMac, ...(vlanId === undefined ? {} : { vlanId }) }, etherType, payload: bytes.slice(offset) };
}

function validateMac(mac: string): void {
  if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac)) throw new Error("Invalid MAC address");
}
function writeMac(view: DataView, offset: number, mac: string): void {
  mac.split(":").forEach((part, index) => view.setUint8(offset + index, Number.parseInt(part, 16)));
}
function readMac(view: DataView, offset: number): string {
  return Array.from({ length: 6 }, (_, index) => view.getUint8(offset + index).toString(16).padStart(2, "0")).join(":");
}
