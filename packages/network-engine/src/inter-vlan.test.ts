import { describe, expect, it } from "vitest";
import { NetworkTopology, RouterCore, SwitchCore, VirtualPc } from "./index.js";

describe("Inter-VLAN packet forwarding", () => {
  function createInterVlanLab() {
    const topology = new NetworkTopology();
    const sw = new SwitchCore("sw-core", 4);
    sw.createVlan(10, "USERS");
    sw.createVlan(20, "SERVERS");
    sw.configureAccessPort("GigabitEthernet0/1", 10);
    sw.configureAccessPort("GigabitEthernet0/2", 20);
    sw.configureTrunkPort("GigabitEthernet0/3", [10, 20]);

    const pc1 = new VirtualPc("pc-users", "02:00:00:00:10:10");
    pc1.configureIpv4({ ipAddress: "192.168.10.10", subnetMask: "255.255.255.0", defaultGateway: "192.168.10.1" });
    const pc2 = new VirtualPc("pc-server", "02:00:00:00:20:20");
    pc2.configureIpv4({ ipAddress: "192.168.20.20", subnetMask: "255.255.255.0", defaultGateway: "192.168.20.1" });

    const router = new RouterCore("r1", "R1");
    router.addInterface({ name: "G0/0.10", ipAddress: "192.168.10.1", subnetMask: "255.255.255.0", vlanId: 10, macAddress: "02:00:00:00:10:01" });
    router.addInterface({ name: "G0/0.20", ipAddress: "192.168.20.1", subnetMask: "255.255.255.0", vlanId: 20, macAddress: "02:00:00:00:20:01" });

    topology.addSwitch(sw);
    topology.addDevice(pc1);
    topology.addDevice(pc2);
    topology.addRouter(router);
    topology.connect(pc1.id, sw.id, "GigabitEthernet0/1");
    topology.connect(pc2.id, sw.id, "GigabitEthernet0/2");
    topology.connectRouter(router.id, sw.id, "GigabitEthernet0/3", "G0/0.10");
    topology.connectRouter(router.id, sw.id, "GigabitEthernet0/3", "G0/0.20");
    return { topology, sw, router, pc1, pc2 };
  }

  it("forwards an ICMP exchange between two VLANs through the router", () => {
    const { topology, pc1, pc2 } = createInterVlanLab();
    const result = topology.ping(pc1.id, "192.168.20.20");
    expect(result).toMatchObject({ reachable: true, reason: "echo-reply", arpResolved: true, echoReplies: 1 });
    expect(pc2.getReceivedFrames().some((frame) => typeof frame.payload === "string" && frame.payload.startsWith("ICMP_ECHO_REQUEST"))).toBe(true);
    expect(pc1.getReceivedFrames().some((frame) => typeof frame.payload === "string" && frame.payload.startsWith("ICMP_ECHO_REPLY"))).toBe(true);
    expect(pc1.resolveArp("192.168.10.1")).toBe("02:00:00:00:10:01");
  });

  it("fails when the router egress interface is down", () => {
    const { topology, router, pc1 } = createInterVlanLab();
    topology.setRouterInterfaceStatus(router.id, "G0/0.20", "down");
    expect(topology.ping(pc1.id, "192.168.20.20")).toMatchObject({ reachable: false, reason: "host-unreachable" });
  });

  it("fails when no connected or static route exists", () => {
    const { topology, router, pc1 } = createInterVlanLab();
    router.setInterfaceStatus("G0/0.20", "down");
    expect(topology.ping(pc1.id, "192.168.20.20")).toMatchObject({ reachable: false, reason: "host-unreachable" });
  });

  it("rejects router connections to a switch port that does not carry the interface VLAN", () => {
    const topology = new NetworkTopology();
    const sw = new SwitchCore("sw", 2);
    sw.createVlan(10, "USERS");
    sw.configureAccessPort("GigabitEthernet0/1", 1);
    const router = new RouterCore("r1");
    router.addInterface({ name: "G0/0.10", ipAddress: "192.168.10.1", subnetMask: "255.255.255.0", vlanId: 10, macAddress: "02:00:00:00:10:01" });
    topology.addSwitch(sw);
    topology.addRouter(router);
    expect(() => topology.connectRouter(router.id, sw.id, "GigabitEthernet0/1", "G0/0.10")).toThrow("does not carry VLAN");
  });
});
