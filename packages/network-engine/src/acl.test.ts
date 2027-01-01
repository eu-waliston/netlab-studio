import { describe, expect, it } from "vitest";
import { AccessControlList, RouterCore } from "./index.js";
describe("IPv4 access control lists", () => {
 it("evaluates ordered rules and implicit deny", () => {
  const acl = new AccessControlList("EDGE");
  acl.addRule({ id: "deny-guest", action: "deny", sourceNetwork: "192.168.30.0", sourceMask: "255.255.255.0" });
  acl.addRule({ id: "https", action: "permit", protocol: "tcp", destinationPort: 443 });
  expect(acl.evaluate({ protocol: "tcp", sourceIp: "192.168.30.10", destinationIp: "10.0.0.1", destinationPort: 443 })).toMatchObject({ permitted: false, matchedRuleId: "deny-guest" });
  expect(acl.evaluate({ protocol: "icmp", sourceIp: "192.168.40.10", destinationIp: "10.0.0.1" })).toMatchObject({ permitted: false, reason: "implicit-deny" });
 });
 it("matches destination networks and transport ports", () => {
  const acl = new AccessControlList("WEB");
  acl.addRule({ id: "https", action: "permit", protocol: "tcp", destinationNetwork: "10.10.0.0", destinationMask: "255.255.0.0", destinationPort: 443 });
  expect(acl.evaluate({ protocol: "tcp", sourceIp: "192.168.1.10", destinationIp: "10.10.2.20", destinationPort: 443 }).permitted).toBe(true);
  expect(acl.evaluate({ protocol: "tcp", sourceIp: "192.168.1.10", destinationIp: "10.11.2.20", destinationPort: 443 }).reason).toBe("implicit-deny");
 });
 it("attaches ACL by interface and direction", () => {
  const router = new RouterCore("r1");
  router.addInterface({ name: "g0/0", ipAddress: "192.168.1.1", subnetMask: "255.255.255.0", macAddress: "02:00:00:00:00:01" });
  const acl = new AccessControlList("BLOCK-PING"); acl.addRule({ id: "deny-icmp", action: "deny", protocol: "icmp" });
  router.attachAccessList("g0/0", "inbound", acl);
  const packet = { protocol: "icmp" as const, sourceIp: "192.168.1.10", destinationIp: "8.8.8.8" };
  expect(router.evaluateAccess("g0/0", "inbound", packet).permitted).toBe(false);
  expect(router.evaluateAccess("g0/0", "outbound", packet).permitted).toBe(true);
  expect(router.detachAccessList("g0/0", "inbound")).toBe(true);
  expect(router.evaluateAccess("g0/0", "inbound", packet).permitted).toBe(true);
 });
 it("rejects invalid port matching and non-contiguous masks", () => {
  const acl = new AccessControlList("INVALID");
  expect(() => acl.addRule({ id: "bad", action: "permit", protocol: "icmp", destinationPort: 80 })).toThrow("TCP or UDP");
  expect(() => acl.addRule({ id: "mask", action: "permit", sourceNetwork: "10.0.0.0", sourceMask: "255.0.255.0" })).toThrow();
 });
});
