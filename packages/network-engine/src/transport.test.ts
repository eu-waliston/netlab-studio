import { describe, expect, it } from "vitest";
import { TransportCore } from "./transport.js";

describe("TransportCore", () => {
  it("opens a deterministic TCP connection and delivers application data", () => {
    const transport = new TransportCore();
    const received: string[] = [];
    transport.listenTcp("10.0.0.2", 443, (payload) => received.push(payload));
    const connection = transport.connectTcp("10.0.0.1", "10.0.0.2", 443, 51000);
    expect(connection.state).toBe("established");
    expect(transport.sendTcp(connection.id, "hello").delivered).toBe(true);
    expect(received).toEqual(["hello"]);
    expect(transport.closeTcp(connection.id).state).toBe("closed");
  });
  it("refuses TCP connections without a listener", () => {
    const transport = new TransportCore();
    expect(() => transport.connectTcp("10.0.0.1", "10.0.0.2", 80)).toThrow(/connection refused/i);
  });
  it("delivers UDP datagrams to the matching service", () => {
    const transport = new TransportCore();
    const received: string[] = [];
    transport.listenUdp("10.0.0.2", 53, (payload) => received.push(payload));
    expect(transport.sendUdp("10.0.0.1", "10.0.0.2", 53, "dns-query", 53000).reason).toBe("delivered");
    expect(received).toEqual(["dns-query"]);
  });
  it("reports UDP port unreachable and rejects duplicate listeners", () => {
    const transport = new TransportCore();
    expect(transport.sendUdp("10.0.0.1", "10.0.0.2", 9999, "data").reason).toBe("port-unreachable");
    transport.listenUdp("10.0.0.2", 53, () => undefined);
    expect(() => transport.listenUdp("10.0.0.2", 53, () => undefined)).toThrow(/already listening/i);
  });
});
