import { describe, expect, it } from "vitest";
import { RouterCore } from "./router-core.js";
import { RouterCli } from "./router-cli.js";

function createRouter() {
  const router = new RouterCore("r1", "R1");
  router.addInterface({
    name: "GigabitEthernet0/0", ipAddress: "192.168.10.1",
    subnetMask: "255.255.255.0", macAddress: "02:00:00:00:10:01",
  });
  router.addInterface({
    name: "GigabitEthernet0/1", ipAddress: "203.0.113.1",
    subnetMask: "255.255.255.0", macAddress: "02:00:00:00:20:01",
  });
  return router;
}

describe("RouterCli", () => {
  it("configures interface addresses and administrative state on RouterCore", () => {
    const router = createRouter();
    const cli = new RouterCli(router);
    cli.execute("enable");
    cli.execute("configure terminal");
    cli.execute("interface GigabitEthernet0/0");
    cli.execute("ip address 192.168.11.1 255.255.255.0");
    cli.execute("shutdown");
    expect(router.getInterfaces()[0]).toMatchObject({
      ipAddress: "192.168.11.1", networkAddress: "192.168.11.0", status: "down",
    });
    cli.execute("no shutdown");
    expect(router.getInterfaces()[0]?.status).toBe("up");
  });

  it("adds and displays static routes", () => {
    const router = createRouter();
    const cli = new RouterCli(router);
    cli.execute("enable");
    cli.execute("configure terminal");
    cli.execute("ip route 10.20.0.0 255.255.0.0 192.168.10.254 GigabitEthernet0/0");
    cli.execute("end");
    expect(router.route("10.20.1.8")).toMatchObject({
      reachable: true, egressInterface: "GigabitEthernet0/0", nextHopIp: "192.168.10.254",
    });
    expect(cli.execute("show ip route").output).toContain("10.20.0.0/16");
  });

  it("creates and attaches ACLs and configures NAT roles/mappings", () => {
    const router = createRouter();
    const cli = new RouterCli(router);
    cli.execute("enable");
    cli.execute("configure terminal");
    cli.execute("ip access-list extended BLOCK-ICMP");
    cli.execute("deny icmp any");
    cli.execute("permit ip any");
    cli.execute("exit");
    cli.execute("interface GigabitEthernet0/0");
    cli.execute("ip access-group BLOCK-ICMP in");
    cli.execute("ip nat inside");
    cli.execute("exit");
    cli.execute("interface GigabitEthernet0/1");
    cli.execute("ip nat outside");
    cli.execute("exit");
    cli.execute("ip nat static 192.168.10.10 203.0.113.10");
    cli.execute("end");

    expect(router.getNatInterfaceRoles()).toEqual([
      { interfaceName: "GigabitEthernet0/0", role: "inside" },
      { interfaceName: "GigabitEthernet0/1", role: "outside" },
    ]);
    expect(router.getStaticNatMappings()).toEqual([
      { insideLocalIp: "192.168.10.10", insideGlobalIp: "203.0.113.10" },
    ]);
    expect(cli.execute("show access-lists").output).toContain("BLOCK-ICMP");
    expect(cli.execute("show running-config").output).toContain("ip nat inside");
  });

  it("rejects invalid interfaces and unavailable ACLs without throwing", () => {
    const cli = new RouterCli(createRouter());
    cli.execute("enable");
    cli.execute("configure terminal");
    expect(cli.execute("interface Serial0/0").output).toContain("Invalid interface");
    cli.execute("interface GigabitEthernet0/0");
    expect(cli.execute("ip access-group MISSING in").output).toContain("not found");
  });
});
