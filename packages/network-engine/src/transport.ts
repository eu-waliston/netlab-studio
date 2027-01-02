import type { Ipv4Packet, TcpSegment, UdpDatagram } from "./packet.js";

export type TcpConnectionState =
  | "syn-sent"
  | "syn-received"
  | "established"
  | "fin-wait"
  | "close-wait"
  | "last-ack"
  | "time-wait"
  | "closed";

export interface TransportEndpoint {
  ipAddress: string;
  port: number;
  protocol: "tcp" | "udp";
}

export interface TransportService {
  endpoint: TransportEndpoint;
  onData: (payload: string, source: TransportEndpoint) => void;
}

export interface TcpConnectionSnapshot {
  id: string;
  local: TransportEndpoint;
  remote: TransportEndpoint;
  state: TcpConnectionState;
  sendNext: number;
  receiveNext: number;
}

export interface TransportResult {
  delivered: boolean;
  protocol: "tcp" | "udp";
  reason: "delivered" | "connection-refused" | "connection-not-established" | "port-unreachable" | "invalid-endpoint";
  source: TransportEndpoint;
  destination: TransportEndpoint;
}

interface TcpConnection extends TcpConnectionSnapshot {
  service: TransportService;
}

function validateEndpoint(endpoint: TransportEndpoint): void {
  const parts = endpoint.ipAddress.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) {
    throw new Error("Invalid transport IPv4 address");
  }
  if (!Number.isInteger(endpoint.port) || endpoint.port < 1 || endpoint.port > 65535) {
    throw new RangeError("Transport port must be between 1 and 65535");
  }
}

function endpointKey(endpoint: TransportEndpoint): string {
  return `${endpoint.protocol}|${endpoint.ipAddress}|${endpoint.port}`;
}

function connectionKey(local: TransportEndpoint, remote: TransportEndpoint): string {
  return `${local.ipAddress}:${local.port}|${remote.ipAddress}:${remote.port}`;
}

/**
 * Deterministic host transport model. It executes service delivery and TCP state
 * transitions over structured packets; it does not serialize wire bytes.
 */
export class TransportCore {
  private readonly tcpListeners = new Map<string, TransportService>();
  private readonly udpListeners = new Map<string, TransportService>();
  private readonly connections = new Map<string, TcpConnection>();
  private nextEphemeralPort = 49152;
  private readonly outgoingPackets: Ipv4Packet[] = [];

  listenTcp(ipAddress: string, port: number, onData: TransportService["onData"]): TransportEndpoint {
    return this.listen("tcp", ipAddress, port, onData);
  }

  listenUdp(ipAddress: string, port: number, onData: TransportService["onData"]): TransportEndpoint {
    return this.listen("udp", ipAddress, port, onData);
  }

  closeListener(endpoint: TransportEndpoint): boolean {
    validateEndpoint(endpoint);
    return (endpoint.protocol === "tcp" ? this.tcpListeners : this.udpListeners).delete(endpointKey(endpoint));
  }

  connectTcp(sourceIp: string, destinationIp: string, destinationPort: number, sourcePort?: number): TcpConnectionSnapshot {
    const local: TransportEndpoint = { ipAddress: sourceIp, port: sourcePort ?? this.allocateEphemeralPort(), protocol: "tcp" };
    const remote: TransportEndpoint = { ipAddress: destinationIp, port: destinationPort, protocol: "tcp" };
    validateEndpoint(local);
    validateEndpoint(remote);
    const service = this.tcpListeners.get(endpointKey(remote));
    if (!service) throw new Error("TCP connection refused: destination port is not listening");

    const id = connectionKey(local, remote);
    if (this.connections.has(id)) throw new Error("TCP connection already exists");
    const connection: TcpConnection = {
      id, local, remote, state: "syn-sent", sendNext: 1, receiveNext: 0, service,
    };
    connection.state = "syn-received";
    connection.receiveNext = 1;
    connection.state = "established";
    this.connections.set(id, connection);
    return this.snapshot(connection);
  }

  sendTcp(connectionId: string, payload: string): TransportResult {
    const connection = this.requireConnection(connectionId);
    const source = connection.local;
    const destination = connection.remote;
    if (connection.state !== "established") {
      return { delivered: false, protocol: "tcp", reason: "connection-not-established", source, destination };
    }
    connection.service.onData(payload, source);
    connection.sendNext += payload.length || 1;
    connection.receiveNext += payload.length || 1;
    return { delivered: true, protocol: "tcp", reason: "delivered", source, destination };
  }

