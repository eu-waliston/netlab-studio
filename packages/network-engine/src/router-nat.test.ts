import { describe, expect, it } from "vitest";
import { RouterCore } from "./router-core.js";

function createNatRouter() {
  const router = new RouterCore("edge", "Edge");
  router.addInterface({
    name: "GigabitEthernet0/0", ipAddress: "192.168.10.1",
    subnetMask: "255.255.255.0", macAddress: "02:00:00:00:10:01",
  });
  router.addInterface({
    name: "GigabitEthernet0/1", ipAddress: "203.0.113.1",
    subnetMask: "255.255.255.0", macAddress: "02:00:00:00:20:01",
  });
  router.configureNatInterface("GigabitEthernet0/0", "inside");
  router.configureNatInterface("GigabitEthernet0/1", "outside");
  return router;
}

describe("RouterCore NAT integration", () => {
  it("uses the configured outside interface address for PAT", () => {
    const router = createNatRouter();
    const translated = router.translateNatOutbound({
      protocol: "tcp", sourceIp: "192.168.10.20", sourcePort: 51000,
      destinationIp: "198.51.100.20", destinationPort: 443,
    });
    expect(translated).toMatchObject({ sourceIp: "203.0.113.1", sourcePort: 10000, type: "pat" });
    expect(router.getNatTranslations()).toHaveLength(1);
  });

  it("translates inbound replies through the router NAT table", () => {
    const router = createNatRouter();
    const outbound = router.translateNatOutbound({
      protocol: "udp", sourceIp: "192.168.10.20", sourcePort: 53000,
      destinationIp: "198.51.100.53", destinationPort: 53,
    });
    const inbound = router.translateNatInbound({
      protocol: "udp", sourceIp: "198.51.100.53", sourcePort: 53,
      destinationIp: outbound.sourceIp, destinationPort: outbound.sourcePort,
    });
    expect(inbound).toMatchObject({ destinationIp: "192.168.10.20", destinationPort: 53000, type: "pat" });
  });

  it("supports static NAT mappings on the router", () => {
    const router = createNatRouter();
    router.addStaticNatMapping("192.168.10.50", "203.0.113.50");
    expect(router.translateNatOutbound({
      protocol: "tcp", sourceIp: "192.168.10.50", sourcePort: 8080,
      destinationIp: "198.51.100.20", destinationPort: 443,
    })).toMatchObject({ sourceIp: "203.0.113.50", type: "static" });
    expect(router.translateNatInbound({
      protocol: "tcp", sourceIp: "198.51.100.20", sourcePort: 443,
      destinationIp: "203.0.113.50", destinationPort: 8080,
    })).toMatchObject({ destinationIp: "192.168.10.50", type: "static" });
  });

  it("requires inside and outside roles and an operational outside interface", () => {
    const router = createNatRouter();
    router.removeNatInterfaceRole("GigabitEthernet0/0");
    expect(() => router.translateNatOutbound({
      protocol: "tcp", sourceIp: "192.168.10.20", sourcePort: 51000,
      destinationIp: "198.51.100.20", destinationPort: 443,
    })).toThrow("inside");
    router.configureNatInterface("GigabitEthernet0/0", "inside");
    router.setInterfaceStatus("GigabitEthernet0/1", "down");
    expect(() => router.translateNatOutbound({
      protocol: "tcp", sourceIp: "192.168.10.20", sourcePort: 51000,
      destinationIp: "198.51.100.20", destinationPort: 443,
    })).toThrow("outside interface is down");
  });

  it("rejects configuring multiple outside interfaces", () => {
    const router = createNatRouter();
    router.addInterface({
      name: "GigabitEthernet0/2", ipAddress: "203.0.114.1",
      subnetMask: "255.255.255.0", macAddress: "02:00:00:00:30:01",
    });
    expect(() => router.configureNatInterface("GigabitEthernet0/2", "outside")).toThrow("Only one");
  });
});
