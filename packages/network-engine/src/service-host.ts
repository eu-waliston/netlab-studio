import { DnsServer, HttpService, type DnsLookupResult, type DnsRecordType, type HttpRequest, type HttpResponse } from "./services.js";
import { TransportCore, type TransportEndpoint } from "./transport.js";
import { createIpv4Packet, type Ipv4Packet } from "./packet.js";

/**
 * Binds the in-memory DNS and HTTP application services to the deterministic
 * host transport model. This models DNS over UDP/53 and HTTP over TCP/80.
 * It does not bypass or claim to traverse NetworkTopology Ethernet links.
 */
export class NetworkServiceHost {
  private readonly dnsResponses = new Map<string, DnsLookupResult>();
  private readonly httpResponses = new Map<string, HttpResponse>();

  constructor(
    readonly ipAddress: string,
    readonly dns: DnsServer,
    readonly http: HttpService,
    readonly transport: TransportCore = new TransportCore(),
  ) {
    this.transport.listenUdp(ipAddress, 53, (payload, source) => {
      const query = parseDnsQuery(payload);
      const response = this.dns.resolve(query.name, query.type);
      this.dnsResponses.set(endpointKey(source), response);
      this.transport.enqueueIpv4Packet(createIpv4Packet({ sourceIp: this.ipAddress, destinationIp: source.ipAddress, ttl: 64, identification: 0, protocol: "udp", payload: { sourcePort: 53, destinationPort: source.port, payload: JSON.stringify(response) } }));
    });
    this.transport.listenTcp(ipAddress, 80, (payload, source) => {
      const request = parseHttpRequest(payload);
      const response = this.http.handle(request);
      this.httpResponses.set(endpointKey(source), response);
      this.transport.enqueueIpv4Packet(createIpv4Packet({ sourceIp: this.ipAddress, destinationIp: source.ipAddress, ttl: 64, identification: 0, protocol: "tcp", payload: { sourcePort: 80, destinationPort: source.port, sequenceNumber: 1, acknowledgementNumber: 1, flags: ["ack", "psh"], windowSize: 65535, payload: JSON.stringify(response) } }));
    });
  }

  takeDnsResponse(sourceIp: string, sourcePort = 53000): DnsLookupResult | undefined {
    const key = endpointKey({ ipAddress: sourceIp, port: sourcePort, protocol: "udp" });
    const response = this.dnsResponses.get(key);
    this.dnsResponses.delete(key);
    return response;
  }

  takeDnsResponsePacket(sourceIp: string, sourcePort = 53000, identification = 0): Ipv4Packet | undefined {
    const response = this.takeDnsResponse(sourceIp, sourcePort);
    if (!response) return undefined;
    return createIpv4Packet({
      sourceIp: this.ipAddress,
      destinationIp: sourceIp,
      ttl: 64,
      identification,
      protocol: "udp",
      payload: {
        sourcePort: 53,
        destinationPort: sourcePort,
        payload: JSON.stringify(response),
      },
    });
  }

  takeHttpResponsePacket(sourceIp: string, sourcePort = 51000, identification = 0): Ipv4Packet | undefined {
    const key = endpointKey({ ipAddress: sourceIp, port: sourcePort, protocol: "tcp" });
    const response = this.httpResponses.get(key);
    this.httpResponses.delete(key);
    if (!response) return undefined;
    return createIpv4Packet({
      sourceIp: this.ipAddress,
      destinationIp: sourceIp,
      ttl: 64,
      identification,
      protocol: "tcp",
      payload: {
        sourcePort: 80,
        destinationPort: sourcePort,
        sequenceNumber: 1,
        acknowledgementNumber: 1,
        flags: ["ack", "psh"],
        windowSize: 65535,
        payload: JSON.stringify(response),
      },
    });
  }

  queryDns(sourceIp: string, name: string, type: DnsRecordType = "A"): DnsLookupResult {
    const sourcePort = 53000;
    const source: TransportEndpoint = { ipAddress: sourceIp, port: sourcePort, protocol: "udp" };
    const key = endpointKey(source);
    this.dnsResponses.delete(key);
    const result = this.transport.sendUdp(sourceIp, this.ipAddress, 53, JSON.stringify({ name, type }), sourcePort);
    this.transport.drainOutgoingPackets();
    if (!result.delivered) throw new Error(`DNS request failed: ${result.reason}`);
    const response = this.dnsResponses.get(key);
    this.dnsResponses.delete(key);
    if (!response) throw new Error("DNS server did not produce a response");
    return response;
  }

  requestHttp(sourceIp: string, request: HttpRequest, sourcePort = 51000): HttpResponse {
    const connection = this.transport.connectTcp(sourceIp, this.ipAddress, 80, sourcePort);
    this.httpResponses.delete(endpointKey(connection.local));
    const sent = this.transport.sendTcp(connection.id, JSON.stringify(request));
    this.transport.drainOutgoingPackets();
    if (!sent.delivered) throw new Error(`HTTP request failed: ${sent.reason}`);
    const response = this.httpResponses.get(endpointKey(connection.local));
    this.httpResponses.delete(endpointKey(connection.local));
    this.transport.closeTcp(connection.id);
    if (!response) throw new Error("HTTP server did not produce a response");
    return response;
  }
}

function endpointKey(endpoint: TransportEndpoint): string {
  return `${endpoint.protocol}|${endpoint.ipAddress}|${endpoint.port}`;
}

function parseDnsQuery(payload: string): { name: string; type: DnsRecordType } {
  const value: unknown = JSON.parse(payload);
  if (!value || typeof value !== "object") throw new Error("Invalid DNS query");
  const query = value as Record<string, unknown>;
  if (typeof query.name !== "string" || !["A", "AAAA", "CNAME"].includes(String(query.type))) {
    throw new Error("Invalid DNS query");
  }
  return { name: query.name, type: query.type as DnsRecordType };
}

function parseHttpRequest(payload: string): HttpRequest {
  const value: unknown = JSON.parse(payload);
  if (!value || typeof value !== "object") throw new Error("Invalid HTTP request");
  const request = value as Record<string, unknown>;
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(String(request.method)) || typeof request.path !== "string") {
    throw new Error("Invalid HTTP request");
  }
  if (request.headers !== undefined && (!request.headers || typeof request.headers !== "object" || Array.isArray(request.headers))) {
    throw new Error("Invalid HTTP headers");
  }
  if (request.body !== undefined && typeof request.body !== "string") throw new Error("Invalid HTTP body");
  return request as unknown as HttpRequest;
}
