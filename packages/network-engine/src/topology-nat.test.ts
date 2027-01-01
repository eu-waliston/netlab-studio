import { describe, expect, it } from "vitest";
import { NetworkTopology } from "./device-link.js";
import { RouterCore } from "./router-core.js";
import { SwitchCore } from "./switch-core.js";

function createNatTopology() {
  const topology = new NetworkTopology();
  const sw = new SwitchCore("sw1", 4);
  sw.createVlan(10);
  sw.createVlan(20);
  sw.configureTrunkPort("GigabitEthernet0/1", [10]);
  sw.configureTrunkPort("GigabitEthernet0/2", [20]);
  topology.addSwitch(sw);

  const router = new RouterCore("edge", "Edge");
  router.addInterface({
    name: "GigabitEthernet0/0.10", ipAddress: "192.168.10.1",
    subnetMask: "255.255.255.0", vlanId: 10, macAddress: "02:00:00:00:10:01",
  });
  router.addInterface({
    name: "GigabitEthernet0/1.20", ipAddress: "203.0.113.1",
    subnetMask: "255.255.255.0", vlanId: 20, macAddress: "02:00:00:00:20:01",
  });
  router.configureNatInterface("GigabitEthernet0/0.10", "inside");
  router.configureNatInterface("GigabitEthernet0/1.20", "outside");
  topology.addRouter(router);
  topology.connectRouter("edge", "sw1", "GigabitEthernet0/1", "GigabitEthernet0/0.10");
  topology.connectRouter("edge", "sw1", "GigabitEthernet0/2", "GigabitEthernet0/1.20");
  return { topology, router };
}

describe("NetworkTopology NAT forwarding", () => {
  it("routes outbound traffic and applies PAT at the outside boundary", () => {
    const { topology } = createNatTopology();
    const result = topology.forwardNatPacket("edge", "GigabitEthernet0/0.10", {
      protocol: "tcp", sourceIp: "192.168.10.20", sourcePort: 51000,
      destinationIp: "203.0.113.50", destinationPort: 443,
    });
    expect(result).toMatchObject({
      direction: "outbound",
      ingressInterface: "GigabitEthernet0/0.10",
      egressInterface: "GigabitEthernet0/1.20",
      translatedPacket: { sourceIp: "203.0.113.1", sourcePort: 10000, type: "pat" },
    });
  });

  it("translates inbound PAT replies and routes them back to the inside interface", () => {
    const { topology } = createNatTopology();
    const outbound = topology.forwardNatPacket("edge", "GigabitEthernet0/0.10", {
      protocol: "udp", sourceIp: "192.168.10.20", sourcePort: 53000,
      destinationIp: "203.0.113.50", destinationPort: 53,
    });
    const inbound = topology.forwardNatPacket("edge", "GigabitEthernet0/1.20", {
      protocol: "udp", sourceIp: "203.0.113.50", sourcePort: 53,
      destinationIp: outbound.translatedPacket.sourceIp,
      destinationPort: outbound.translatedPacket.sourcePort,
    });
    expect(inbound).toMatchObject({
      direction: "inbound",
      ingressInterface: "GigabitEthernet0/1.20",
      egressInterface: "GigabitEthernet0/0.10",
      translatedPacket: { destinationIp: "192.168.10.20", destinationPort: 53000, type: "pat" },
    });
  });

  it("rejects a NAT packet when the translated destination has no route", () => {
    const { topology } = createNatTopology();
    expect(() => topology.forwardNatPacket("edge", "GigabitEthernet0/1.20", {
      protocol: "tcp", sourceIp: "198.51.100.10", sourcePort: 443,
      destinationIp: "203.0.113.1", destinationPort: 4444,
    })).toThrow("No matching inbound NAT translation");
  });
});
