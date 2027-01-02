import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { StudioLink, StudioNode } from "./model";

interface Network3DViewProps {
  nodes: StudioNode[];
  links: StudioLink[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onPositionChange: (id: string, x: number, y: number) => void;
}

const COLORS = {
  pc: 0x31d9cf,
  server: 0x60a5fa,
  switch: 0x34d6c7,
  router: 0xa78bfa,
};

export function Network3DView({ nodes, links, selectedId, onSelect, onPositionChange }: Network3DViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const selectRef = useRef(onSelect);
  const selectedRef = useRef(selectedId);
  const positionChangeRef = useRef(onPositionChange);
  useEffect(() => { selectRef.current = onSelect; }, [onSelect]);
  useEffect(() => { selectedRef.current = selectedId; }, [selectedId]);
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
      const y = node.kind === "server" ? 1.55 : node.kind === "switch" ? 1.15 : node.kind === "router" ? 1.25 : 0.65;
      const position = new THREE.Vector3(THREE.MathUtils.clamp(x, -8.2, 8.2), y, THREE.MathUtils.clamp(z, -5.2, 5.2));
      positions.set(node.id, position);
      const group = new THREE.Group();
      group.position.copy(position);
      group.userData.deviceId = node.id;
      const color = COLORS[node.kind];
      const chassis = new THREE.Mesh(
        new THREE.BoxGeometry(node.kind === "server" ? 1.75 : 1.55, node.kind === "server" ? 0.48 : 0.38, 0.95),
        material(node.kind === "router" ? 0x27304d : 0x172b3d, 0.82),
      );
      chassis.castShadow = true;
      chassis.receiveShadow = true;
      group.add(chassis);
      const face = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.23, 0.035), material(0x0a1521, 0.25));
      face.position.set(0, -0.015, 0.49);
      group.add(face);
      const portCount = node.kind === "switch" ? 8 : node.kind === "router" ? 4 : node.kind === "server" ? 2 : 1;
      for (let port = 0; port < portCount; port += 1) {
        const led = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.055, 0.035), material(port % 3 === 0 ? color : 0x55728b, 0.1));
        led.position.set(-0.55 + port * (1.1 / Math.max(portCount - 1, 1)), -0.02, 0.515);
        group.add(led);
      }
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.035, 0.38), material(color, 0.65));
      top.position.y = 0.22;
      group.add(top);
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.08, 1.08), material(0x253a4c, 0.8));
      base.position.y = -0.25;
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
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.12, 1.3), material(0x142638, 0.72));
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
      const cable = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 28, 0.035, 7, false),
        new THREE.MeshStandardMaterial({ color: 0x21d9d0, emissive: 0x087e82, emissiveIntensity: 0.65, metalness: 0.35, roughness: 0.38 }),
      );
      cable.castShadow = true;
      world.add(cable);
      const connectorMaterial = new THREE.MeshStandardMaterial({ color: 0x9bece8, emissive: 0x126f70, emissiveIntensity: 0.7 });
      for (const point of [start, end]) {
        const connector = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.16, 8), connectorMaterial);
        connector.position.copy(point);
        connector.rotation.x = Math.PI / 2;
        world.add(connector);
      }
    });

    const raycaster = new THREE.Raycaster();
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
      if (draggingId) {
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
          const active = selectedRef.current === id;
          (halo.material as THREE.MeshBasicMaterial).opacity = active ? 0.95 : 0.35 + Math.sin(frame * 1.8) * 0.08;
          halo.scale.setScalar(active ? 1.12 : 1);
        }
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
  }, [nodes, links]);

  return <div className="network-3d-view" ref={hostRef} aria-label="Ambiente tridimensional da topologia de rede">
    <div className="scene-caption"><span>NETLAB · 3D ENVIRONMENT</span><span>ARRASTE EQUIPAMENTO PARA MOVER · ÁREA VAZIA PARA ORBITAR · SCROLL PARA ZOOM</span></div>
    <div className="scene-legend"><i className="legend-cable"/> Conexão física <span>·</span> <i className="legend-rack"/> Rack de infraestrutura</div>
  </div>;
}
