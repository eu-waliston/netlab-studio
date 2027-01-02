import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { StudioLink, StudioNode } from "./model";
import type { Ipv4TraceEvent } from "@trama/network-engine";

interface Network3DViewProps {
  nodes: StudioNode[];
  links: StudioLink[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onPositionChange: (id: string, x: number, y: number) => void;
  traceEvents: Ipv4TraceEvent[];\n  selectedTraceIndex: number | null;
}

const COLORS = {
  pc: 0x31d9cf,
  server: 0x60a5fa,
  switch: 0x34d6c7,
  router: 0xa78bfa,
};

export function Network3DView({ nodes, links, selectedId, onSelect, onPositionChange, traceEvents, selectedTraceIndex }: Network3DViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const selectRef = useRef(onSelect);
  const selectedRef = useRef(selectedId);\n  const selectedTraceRef = useRef(selectedTraceIndex);
  const positionChangeRef = useRef(onPositionChange);
  useEffect(() => { selectRef.current = onSelect; }, [onSelect]);
  useEffect(() => { selectedRef.current = selectedId; }, [selectedId]);\n  useEffect(() => { selectedTraceRef.current = selectedTraceIndex; }, [selectedTraceIndex]);
  useEffect(() => { positionChangeRef.current = onPositionChange; }, [onPositionChange]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#08111c");
    scene.fog = new THREE.Fog("#08111c", 22, 58);
    const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
    camera.position.set(13, 12, 17);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    host.appendChild(renderer.domElement);

    scene.add(new THREE.HemisphereLight(0x9ab9d8, 0x101827, 2.1));
    const keyLight = new THREE.DirectionalLight(0xc7f7ff, 3.2);
    keyLight.position.set(8, 15, 9);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);
    const cyanLight = new THREE.PointLight(0x13d8d0, 28, 24);
    cyanLight.position.set(-8, 5, -5);
    scene.add(cyanLight);
    const violetLight = new THREE.PointLight(0x7765ff, 20, 20);
    violetLight.position.set(9, 4, 5);
    scene.add(violetLight);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(48, 48),
      new THREE.MeshStandardMaterial({ color: 0x0c1826, roughness: 0.82, metalness: 0.18 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.08;
    floor.receiveShadow = true;
    scene.add(floor);
    const grid = new THREE.GridHelper(48, 48, 0x1d5260, 0x142c3c);
    grid.position.y = -0.045;
    scene.add(grid);

    const world = new THREE.Group();
    scene.add(world);
    const deviceMeshes = new Map<string, THREE.Object3D>();
    const material = (color: number, metalness = 0.55) => new THREE.MeshStandardMaterial({
      color, metalness, roughness: 0.34, emissive: color, emissiveIntensity: 0.055,
    });

    // Two open server racks establish scale and make the space read as a physical lab.
    const rackMaterial = material(0x263b50, 0.8);
    const rackDark = material(0x0d1927, 0.5);
    for (let rackIndex = 0; rackIndex < 2; rackIndex += 1) {
      const rack = new THREE.Group();
      const rackX = rackIndex === 0 ? -11.5 : 11.5;
      for (const x of [-1.15, 1.15]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 5.5, 0.12), rackMaterial);
        post.position.set(x, 2.75, 0);
        post.castShadow = true;
        rack.add(post);
      }
      for (const y of [0.08, 5.42]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(2.42, 0.12, 1.25), rackMaterial);
        beam.position.set(0, y, 0);
        rack.add(beam);
      }
      const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 5.25, 0.08), rackDark);
      back.position.set(0, 2.75, -0.56);
      rack.add(back);
      for (let unit = 0; unit < 8; unit += 1) {
        const shelf = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.42, 0.9), material(unit % 2 ? 0x183248 : 0x14283a));
        shelf.position.set(0, 0.55 + unit * 0.59, 0.03);
        shelf.castShadow = true;
        rack.add(shelf);
        const led = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.025), material(unit % 2 ? 0x20d9d2 : 0x6b8cff, 0.1));
        led.position.set(0.78, 0.55 + unit * 0.59, 0.5);
        rack.add(led);
      }
      rack.position.x = rackX;
      world.add(rack);
    }

    const positions = new Map<string, THREE.Vector3>();
    const layout = nodes.map((node) => ({
      node,
      // Fixed reversible mapping keeps the 3D floor position and 2D canvas coordinates in sync.
      x: THREE.MathUtils.clamp(node.x / 50 - 8, -8.2, 8.2),
      z: THREE.MathUtils.clamp(node.y / 50 - 5, -5.2, 5.2),
    }));
    const plinthMeshes = new Map<string, THREE.Mesh>();
    layout.forEach(({ node, x, z }, index) => {
      // Place each chassis so its lower support touches the pedestal top (Y = 0.09).
      const y = node.kind === "switch" ? 0.36 : node.kind === "router" ? 0.38 : node.kind === "server" ? 0.43 : 0.43;
      const position = new THREE.Vector3(THREE.MathUtils.clamp(x, -8.2, 8.2), y, THREE.MathUtils.clamp(z, -5.2, 5.2));
      positions.set(node.id, position);
      const group = new THREE.Group();
      group.position.copy(position);
      group.userData.deviceId = node.id;
      const color = COLORS[node.kind];
      const dark = material(0x07121d, 0.35);
      const panel = material(0x101f2d, 0.72);
      const steel = material(0x354b5e, 0.82);
      const portSocket = material(0x02070d, 0.18);
      const contact = material(0x9bb2c2, 0.7);
      const deviceReady = node.kind === "switch"
        ? !(node.switchPorts?.length) || node.switchPorts.some((port) => port.adminStatus === "up")
        : node.kind === "router"
          ? !(node.routerInterfaces?.length) || node.routerInterfaces.some((iface) => iface.status !== "down")
          : true;
      const ledColor = deviceReady ? color : 0xff5368;
      const ledOn = new THREE.MeshStandardMaterial({ color: ledColor, emissive: ledColor, emissiveIntensity: 1.5, metalness: 0.1, roughness: 0.25 });
      const ledOff = new THREE.MeshStandardMaterial({ color: 0x4a1b2a, emissive: 0x2b0a13, emissiveIntensity: 0.25, metalness: 0.1, roughness: 0.35 });

      const addBox = (width: number, height: number, depth: number, mat: THREE.Material, px: number, py: number, pz: number) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), mat);
        mesh.position.set(px, py, pz);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
        return mesh;
      };
      const addLed = (px: number, py: number, pz: number, size = 0.045, active = true) => {
        const led = new THREE.Mesh(new THREE.BoxGeometry(size, size, 0.018), active ? ledOn : ledOff);
        led.position.set(px, py, pz);
        group.add(led);
      };
      const addRj45 = (px: number, py: number, pz: number, width = 0.135, height = 0.115) => {
        // Recessed RJ45 socket, metallic contact strip and latch detail.
        addBox(width + 0.035, height + 0.035, 0.025, dark, px, py, pz);
        addBox(width, height, 0.018, portSocket, px, py, pz + 0.017);
        addBox(width * 0.68, 0.012, 0.008, contact, px, py + height * 0.31, pz + 0.03);
        addBox(width * 0.56, 0.009, 0.008, steel, px, py - height * 0.28, pz + 0.03);
      };

      if (node.kind === "switch") {
        // Enterprise 1U switch with a continuous port bank and ventilation.
        addBox(1.85, 0.38, 1.08, material(0x182a3a, 0.88), 0, 0, 0);
        addBox(1.72, 0.23, 0.035, panel, 0, -0.015, 0.55);
        for (let port = 0; port < 8; port += 1) {
          const px = -0.72 + port * 0.205;
          addRj45(px, -0.015, 0.575, 0.135, 0.12);
          const portUp = node.switchPorts?.[port]?.adminStatus !== "down";
          addLed(px - 0.045, 0.105, 0.575, 0.028, portUp);
          addLed(px + 0.045, 0.105, 0.575, 0.028, portUp);
        }
        for (let vent = 0; vent < 13; vent += 1) {
          addBox(0.035, 0.012, 0.018, dark, -0.72 + vent * 0.12, 0.205, 0.28);
        }
        addBox(0.12, 0.12, 0.035, steel, 0.79, 0.015, 0.56);
        addLed(-0.82, 0.02, 0.575, 0.04);
      } else if (node.kind === "router") {
        // Compact edge router with WAN/LAN separation and status panel.
        addBox(1.62, 0.42, 1.02, material(0x222b40, 0.84), 0, 0, 0);
        addBox(1.48, 0.25, 0.035, panel, 0, -0.015, 0.52);
        for (let port = 0; port < 4; port += 1) {
          const px = -0.48 + port * 0.32;
          addRj45(px, -0.015, 0.548, 0.17, 0.14);
          const interfaceUp = node.routerInterfaces?.[port]?.status !== "down";
          addLed(px, 0.105, 0.55, 0.032, interfaceUp);
        }
        addBox(0.18, 0.14, 0.04, steel, 0.62, 0.005, 0.55);
        addLed(0.62, 0.015, 0.58, 0.045);
        for (let vent = 0; vent < 7; vent += 1) {
          addBox(0.025, 0.012, 0.32, dark, -0.58 + vent * 0.1, 0.215, -0.12);
        }
        // Two short antenna bases give the router a distinct silhouette.
        for (const ax of [-0.58, 0.58]) {
          const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 0.42, 8), steel);
          antenna.position.set(ax, 0.34, -0.35);
          antenna.rotation.z = ax < 0 ? -0.12 : 0.12;
          antenna.castShadow = true;
          group.add(antenna);
        }
      } else if (node.kind === "server") {
        // 2U server: drive caddies, status indicators, handles and ventilation.
        addBox(1.92, 0.52, 1.12, material(0x172533, 0.9), 0, 0, 0);
        addBox(1.82, 0.37, 0.04, panel, 0, 0, 0.57);
        for (let bay = 0; bay < 4; bay += 1) {
          const px = -0.61 + bay * 0.405;
          addBox(0.34, 0.25, 0.045, steel, px, 0.015, 0.605);
          addBox(0.27, 0.17, 0.018, dark, px, 0.015, 0.635);
          addBox(0.08, 0.08, 0.018, panel, px + 0.105, 0.015, 0.65);
          addLed(px - 0.11, -0.115, 0.65, 0.035);
        }
        addBox(0.1, 0.3, 0.05, steel, -0.88, 0, 0.59);
        addBox(0.1, 0.3, 0.05, steel, 0.88, 0, 0.59);
        addLed(0.72, 0.17, 0.62, 0.04);
        addLed(0.82, 0.17, 0.62, 0.04);
      } else {
        // Desktop workstation tower with front I/O, power button and side ventilation.
        addBox(0.82, 0.78, 0.86, material(0x1b2b3a, 0.82), 0, 0.13, 0);
        addBox(0.69, 0.65, 0.035, panel, 0, 0.13, 0.45);
        addBox(0.52, 0.045, 0.025, steel, 0, 0.38, 0.475);
        addBox(0.18, 0.025, 0.025, dark, 0, 0.29, 0.475);
        addBox(0.045, 0.055, 0.025, steel, -0.2, 0.21, 0.475);
        addBox(0.045, 0.055, 0.025, steel, -0.12, 0.21, 0.475);
        addLed(0.22, 0.31, 0.48, 0.055);
        for (let vent = 0; vent < 8; vent += 1) {
          addBox(0.025, 0.012, 0.018, dark, -0.23 + vent * 0.065, -0.12, 0.475);
        }
        addRj45(0, -0.18, 0.475, 0.16, 0.13);
        addBox(0.58, 0.5, 0.025, dark, 0, 0.13, -0.45);
        for (let vent = 0; vent < 6; vent += 1) {
          addBox(0.025, 0.34, 0.02, steel, -0.2 + vent * 0.08, 0.13, -0.47);
        }
      }

      const base = new THREE.Mesh(new THREE.BoxGeometry(node.kind === "pc" ? 1.12 : 2.02, 0.08, 1.2), material(0x253a4c, 0.8));
      base.position.y = node.kind === "pc" ? -0.29 : -0.31;
      group.add(base);
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(0.8, 0.86, 48),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.48, side: THREE.DoubleSide }),
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = -0.28;
      group.add(halo);
      group.userData.deviceId = node.id;
      deviceMeshes.set(node.id, group);
      world.add(group);

      // Compact floor plinths anchor each device in the room.
      const plinthSize = node.kind === "pc" ? [1.28, 0.12, 1.02] : node.kind === "router" ? [1.86, 0.12, 1.18] : node.kind === "server" ? [2.12, 0.12, 1.3] : [2.05, 0.12, 1.3];
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(plinthSize[0], plinthSize[1], plinthSize[2]), material(0x142638, 0.72));
      plinth.position.set(x, 0.03, z);
      plinth.castShadow = true;
      plinth.receiveShadow = true;
      world.add(plinth);
      plinthMeshes.set(node.id, plinth);

      const labelCanvas = window.document.createElement("canvas");
      labelCanvas.width = 512; labelCanvas.height = 128;
      const context = labelCanvas.getContext("2d");
      if (context) {
        context.fillStyle = "#dcefff";
        context.font = "bold 64px monospace";
        context.textAlign = "center";
        context.fillText(node.name, 256, 54);
        context.fillStyle = "#6f91ad";
        context.font = "34px monospace";
        context.fillText(node.ip ?? node.kind.toUpperCase(), 256, 96);
      }
      const labelTexture = new THREE.CanvasTexture(labelCanvas);
      const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture, transparent: true, depthTest: false }));
      label.position.set(index % 2 === 0 ? -0.18 : 0.18, 1.12 + (index % 3) * 0.12, 0);
      label.scale.set(3.25, 0.82, 1);
      group.add(label);
      group.userData.deviceId = node.id;
      if (index === 0) group.rotation.y = -0.12;
    });

    const packetRunners: Array<{ mesh: THREE.Mesh; curve: THREE.CatmullRomCurve3; phase: number; speed: number }> = [];
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const nodeIsOperational = (node: StudioNode | undefined) => {
      if (!node) return false;
      if (node.kind === "router") {
        const interfaces = node.routerInterfaces ?? [];
        return interfaces.length === 0 || interfaces.some((iface) => iface.status !== "down");
      }
      if (node.kind === "switch") {
        const ports = node.switchPorts ?? [];
        return ports.length === 0 || ports.some((port) => port.adminStatus === "up");
      }
      return true;
    };
    const traceNodeAt = (event: Ipv4TraceEvent | undefined): string | undefined => { if(!event)return undefined; if(event.type==="packet-start")return event.sourceDeviceId; if(event.type==="switch-hop")return event.switchId; if(event.type==="router-hop")return event.routerId; if(event.type==="packet-delivered")return event.destinationDeviceId; return event.deviceId; };
    const selectedTraceNode = selectedTraceIndex === null ? undefined : traceNodeAt(traceEvents[selectedTraceIndex]);
    const previousTraceNode = selectedTraceIndex === null ? undefined : traceNodeAt(traceEvents[selectedTraceIndex - 1]);
    const selectedTraceEdge = !!selectedTraceNode && !!previousTraceNode;
    links.forEach((link, linkIndex) => {
      const from = positions.get(link.source);
      const to = positions.get(link.target);
      if (!from || !to) return;
      const start = from.clone().add(new THREE.Vector3(0, -0.1, 0));
      const end = to.clone().add(new THREE.Vector3(0, -0.1, 0));
      const dx = end.x - start.x;
      const dz = end.z - start.z;
      const length = Math.max(Math.hypot(dx, dz), 0.01);
      const side = new THREE.Vector3(-dz / length, 0, dx / length);
      // Each connection gets its own shallow routing lane to reduce cable overlap.
      const lane = ((linkIndex % 3) - 1) * 0.42;
      const lift = 0.72 + (linkIndex % 4) * 0.16 + length * 0.035;
      const startControl = start.clone().lerp(end, 0.28).addScaledVector(side, lane).add(new THREE.Vector3(0, lift, 0));
      const endControl = start.clone().lerp(end, 0.72).addScaledVector(side, lane).add(new THREE.Vector3(0, lift, 0));
      const curve = new THREE.CatmullRomCurve3([start, startControl, endControl, end]);
      const sourceNode = nodeById.get(link.source);
      const targetNode = nodeById.get(link.target);
      const operational = nodeIsOperational(sourceNode) && nodeIsOperational(targetNode);
      const cableMaterial = new THREE.MeshStandardMaterial({
        color: operational ? 0x21d9d0 : 0xff5368,
        emissive: operational ? 0x087e82 : 0x7f1428,
        emissiveIntensity: operational ? 0.65 : 0.9,
        metalness: 0.35,
        roughness: 0.38,
      });
      const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, 0.035, 7, false), cableMaterial);
      cable.castShadow = true;
      world.add(cable);

      const hopCanvas = window.document.createElement("canvas");
      hopCanvas.width = 512;
      hopCanvas.height = 96;
      const hopContext = hopCanvas.getContext("2d");
      if (hopContext) {
        hopContext.fillStyle = operational ? "#a9f8f1" : "#ff8797";
        hopContext.font = "bold 34px monospace";
        hopContext.textAlign = "center";
        hopContext.fillText(`${sourceNode?.name ?? "?"} → ${targetNode?.name ?? "?"}`, 256, 58);
      }
      const hopTexture = new THREE.CanvasTexture(hopCanvas);
      const hopLabel = new THREE.Sprite(new THREE.SpriteMaterial({ map: hopTexture, transparent: true, depthTest: false }));
      hopLabel.position.copy(curve.getPointAt(0.5)).add(new THREE.Vector3(0, 0.28, 0));
      hopLabel.scale.set(2.2, 0.42, 1);
      world.add(hopLabel);
      const connectorMaterial = new THREE.MeshStandardMaterial({ color: 0x9bece8, emissive: 0x126f70, emissiveIntensity: 0.7 });
      for (const point of [start, end]) {
        const connector = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.16, 8), connectorMaterial);
        connector.position.copy(point);
        connector.rotation.x = Math.PI / 2;
        world.add(connector);
      }
    });

    const tracedNodeIds = traceEvents.flatMap((event) => {
      if (event.type === "packet-start") return [event.sourceDeviceId];
      if (event.type === "switch-hop") return [event.switchId];
      if (event.type === "router-hop") return [event.routerId];
      if (event.type === "packet-delivered") return [event.destinationDeviceId];
      if (event.type === "packet-dropped" && event.deviceId) return [event.deviceId];
      return [];
    }).filter((id, index, all) => all.indexOf(id) === index);
    for (let index = 0; index < tracedNodeIds.length - 1; index += 1) {
      const from = positions.get(tracedNodeIds[index]);
      const to = positions.get(tracedNodeIds[index + 1]);
      if (!from || !to) continue;
      const curve = new THREE.CatmullRomCurve3([
        from.clone().add(new THREE.Vector3(0, 0.62, 0)),
        from.clone().lerp(to, 0.5).add(new THREE.Vector3(0, 1.1, 0)),
        to.clone().add(new THREE.Vector3(0, 0.62, 0)),
      ]);
      const packet = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 10), new THREE.MeshBasicMaterial({ color: 0xf8ff9a }));
      packetRunners.push({ mesh: packet, curve, phase: 0, speed: 0.75 });
      world.add(packet);
    }

    const traceDeviceId = selectedTraceIndex === null ? undefined : (() => { const event=traceEvents[selectedTraceIndex]; if(!event)return undefined; return event.type==='packet-start'?event.sourceDeviceId:event.type==='switch-hop'?event.switchId:event.type==='router-hop'?event.routerId:event.type==='packet-delivered'?event.destinationDeviceId:event.deviceId; })();\n    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let orbiting = false;
    let moved = false;
    let draggingId: string | null = null;
    let dragOffset = new THREE.Vector3();
    let dragStart = new THREE.Vector3();
    let previousX = 0;
    let previousY = 0;
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.03);
    const floorHit = new THREE.Vector3();
    const setPointerRay = (event: PointerEvent) => {
      const bounds = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
      pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
    };
    const findDevice = () => {
      const hits = raycaster.intersectObjects([...deviceMeshes.values()], true);
      for (const hit of hits) {
        let current: THREE.Object3D | null = hit.object;
        while (current && !current.userData.deviceId) current = current.parent;
        if (current?.userData.deviceId) return current;
      }
      return null;
    };
    let theta = Math.atan2(camera.position.x, camera.position.z);
    let phi = Math.acos(camera.position.y / camera.position.length());
    let radius = camera.position.length();
    const target = new THREE.Vector3(0, 1, 0);
    const updateCamera = () => {
      phi = THREE.MathUtils.clamp(phi, 0.25, 1.35);
      radius = THREE.MathUtils.clamp(radius, 9, 34);
      camera.position.set(
        target.x + radius * Math.sin(phi) * Math.sin(theta),
        target.y + radius * Math.cos(phi),
        target.z + radius * Math.sin(phi) * Math.cos(theta),
      );
      camera.lookAt(target);
    };
    updateCamera();
    const onPointerDown = (event: PointerEvent) => {
      setPointerRay(event);
      const device = findDevice();
      moved = false;
      previousX = event.clientX;
      previousY = event.clientY;
      if (device?.userData.deviceId) {
        draggingId = device.userData.deviceId as string;
        dragStart.copy(device.position);
        selectRef.current(draggingId);
        raycaster.setFromCamera(pointer, camera);
        const currentPosition = device.position.clone();
        if (raycaster.ray.intersectPlane(floorPlane, floorHit)) {
          dragOffset.set(currentPosition.x - floorHit.x, 0, currentPosition.z - floorHit.z);
        }
        orbiting = false;
      } else {
        draggingId = null;
        orbiting = true;
      }
      renderer.domElement.setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!draggingId && !orbiting) {
        setPointerRay(event);
        renderer.domElement.style.cursor = findDevice() ? "pointer" : "grab";
      }
      if (draggingId) {
        renderer.domElement.style.cursor = "grabbing";
        const dx = event.clientX - previousX;
        const dy = event.clientY - previousY;
        if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
        previousX = event.clientX;
        previousY = event.clientY;
        if (!moved) return;
        setPointerRay(event);
        if (raycaster.ray.intersectPlane(floorPlane, floorHit)) {
          const group = deviceMeshes.get(draggingId);
          const plinth = plinthMeshes.get(draggingId);
          if (group) {
            const x = THREE.MathUtils.clamp(floorHit.x + dragOffset.x, -8.2, 8.2);
            const z = THREE.MathUtils.clamp(floorHit.z + dragOffset.z, -5.2, 5.2);
            group.position.x = x;
            group.position.z = z;
            if (plinth) { plinth.position.x = x; plinth.position.z = z; }
          }
        }
        return;
      }
      if (!orbiting) return;
      renderer.domElement.style.cursor = "grabbing";
      const dx = event.clientX - previousX;
      const dy = event.clientY - previousY;
      if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
      theta -= dx * 0.008;
      phi -= dy * 0.006;
      previousX = event.clientX; previousY = event.clientY;
      updateCamera();
    };
    const finishPointer = (cancelled = false) => {
      orbiting = false;
      renderer.domElement.style.cursor = "grab";
      if (draggingId) {
        const id = draggingId;
        const group = deviceMeshes.get(id);
        if (cancelled && group) {
          group.position.copy(dragStart);
          const plinth = plinthMeshes.get(id);
          if (plinth) { plinth.position.x = dragStart.x; plinth.position.z = dragStart.z; }
        }
        if (!cancelled && moved && group) {
          const x = THREE.MathUtils.clamp((group.position.x + 8) * 50, 48, 752);
          const y = THREE.MathUtils.clamp((group.position.z + 5) * 50, 48, 452);
          positionChangeRef.current(id, x, y);
        }
        draggingId = null;
        return;
      }
    };
    const onPointerUp = () => finishPointer();
    const onPointerCancel = () => finishPointer(true);
    const onWheel = (event: WheelEvent) => { radius += event.deltaY * 0.012; updateCamera(); };
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    renderer.domElement.addEventListener("pointercancel", onPointerCancel);
    renderer.domElement.addEventListener("wheel", onWheel, { passive: true });

    const resize = () => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (!width || !height) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    let frame = 0;
    let animationFrame = 0;
    const animate = () => {
      animationFrame = window.requestAnimationFrame(animate);
      frame += 0.01;
      deviceMeshes.forEach((group, id) => {
        const halo = group.children.find((child) => child instanceof THREE.Mesh && child.geometry instanceof THREE.RingGeometry);
        if (halo) {
          const active = selectedRef.current === id || traceDeviceId === id;
          (halo.material as THREE.MeshBasicMaterial).opacity = active ? 0.98 : 0.28 + Math.sin(frame * 1.8) * 0.06;
          halo.scale.setScalar(active ? 1.16 : 1);
        }
      });
      packetRunners.forEach((runner) => {
        runner.phase = (runner.phase + runner.speed * 0.01) % 1;
        runner.mesh.position.copy(runner.curve.getPointAt(runner.phase));
      });
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      window.cancelAnimationFrame(animationFrame);
      observer.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointercancel", onPointerCancel);
      renderer.domElement.removeEventListener("wheel", onWheel);
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
        if (object instanceof THREE.Mesh || object instanceof THREE.Sprite) {
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          materials.forEach((entry) => {
            const texture = (entry as THREE.Material & { map?: THREE.Texture }).map;
            texture?.dispose();
            entry.dispose();
          });
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentElement === host) host.removeChild(renderer.domElement);
    };
  }, [nodes, links, traceEvents, selectedTraceIndex]);

  return <div className="network-3d-view" ref={hostRef} aria-label="Ambiente tridimensional da topologia de rede">
    <div className="scene-caption"><span>TRAMA · NETWORK LAB 3D</span><span>CLIQUE PARA INSPECIONAR · ARRASTE PARA MOVER · ARRASTE O FUNDO PARA ORBITAR · SCROLL PARA ZOOM</span></div>
    <div className="scene-legend"><i className="legend-cable"/> Link operacional <span>·</span> <i className="legend-rack"/> Rack <span>·</span> <i className="legend-cable" style={{background:"#ff5368"}}/> Interface indisponível <span>·</span> Pacotes = eventos reais IPv4 do motor</div>
  </div>;
}
