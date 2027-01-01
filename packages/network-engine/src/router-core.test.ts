import { describe, expect, it } from "vitest";
import { RouterCore } from "./index.js";

function createRouter() {
  const router = new RouterCore("r1", "R1");
  router.addInterface({
    name: "GigabitEthernet0/0.10", ipAddress: "192.168.10.1",
    subnetMask: "255.255.255.0", vlanId: 10, macAddress: "02:00:00:00:10:01",
  });
  router.addInterface({
    name: "GigabitEthernet0/0.20", ipAddress: "192.168.20.1",
    subnetMask: "255.255.255.0", vlanId: 20, macAddress: "02:00:00:00:20:01",
  });
  return router;
}

describe("RouterCore", () => {
  it("routes between directly connected VLAN subnets", () => {
    const router = createRouter();
    expect(router.route("192.168.10.55")).toMatchObject({
      reachable: true, egressInterface: "GigabitEthernet0/0.10",
      vlanId: 10, nextHopIp: "192.168.10.55", reason: "connected",
    });
    expect(router.route("192.168.20.55")).toMatchObject({
      reachable: true, egressInterface: "GigabitEthernet0/0.20",
      vlanId: 20, reason: "connected",
    });
  });

  it("uses longest-prefix match for static routes", () => {
    const router = createRouter();
    router.addStaticRoute({
      networkAddress: "10.0.0.0", subnetMask: "255.0.0.0",
      nextHop: "192.168.10.254", interfaceName: "GigabitEthernet0/0.10",
    });
    router.addStaticRoute({
      networkAddress: "10.20.0.0", subnetMask: "255.255.0.0",
      nextHop: "192.168.20.254", interfaceName: "GigabitEthernet0/0.20",
    });
    expect(router.route("10.20.1.5")).toMatchObject({
      egressInterface: "GigabitEthernet0/0.20", nextHopIp: "192.168.20.254",
      routeSource: "static", reason: "static-route",
    });
    expect(router.route("10.1.2.3").egressInterface).toBe("GigabitEthernet0/0.10");
  });

  it("resolves recursive static next hops to a directly connected interface", () => {
    const router = createRouter();
    router.addStaticRoute({
      networkAddress: "10.0.0.0",
      subnetMask: "255.0.0.0",
      nextHop: "192.168.10.254",
      interfaceName: "GigabitEthernet0/0.10",
    });
    router.addStaticRoute({
      networkAddress: "172.16.0.0",
      subnetMask: "255.255.0.0",
      nextHop: "10.20.30.1",
      interfaceName: "GigabitEthernet0/0.20",
    });

    expect(router.route("172.16.5.10")).toMatchObject({
      reachable: true,
      egressInterface: "GigabitEthernet0/0.10",
      vlanId: 10,
      nextHopIp: "192.168.10.254",
      routeSource: "static",
      reason: "static-route",
    });
  });

  it("reports missing routes and down interfaces", () => {
    const router = createRouter();
    expect(router.route("172.16.1.1")).toMatchObject({ reachable: false, reason: "no-route" });
    router.setInterfaceStatus("GigabitEthernet0/0.10", "down");
    expect(router.route("192.168.10.5")).toMatchObject({ reachable: false, reason: "interface-down" });
  });

  it("validates next-hop reachability and duplicate routes", () => {
    const router = createRouter();
    const route = {
      networkAddress: "10.0.0.0", subnetMask: "255.0.0.0",
      nextHop: "192.168.10.254", interfaceName: "GigabitEthernet0/0.10",
    };
    router.addStaticRoute(route);
    expect(() => router.addStaticRoute(route)).toThrow("already exists");
    expect(() => router.addStaticRoute({ ...route, networkAddress: "11.0.0.0", nextHop: "192.168.99.1" }))
      .toThrow("next hop");
    expect(router.removeStaticRoute("10.0.0.0", "255.0.0.0")).toBe(true);
  });
});