  closeTcp(connectionId: string): TcpConnectionSnapshot {
    const connection = this.requireConnection(connectionId);
    if (connection.state === "established") connection.state = "fin-wait";
    connection.state = "close-wait";
    connection.state = "last-ack";
    connection.state = "time-wait";
    connection.state = "closed";
    const snapshot = this.snapshot(connection);
    this.connections.delete(connectionId);
    return snapshot;
  }

  sendUdp(sourceIp: string, destinationIp: string, destinationPort: number, payload: string, sourcePort?: number): TransportResult {
    const source: TransportEndpoint = { ipAddress: sourceIp, port: sourcePort ?? this.allocateEphemeralPort(), protocol: "udp" };
    const destination: TransportEndpoint = { ipAddress: destinationIp, port: destinationPort, protocol: "udp" };
    validateEndpoint(source);
    validateEndpoint(destination);
    const service = this.udpListeners.get(endpointKey(destination));
    if (!service) return { delivered: false, protocol: "udp", reason: "port-unreachable", source, destination };
    service.onData(payload, source);
    return { delivered: true, protocol: "udp", reason: "delivered", source, destination };
  }

  deliverPacket(packet: Ipv4Packet): TransportResult {
    if (packet.protocol !== "tcp" && packet.protocol !== "udp") {
      throw new Error("TransportCore only delivers TCP and UDP packets");
    }
    const segment = packet.payload as TcpSegment | UdpDatagram;
    if (packet.protocol === "udp") {
      return this.sendUdp(packet.sourceIp, packet.destinationIp, segment.destinationPort, segment.payload, segment.sourcePort);
    }
    const listenerEndpoint: TransportEndpoint = {
      ipAddress: packet.destinationIp, port: segment.destinationPort, protocol: "tcp",
    };
    const listener = this.tcpListeners.get(endpointKey(listenerEndpoint));
    if (listener) {
      const source: TransportEndpoint = {
        ipAddress: packet.sourceIp, port: segment.sourcePort, protocol: "tcp",
      };
      listener.onData(segment.payload, source);
      return { delivered: true, protocol: "tcp", reason: "delivered", source, destination: listenerEndpoint };
    }
    const connection = [...this.connections.values()].find((candidate) =>
      candidate.local.ipAddress === packet.destinationIp
      && candidate.local.port === segment.destinationPort
      && candidate.remote.ipAddress === packet.sourceIp
      && candidate.remote.port === segment.sourcePort
      && candidate.state === "established",
    );
    const source: TransportEndpoint = {
      ipAddress: packet.sourceIp, port: segment.sourcePort, protocol: "tcp",
    };
    const destination: TransportEndpoint = {
      ipAddress: packet.destinationIp, port: segment.destinationPort, protocol: "tcp",
    };
    if (!connection) {
      return { delivered: false, protocol: "tcp", reason: "connection-not-established", source, destination };
    }
    connection.service.onData(segment.payload, connection.remote);
    return { delivered: true, protocol: "tcp", reason: "delivered", source: connection.remote, destination: connection.local };
  }

  enqueueIpv4Packet(packet: Ipv4Packet): void { this.outgoingPackets.push(packet); }

  drainOutgoingPackets(): Ipv4Packet[] { return this.outgoingPackets.splice(0); }

  getConnections(): TcpConnectionSnapshot[] {
    return [...this.connections.values()].map((connection) => this.snapshot(connection));
  }

  private listen(protocol: "tcp" | "udp", ipAddress: string, port: number, onData: TransportService["onData"]): TransportEndpoint {
    const endpoint: TransportEndpoint = { ipAddress, port, protocol };
    validateEndpoint(endpoint);
    const listeners = protocol === "tcp" ? this.tcpListeners : this.udpListeners;
    const key = endpointKey(endpoint);
    if (listeners.has(key)) throw new Error(`Port ${port} is already listening for ${protocol.toUpperCase()}`);
    listeners.set(key, { endpoint, onData });
    return { ...endpoint };
  }

  private allocateEphemeralPort(): number {
    const port = this.nextEphemeralPort;
    this.nextEphemeralPort = this.nextEphemeralPort >= 65535 ? 49152 : this.nextEphemeralPort + 1;
    return port;
  }

  private requireConnection(id: string): TcpConnection {
    const connection = this.connections.get(id);
    if (!connection) throw new Error(`TCP connection ${id} does not exist`);
    return connection;
  }

  private snapshot(connection: TcpConnection): TcpConnectionSnapshot {
    return { id: connection.id, local: { ...connection.local }, remote: { ...connection.remote },
      state: connection.state, sendNext: connection.sendNext, receiveNext: connection.receiveNext };
  }
}
