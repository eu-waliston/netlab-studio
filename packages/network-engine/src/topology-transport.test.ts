import { describe, expect, it } from "vitest";
import { DnsServer, HttpService, NetworkServiceHost, NetworkTopology, RouterCore, SwitchCore, VirtualPc, createIpv4Packet } from "./index.js";

describe("NetworkTopology UDP transport bridge", () => {
  it("delivers a DNS UDP query to a service host across routed VLANs", () => {
    const topology = new NetworkTopology();
    const sw = new SwitchCore("sw", 3);
    sw.createVlan(10, "CLIENTS");
    sw.createVlan(20, "SERVERS");
    sw.configureAccessPort("GigabitEthernet0/1", 10);
    sw.configureAccessPort("GigabitEthernet0/2", 20);
    sw.configureTrunkPort("GigabitEthernet0/3", [10, 20]);
    const client = new VirtualPc("client", "02:00:00:00:10:10");
    client.configureIpv4({ ipAddress: "192.168.10.10", subnetMask: "255.255.255.0", defaultGateway: "192.168.10.1" });
    const server = new VirtualPc("dns", "02:00:00:00:20:20");
    server.configureIpv4({ ipAddress: "192.168.20.53", subnetMask: "255.255.255.0", defaultGateway: "192.168.20.1" });
    const router = new RouterCore("r1", "R1");
    router.addInterface({ name: "G0/0.10", ipAddress: "192.168.10.1", subnetMask: "255.255.255.0", vlanId: 10, macAddress: "02:00:00:00:10:01" });
    router.addInterface({ name: "G0/0.20", ipAddress: "192.168.20.1", subnetMask: "255.255.255.0", vlanId: 20, macAddress: "02:00:00:00:20:01" });
    topology.addSwitch(sw);
    topology.addDevice(client);
    topology.addDevice(server);
    topology.addRouter(router);
    topology.connect(client.id, sw.id, "GigabitEthernet0/1");
    topology.connect(server.id, sw.id, "GigabitEthernet0/2");
    topology.connectRouter(router.id, sw.id, "GigabitEthernet0/3", "G0/0.10");
    topology.connectRouter(router.id, sw.id, "GigabitEthernet0/3", "G0/0.20");
    const dns = new DnsServer();
    dns.addRecord({ name: "portal.lab.test", type: "A", value: "192.168.20.80", ttl: 120 });
    const services = new NetworkServiceHost("192.168.20.53", dns, new HttpService());
    topology.attachTransportHost(server.id, services.transport);
    const packet = createIpv4Packet({
      sourceIp: "192.168.10.10", destinationIp: "192.168.20.53", ttl: 64, identification: 90, protocol: "udp",
      payload: { sourcePort: 53000, destinationPort: 53, payload: JSON.stringify({ name: "portal.lab.test", type: "A" }) },
    });
    const result = topology.forwardIpv4Packet("r1", "G0/0.10", packet);
    expect(result.deliveredTo).toEqual([server.id]);
    expect(result.transport).toMatchObject({ delivered: true, protocol: "udp", reason: "delivered" });
    const responsePacket = services.takeDnsResponsePacket("192.168.10.10", 53000, 91);
    expect(responsePacket).toMatchObject({
      sourceIp: "192.168.20.53",
      destinationIp: "192.168.10.10",
      protocol: "udp",
      payload: { sourcePort: 53, destinationPort: 53000 },
    });

    const response = topology.forwardIpv4Packet("r1", "G0/0.20", responsePacket!);
    expect(response.forwarding).toMatchObject({ forwarded: true, reason: "forwarded", egressInterface: "G0/0.10" });
    expect(response.deliveredTo).toEqual([client.id]);
    expect(client.getReceivedFrames().at(-1)?.payload).toMatchObject({
      protocol: "udp",
      sourceIp: "192.168.20.53",
      destinationIp: "192.168.10.10",
      payload: { sourcePort: 53, destinationPort: 53000 },
    });
    expect(JSON.parse((client.getReceivedFrames().at(-1)?.payload as { payload: { payload: string } }).payload.payload)).toEqual({
      status: "resolved",
      records: [{ name: "portal.lab.test", type: "A", value: "192.168.20.80", ttl: 120 }],
    });
  });


  it("routes an HTTP TCP request and its response across routed VLANs", () => {
    const topology = new NetworkTopology();
    const sw = new SwitchCore("http-sw", 3);
    sw.createVlan(10, "CLIENTS");
    sw.createVlan(20, "SERVERS");
    sw.configureAccessPort("GigabitEthernet0/1", 10);
    sw.configureAccessPort("GigabitEthernet0/2", 20);
    sw.configureTrunkPort("GigabitEthernet0/3", [10, 20]);

    const client = new VirtualPc("http-client", "02:00:00:00:10:11");
    client.configureIpv4({ ipAddress: "192.168.10.11", subnetMask: "255.255.255.0", defaultGateway: "192.168.10.1" });
    const server = new VirtualPc("http-server", "02:00:00:00:20:21");
    server.configureIpv4({ ipAddress: "192.168.20.80", subnetMask: "255.255.255.0", defaultGateway: "192.168.20.1" });

    const router = new RouterCore("http-r1", "HTTP-R1");
    router.addInterface({ name: "G0/0.10", ipAddress: "192.168.10.1", subnetMask: "255.255.255.0", vlanId: 10, macAddress: "02:00:00:00:10:01" });
    router.addInterface({ name: "G0/0.20", ipAddress: "192.168.20.1", subnetMask: "255.255.255.0", vlanId: 20, macAddress: "02:00:00:00:20:01" });

    topology.addSwitch(sw);
    topology.addDevice(client);
    topology.addDevice(server);
    topology.addRouter(router);
    topology.connect(client.id, sw.id, "GigabitEthernet0/1");
    topology.connect(server.id, sw.id, "GigabitEthernet0/2");
    topology.connectRouter(router.id, sw.id, "GigabitEthernet0/3", "G0/0.10");
    topology.connectRouter(router.id, sw.id, "GigabitEthernet0/3", "G0/0.20");

    const http = new HttpService();
    http.register("GET", "/status", {
      statusCode: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "online" }),
    });
    const services = new NetworkServiceHost("192.168.20.80", new DnsServer(), http);
    topology.attachTransportHost(server.id, services.transport);

    const received: string[] = [];
    const clientTransport = new (services.transport.constructor as typeof import("./transport.js").TransportCore)();
    clientTransport.listenTcp("192.168.20.80", 80, () => undefined);
    const connection = clientTransport.connectTcp("192.168.10.11", "192.168.20.80", 80, 51001);
    clientTransport.closeListener({ ipAddress: "192.168.20.80", port: 80, protocol: "tcp" });
    clientTransport.listenTcp("192.168.10.11", 51001, (payload) => received.push(payload));
    topology.attachTransportHost(client.id, clientTransport);

    const request = createIpv4Packet({
      sourceIp: "192.168.10.11",
      destinationIp: "192.168.20.80",
      ttl: 64,
      identification: 100,
      protocol: "tcp",
      payload: {
        sourcePort: 51001,
        destinationPort: 80,
        sequenceNumber: 1,
        acknowledgementNumber: 1,
        flags: ["ack", "psh"],
        windowSize: 65535,
        payload: JSON.stringify({ method: "GET", path: "/status" }),
      },
    });
    const deliveredRequest = topology.forwardIpv4Packet("http-r1", "G0/0.10", request);
    expect(deliveredRequest.transport).toMatchObject({ delivered: true, protocol: "tcp" });

    const responsePacket = services.takeHttpResponsePacket("192.168.10.11", 51001, 101);
    expect(responsePacket).toBeDefined();
    const deliveredResponse = topology.forwardIpv4Packet("http-r1", "G0/0.20", responsePacket!);
    expect(deliveredResponse.transport).toMatchObject({ delivered: true, protocol: "tcp" });
    expect(deliveredResponse.deliveredTo).toEqual([client.id]);
    expect(JSON.parse(received[0]!)).toEqual({
      statusCode: 200,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "online" }),
    });
    clientTransport.closeTcp(connection.id);
  });

  it("does not dispatch UDP to a host without an attached transport", () => {
    const topology = new NetworkTopology();
    expect(() => topology.attachTransportHost("missing", {} as never)).toThrow(/does not exist/i);
  });
});
