import { describe, expect, it } from "vitest";
import { readEthernetFrame, serializeEthernetFrame, ETHERTYPE_ARP } from "./ethernet-wire.js";
import { readArpPacket, serializeArpPacket } from "./arp-wire.js";

describe("Ethernet II wire format", () => {
  it("round-trips untagged and 802.1Q frames", () => {
    const payload = new Uint8Array([1, 2, 3, 4]);
    const frame = { sourceMac: "02:00:00:00:00:01", destinationMac: "ff:ff:ff:ff:ff:ff" };
    expect(readEthernetFrame(serializeEthernetFrame(frame, ETHERTYPE_ARP, payload))).toEqual({ frame, etherType: ETHERTYPE_ARP, payload });
    const tagged = { ...frame, vlanId: 120 };
    expect(readEthernetFrame(serializeEthernetFrame(tagged, ETHERTYPE_ARP, payload))).toEqual({ frame: tagged, etherType: ETHERTYPE_ARP, payload });
  });
  it("rejects truncated and invalid frames", () => {
    expect(() => readEthernetFrame(new Uint8Array(10))).toThrow();
    const bytes = serializeEthernetFrame({ sourceMac: "02:00:00:00:00:01", destinationMac: "ff:ff:ff:ff:ff:ff", vlanId: 10 }, ETHERTYPE_ARP, new Uint8Array());
    bytes[14] = 0x0f; bytes[15] = 0xff;
    expect(() => readEthernetFrame(bytes)).toThrow();
  });
});

describe("ARP Ethernet/IPv4 wire format", () => {
  it("round-trips requests and replies using the fixed 28-byte layout", () => {
    const request = { operation: "request" as const, senderMac: "02:00:00:00:00:01", senderIp: "192.0.2.1", targetMac: "00:00:00:00:00:00", targetIp: "192.0.2.2" };
    expect(serializeArpPacket(request)).toHaveLength(28);
    expect(readArpPacket(serializeArpPacket(request))).toEqual(request);
    const reply = { ...request, operation: "reply" as const, senderMac: "02:00:00:00:00:02", targetMac: request.senderMac };
    expect(readArpPacket(serializeArpPacket(reply))).toEqual(reply);
  });
  it("rejects malformed ARP packets", () => {
    expect(() => readArpPacket(new Uint8Array(27))).toThrow();
    const bytes = serializeArpPacket({ operation: "request", senderMac: "02:00:00:00:00:01", senderIp: "192.0.2.1", targetMac: "00:00:00:00:00:00", targetIp: "192.0.2.2" });
    bytes[7] = 3;
    expect(() => readArpPacket(bytes)).toThrow();
  });
});
