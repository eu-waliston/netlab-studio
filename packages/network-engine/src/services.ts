export type DnsRecordType = "A" | "AAAA" | "CNAME";

export interface DnsRecord {
  name: string;
  type: DnsRecordType;
  value: string;
  ttl: number;
}

export type DnsLookupResult =
  | { status: "resolved"; records: DnsRecord[] }
  | { status: "nxdomain"; records: [] };

export class DnsServer {
  private readonly records = new Map<string, DnsRecord>();

  addRecord(record: DnsRecord): void {
    const name = normalizeDnsName(record.name);
    if (!Number.isInteger(record.ttl) || record.ttl < 0 || record.ttl > 0xffffffff) {
      throw new RangeError("DNS TTL must be an unsigned 32-bit integer");
    }
    if (record.type === "A" && !isIpv4(record.value)) throw new Error("Invalid IPv4 address in A record");
    if (record.type === "AAAA" && !isIpv6(record.value)) throw new Error("Invalid IPv6 address in AAAA record");
    const value = record.type === "CNAME" ? normalizeDnsName(record.value) : record.value;
    const key = recordKey(name, record.type);
    if (this.records.has(key)) throw new Error(`DNS record ${name} ${record.type} already exists`);
    this.records.set(key, { name, type: record.type, value, ttl: record.ttl });
  }

  removeRecord(name: string, type: DnsRecordType): boolean {
    return this.records.delete(recordKey(normalizeDnsName(name), type));
  }

  resolve(name: string, type: DnsRecordType): DnsLookupResult {
    const normalized = normalizeDnsName(name);
    const record = this.records.get(recordKey(normalized, type));
    if (record) return { status: "resolved", records: [{ ...record }] };

    if (type !== "CNAME") {
      const alias = this.records.get(recordKey(normalized, "CNAME"));
      if (alias) {
        const target = this.records.get(recordKey(alias.value, type));
        if (target) return { status: "resolved", records: [{ ...alias }, { ...target }] };
      }
    }
    return { status: "nxdomain", records: [] };
  }

  listRecords(): DnsRecord[] {
    return [...this.records.values()].map((record) => ({ ...record }));
  }
}

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface HttpRequest {
  method: HttpMethod;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface HttpResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

export class HttpService {
  private readonly routes = new Map<string, HttpResponse>();

  register(method: HttpMethod, path: string, response: HttpResponse): void {
    validatePath(path);
    if (!Number.isInteger(response.statusCode) || response.statusCode < 100 || response.statusCode > 599) {
      throw new RangeError("HTTP status code must be between 100 and 599");
    }
    const key = routeKey(method, path);
    if (this.routes.has(key)) throw new Error(`HTTP route ${method} ${path} already exists`);
    this.routes.set(key, { ...response, headers: { ...response.headers } });
  }

  unregister(method: HttpMethod, path: string): boolean {
    validatePath(path);
    return this.routes.delete(routeKey(method, path));
  }

  handle(request: HttpRequest): HttpResponse {
    validatePath(request.path);
    const response = this.routes.get(routeKey(request.method, request.path));
    if (!response) {
      return { statusCode: 404, headers: { "content-type": "text/plain" }, body: "Not Found" };
    }
    return { ...response, headers: { ...response.headers } };
  }
}

function normalizeDnsName(name: string): string {
  const normalized = name.trim().replace(/\.$/, "").toLowerCase();
  if (!normalized || normalized.length > 253 || normalized.split(".").some((part) =>
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part),
  )) throw new Error("Invalid DNS name");
  return normalized;
}

function recordKey(name: string, type: DnsRecordType): string {
  return `${name}| ${type}`;
}

function isIpv4(value: string): boolean {
  const parts = value.split(".");
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function isIpv6(value: string): boolean {
  return value.includes(":") && /^[0-9a-f:]+$/i.test(value) && value.split("::").length <= 2;
}

function routeKey(method: HttpMethod, path: string): string {
  return `${method} ${path}`;
}

function validatePath(path: string): void {
  if (!path.startsWith("/") || path.includes("?") || path.includes("#")) {
    throw new Error("HTTP route path must be an absolute path without query or fragment");
  }
}
