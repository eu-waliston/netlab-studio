import { getPrefixLength, isInSameSubnet } from "./ipv4.js";
export type AclAction = "permit" | "deny";
export type AclProtocol = "ip" | "icmp" | "tcp" | "udp";
export type AclDirection = "inbound" | "outbound";
export interface AclRuleConfig { id: string; action: AclAction; protocol?: AclProtocol; sourceNetwork?: string; sourceMask?: string; destinationNetwork?: string; destinationMask?: string; sourcePort?: number; destinationPort?: number; }
export interface AclRule extends AclRuleConfig { protocol: AclProtocol; }
export interface AclPacket { protocol: Exclude<AclProtocol, "ip">; sourceIp: string; destinationIp: string; sourcePort?: number; destinationPort?: number; }
export interface AclDecision { permitted: boolean; matchedRuleId?: string; reason: "matched-permit" | "matched-deny" | "implicit-deny" | "no-acl"; }
export class AccessControlList {
 private readonly rules: AclRule[] = [];
 constructor(readonly name: string) { if (!name.trim()) throw new Error("ACL name cannot be empty"); }
 addRule(config: AclRuleConfig): AclRule {
  if (!config.id.trim()) throw new Error("ACL rule ID cannot be empty");
  if (this.rules.some((rule) => rule.id === config.id)) throw new Error(`ACL rule ${config.id} already exists`);
  if ((config.sourceNetwork === undefined) !== (config.sourceMask === undefined)) throw new Error("Source network and mask must be provided together");
  if ((config.destinationNetwork === undefined) !== (config.destinationMask === undefined)) throw new Error("Destination network and mask must be provided together");
  if (config.sourceNetwork !== undefined) {
   getPrefixLength(config.sourceMask!);
   isInSameSubnet(config.sourceNetwork, config.sourceNetwork, config.sourceMask!);
  }
  if (config.destinationNetwork !== undefined) {
   getPrefixLength(config.destinationMask!);
   isInSameSubnet(config.destinationNetwork, config.destinationNetwork, config.destinationMask!);
  }
  for (const port of [config.sourcePort, config.destinationPort]) if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new RangeError("ACL ports must be integers between 1 and 65535");
  if ((config.sourcePort !== undefined || config.destinationPort !== undefined) && config.protocol !== "tcp" && config.protocol !== "udp") throw new Error("ACL port matching requires TCP or UDP");
  const rule: AclRule = { ...config, protocol: config.protocol ?? "ip" }; this.rules.push(rule); return { ...rule };
 }
 removeRule(id: string): boolean { const i = this.rules.findIndex((rule) => rule.id === id); if (i < 0) return false; this.rules.splice(i, 1); return true; }
 evaluate(packet: AclPacket): AclDecision {
  for (const rule of this.rules) {
   if (rule.protocol !== "ip" && rule.protocol !== packet.protocol) continue;
   if (rule.sourceNetwork !== undefined && !isInSameSubnet(packet.sourceIp, rule.sourceNetwork, rule.sourceMask!)) continue;
   if (rule.destinationNetwork !== undefined && !isInSameSubnet(packet.destinationIp, rule.destinationNetwork, rule.destinationMask!)) continue;
   if (rule.sourcePort !== undefined && rule.sourcePort !== packet.sourcePort) continue;
   if (rule.destinationPort !== undefined && rule.destinationPort !== packet.destinationPort) continue;
   return { permitted: rule.action === "permit", matchedRuleId: rule.id, reason: rule.action === "permit" ? "matched-permit" : "matched-deny" };
  }
  return { permitted: false, reason: "implicit-deny" };
 }
 getRules(): AclRule[] { return this.rules.map((rule) => ({ ...rule })); }
}
