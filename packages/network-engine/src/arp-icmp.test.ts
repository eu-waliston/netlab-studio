import { describe, expect, it } from "vitest";
import { NetworkTopology, SwitchCore, VirtualPc, readArpPacket } from "./index.js";

function createLab() {
  const topology = new NetworkTopology();
  const sw = new SwitchCore("sw-1", 4);
  const pc1 = new VirtualPc("pc-1", "02:00:00:00:00:01", "192.168.10.10");
  const pc2 = new VirtualPc("pc-2", "02:00:00:00:00:02", "192.168.10.20");
  topology.addSwitch(sw);
  topology.addDevice(pc1);
  topology.addDevice(pc2);
  topology.connect("pc-1", "sw-1", "GigabitEthernet0/1");
  topology.connect("pc-2", "sw-1", "GigabitEthernet0/2");
  return { topology, pc1, pc2 };
}

describe("ARP and ICMP", () => {
  it("resolves a destination MAC with ARP and completes an ICMP echo exchange", () => {
    const { topology, pc1, pc2 } = createLab();
    const result = topology.ping("pc-1", "192.168.10.20");
    expect(result).toEqual({
      reachable: true,
      destinationIp: "192.168.10.20",
      reason: "echo-reply",
      arpResolved: true,
      echoReplies: 1,
    });
    expect(pc1.resolveArp("192.168.10.20")).toBe(pc2.networkInterface.macAddress);
    expect(pc2.resolveArp("192.168.10.10")).toBe(pc1.networkInterface.macAddress);
    expect(readArpPacket(pc2.getReceivedFrames()[0]?.payload as Uint8Array)).toMatchObject({ operation: "request", senderIp: "192.168.10.10", targetIp: "192.168.10.20" });
    expect(pc2.getReceivedFrames().some((frame) => typeof frame.payload === "string" && frame.payload.startsWith("ICMP_ECHO_REQUEST"))).toBe(true);
    expect(pc1.getReceivedFrames().some((frame) => typeof frame.payload === "string" && frame.payload.startsWith("ICMP_ECHO_REPLY"))).toBe(true);
  });

  it("reuses the ARP cache on subsequent pings", () => {
    const { topology, pc1 } = createLab();
    topology.ping("pc-1", "192.168.10.20");
    const result = topology.ping("pc-1", "192.168.10.20");
    expect(result.reachable).toBe(true);
    expect(result.arpResolved).toBe(true);
    expect(pc1.resolveArp("192.168.10.20")).toBe("02:00:00:00:00:02");
  });

  it("reports an unreachable host when the destination IP is unknown", () => {
    const { topology } = createLab();
    expect(topology.ping("pc-1", "192.168.10.99")).toMatchObject({
      reachable: false,
      reason: "host-unreachable",
      echoReplies: 0,
    });
  });

  it("fails when a host is disconnected", () => {
    const { topology } = createLab();
    topology.setLinkStatus("link-2", "down");
    expect(topology.ping("pc-1", "192.168.10.20")).toMatchObject({
      reachable: false,
      reason: "host-unreachable",
      arpResolved: false,
    });
  });

  it("rejects invalid IPv4 addresses", () => {
    expect(() => new VirtualPc("bad-ip", "02:00:00:00:00:03", "999.1.1.1")).toThrow("Invalid IPv4");
    const { topology } = createLab();
    expect(() => topology.ping("pc-1", "not-an-ip")).toThrow("Invalid destination IPv4");
  });
});
