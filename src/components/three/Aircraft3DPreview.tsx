import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { useAircraftStore, getAircraftWindowBounds } from '../../features/aircraft/store';
import { lerpPosition, sampleAngle, sampleScalar } from '../../lib/math/interpolate';
import { MAX_INTERP_GAP_SEC } from '../../features/simulation/dataGaps';
import { geoLinkUnitEnu } from '../../lib/math/satellite';
import { vec3 } from 'gl-matrix';

type Props = { aircraftId: string | null };

/* ----------------------------------------------------------------------------
 * Local frame convention used throughout this preview:
 *   +X = right wing,  +Y = up,  -Z = nose forward (so +Z = tail aft).
 * This matches the satellite-arrow mapping (ENU → world: x=E, y=U, z=-N), so
 * heading 0 (North) produces a yaw of 0 with the nose pointing toward -Z.
 *
 * Implemented in vanilla three.js (no @react-three). The scene is built once
 * on mount; per-frame updates run inside a requestAnimationFrame loop and read
 * the active aircraftId from a ref so prop changes don't rebuild WebGL state.
 * ------------------------------------------------------------------------- */

const UP = new THREE.Vector3(0, 1, 0);
const DEFAULT_COLOR = '#3498db';
const ACCENT_COLOR = '#1f2937';

export function Aircraft3DPreview({ aircraftId }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const aircraftIdRef = useRef<string | null>(aircraftId);

  // Keep the ref current so the animation loop always sees the latest id
  // without tearing down the renderer when the prop changes.
  useEffect(() => {
    aircraftIdRef.current = aircraftId;
  }, [aircraftId]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#070b10');
    scene.fog = new THREE.Fog('#070b10', 9, 24);

    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.set(3.6, 2.4, 4.4);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableDamping = true;
    controls.minDistance = 2.2;
    controls.maxDistance = 12;
    controls.maxPolarAngle = Math.PI * 0.49;

    const hemi = new THREE.HemisphereLight('#cfe7ff', '#0d1622', 0.55);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffffff, 1.0);
    sun.position.set(5, 9, 4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0005;
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 30;
    sun.shadow.camera.left = -6;
    sun.shadow.camera.right = 6;
    sun.shadow.camera.top = 6;
    sun.shadow.camera.bottom = -6;
    scene.add(sun);

    const fill = new THREE.DirectionalLight('#7aa7ff', 0.3);
    fill.position.set(-4, 3, -3);
    scene.add(fill);

    scene.add(buildStage());

    const plane = buildPlane();
    scene.add(plane.group);

    const arrow = buildSatelliteArrow();
    scene.add(arrow.group);

    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      // LineMaterial needs viewport resolution to draw screen-space widths.
      arrow.lineMaterial.resolution.set(w, h);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const clock = new THREE.Clock();
    let lastColorHex = '';
    let raf = 0;

    const tick = () => {
      const elapsed = clock.getElapsedTime();
      const id = aircraftIdRef.current;

      // Sync plane body color with the aircraft's palette entry.
      const desired =
        (id ? useAircraftStore.getState().aircraft[id]?.color : null) ?? DEFAULT_COLOR;
      if (desired !== lastColorHex) {
        lastColorHex = desired;
        const c = new THREE.Color(desired);
        for (const m of plane.bodyMaterials) m.color.copy(c);
      }

      if (id) {
        const a = useAircraftStore.getState().aircraft[id];
        if (!a) {
          plane.group.visible = false;
        } else {
          // This flight's own independent playback position — decoupled from every
          // other loaded flight (its own play/pause/speed/scrub, or a chart click).
          const t0 = a.raw.timeSec[0];
          const t1 = a.raw.timeSec[a.raw.timeSec.length - 1];
          const elapsed = useAircraftStore.getState().playbackSec[id] ?? 0;
          const t = t0 + elapsed;
          // Hide outside this flight's own time filter (defaults to its full duration).
          const [wStart, wEnd] = getAircraftWindowBounds(id, t1 - t0);
          if (elapsed < wStart || elapsed > wEnd) {
            plane.group.visible = false;
          } else {
            plane.group.visible = true;
            const { i, alpha } = lerpPosition(a.raw.timeSec, t, MAX_INTERP_GAP_SEC);
            const heading = sampleAngle(a.raw.heading, i, alpha);
            const pitch = sampleScalar(a.raw.pitch, i, alpha);
            const roll = sampleScalar(a.raw.roll, i, alpha);
            const pr = Number.isFinite(pitch) ? pitch : 0;
            const hd = Number.isFinite(heading) ? heading : 0;
            const rl = Number.isFinite(roll) ? roll : 0;
            // YXZ: yaw (Y) first, then pitch (X), then roll (Z).
            // Heading is CW from North; Three's Y rotation is CCW (looking down +Y),
            // so we negate. Roll (positive = right wing down) also negated for the
            // same reason about the +Z (aft) axis.
            plane.group.rotation.set(
              THREE.MathUtils.degToRad(pr),
              THREE.MathUtils.degToRad(-hd),
              THREE.MathUtils.degToRad(-rl),
              'YXZ',
            );
          }
        }
      } else {
        plane.group.visible = false;
      }

      const beacon = (Math.sin(elapsed * 6) + 1) * 0.5;
      plane.beaconMaterial.emissiveIntensity = 1 + beacon * 3;
      const strobeOn = (elapsed * 1.5) % 1 < 0.07;
      plane.strobeLeftMaterial.emissiveIntensity = strobeOn ? 6 : 1.0;
      plane.strobeRightMaterial.emissiveIntensity = strobeOn ? 6 : 1.0;
      plane.tailStrobeMaterial.emissiveIntensity = strobeOn ? 5 : 0.6;

      updateSatelliteArrow(arrow, id);

      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      plane.dispose();
      arrow.dispose();
      disposeObject(scene);
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, []);

  return <div ref={hostRef} className="three-preview" />;
}

/* ---------- Ground stage with compass needle ---------- */

/** Exported so other apps' 3D previews (e.g. Supernova, which has no satellite arrow)
 * can reuse the plane model and ground stage without duplicating this geometry. */
export function buildStage(): THREE.Group {
  const group = new THREE.Group();
  group.position.set(0, -1, 0);

  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(5, 64),
    new THREE.MeshStandardMaterial({ color: '#0c1521', roughness: 0.95, metalness: 0 }),
  );
  disc.rotation.x = -Math.PI / 2;
  disc.receiveShadow = true;
  group.add(disc);

  group.add(new THREE.GridHelper(10, 20, '#243245', '#15202e'));

  // North needle (red, points to -Z)
  const north = new THREE.Mesh(
    new THREE.ConeGeometry(0.18, 0.55, 3, 1, false),
    new THREE.MeshStandardMaterial({
      color: '#ef4444',
      emissive: '#ef4444',
      emissiveIntensity: 0.35,
    }),
  );
  north.position.set(0, 0.05, -2.7);
  north.rotation.x = -Math.PI / 2;
  group.add(north);

  // South marker (subtle gray)
  const south = new THREE.Mesh(
    new THREE.ConeGeometry(0.13, 0.4, 3, 1, false),
    new THREE.MeshStandardMaterial({ color: '#475569' }),
  );
  south.position.set(0, 0.05, 2.7);
  south.rotation.x = Math.PI / 2;
  group.add(south);

  return group;
}

/* ---------- Aircraft model ---------- */

export type PlaneHandles = {
  group: THREE.Group;
  bodyMaterials: THREE.MeshStandardMaterial[];
  beaconMaterial: THREE.MeshStandardMaterial;
  strobeLeftMaterial: THREE.MeshStandardMaterial;
  strobeRightMaterial: THREE.MeshStandardMaterial;
  tailStrobeMaterial: THREE.MeshStandardMaterial;
  dispose: () => void;
};

export function buildPlane(): PlaneHandles {
  const group = new THREE.Group();
  const bodyColor = new THREE.Color(DEFAULT_COLOR);
  const bodyMaterials: THREE.MeshStandardMaterial[] = [];

  const mkWingLike = () => {
    const m = new THREE.MeshStandardMaterial({
      color: bodyColor.clone(),
      metalness: 0.55,
      roughness: 0.4,
      side: THREE.DoubleSide,
    });
    bodyMaterials.push(m);
    return m;
  };

  // Smooth tapered fuselage via lathe profile (cheaper and prettier than capsule).
  const fuselagePts: THREE.Vector2[] = [
    new THREE.Vector2(0.001, -1.10),
    new THREE.Vector2(0.05, -1.05),
    new THREE.Vector2(0.10, -0.92),
    new THREE.Vector2(0.14, -0.65),
    new THREE.Vector2(0.17, -0.30),
    new THREE.Vector2(0.18, 0.10),
    new THREE.Vector2(0.18, 0.45),
    new THREE.Vector2(0.17, 0.70),
    new THREE.Vector2(0.14, 0.88),
    new THREE.Vector2(0.09, 0.99),
    new THREE.Vector2(0.001, 1.05),
  ];
  const fuselageGeo = new THREE.LatheGeometry(fuselagePts, 28);
  // Lathe is around +Y. Rotate so axial points along -Z (nose forward).
  fuselageGeo.rotateX(-Math.PI / 2);
  fuselageGeo.computeVertexNormals();
  const fuselageMat = new THREE.MeshStandardMaterial({
    color: bodyColor.clone(),
    metalness: 0.55,
    roughness: 0.35,
  });
  bodyMaterials.push(fuselageMat);
  const fuselage = new THREE.Mesh(fuselageGeo, fuselageMat);
  fuselage.castShadow = true;
  fuselage.receiveShadow = true;
  group.add(fuselage);

  // Bubble cockpit canopy: upper hemisphere, scaled into a fore-aft oval.
  const canopyGeo = new THREE.SphereGeometry(0.18, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2);
  canopyGeo.scale(0.85, 1.0, 1.8);
  const canopy = new THREE.Mesh(
    canopyGeo,
    new THREE.MeshStandardMaterial({
      color: '#0a1722',
      metalness: 0.9,
      roughness: 0.1,
      envMapIntensity: 1.4,
    }),
  );
  canopy.position.set(0, 0.16, -0.55);
  canopy.castShadow = true;
  group.add(canopy);

  // Cabin window strip — a soft warm glow either side of the fuselage.
  const windowMat = new THREE.MeshStandardMaterial({
    color: '#fff7c4',
    emissive: '#fff2a8',
    emissiveIntensity: 0.5,
    roughness: 0.3,
  });
  for (const x of [0.181, -0.181]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.04, 1.0), windowMat);
    strip.position.set(x, 0.03, -0.05);
    group.add(strip);
  }

  // Main wings (single swept shape spanning both sides through the fuselage).
  const wings = new THREE.Mesh(buildWingGeometry(), mkWingLike());
  wings.castShadow = true;
  wings.receiveShadow = true;
  group.add(wings);

  // Horizontal stabilizers.
  const stab = new THREE.Mesh(buildStabGeometry(), mkWingLike());
  stab.position.set(0, 0.05, 0.85);
  stab.castShadow = true;
  group.add(stab);

  // Vertical tail fin.
  const fin = new THREE.Mesh(buildFinGeometry(), mkWingLike());
  fin.position.set(0, 0.18, 0.55);
  fin.castShadow = true;
  group.add(fin);

  // Engine nacelles slung under each wing.
  group.add(buildEngine([0.65, -0.18, -0.05], ACCENT_COLOR));
  group.add(buildEngine([-0.65, -0.18, -0.05], ACCENT_COLOR));

  // Anti-collision beacon (top of fuselage).
  const beaconMaterial = new THREE.MeshStandardMaterial({
    color: '#ff3030',
    emissive: '#ff1818',
    emissiveIntensity: 1,
    toneMapped: false,
  });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 12), beaconMaterial);
  beacon.position.set(0, 0.2, 0.1);
  group.add(beacon);

  // Navigation lights: red on left wingtip, green on right, white strobe at tail.
  const strobeLeftMaterial = new THREE.MeshStandardMaterial({
    color: '#ff5252',
    emissive: '#ff2222',
    emissiveIntensity: 1.2,
    toneMapped: false,
  });
  const strobeLeft = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 12), strobeLeftMaterial);
  strobeLeft.position.set(-1.18, 0, 0.02);
  group.add(strobeLeft);

  const strobeRightMaterial = new THREE.MeshStandardMaterial({
    color: '#52ff7a',
    emissive: '#2bff66',
    emissiveIntensity: 1.2,
    toneMapped: false,
  });
  const strobeRight = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 12), strobeRightMaterial);
  strobeRight.position.set(1.18, 0, 0.02);
  group.add(strobeRight);

  const tailStrobeMaterial = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: '#ffffff',
    emissiveIntensity: 0.6,
    toneMapped: false,
  });
  const tailStrobe = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 10), tailStrobeMaterial);
  tailStrobe.position.set(0, 0.7, 1.05);
  group.add(tailStrobe);

  return {
    group,
    bodyMaterials,
    beaconMaterial,
    strobeLeftMaterial,
    strobeRightMaterial,
    tailStrobeMaterial,
    dispose: () => disposeObject(group),
  };
}

function buildEngine(position: [number, number, number], accent: string): THREE.Group {
  const g = new THREE.Group();
  g.position.set(position[0], position[1], position[2]);

  // Pylon connecting the wing to the nacelle.
  const pylon = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.22, 0.32),
    new THREE.MeshStandardMaterial({ color: accent, metalness: 0.5, roughness: 0.5 }),
  );
  pylon.position.set(0, 0.1, 0);
  g.add(pylon);

  // Nacelle body — cylinder rotated to lie along the chord (z) axis.
  const nacelle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.1, 0.1, 0.45, 24, 1, false),
    new THREE.MeshStandardMaterial({ color: '#cfd6df', metalness: 0.85, roughness: 0.22 }),
  );
  nacelle.rotation.x = Math.PI / 2;
  nacelle.castShadow = true;
  g.add(nacelle);

  // Intake ring (front, dark).
  const intakeRing = new THREE.Mesh(
    new THREE.RingGeometry(0.06, 0.1, 24),
    new THREE.MeshStandardMaterial({ color: '#0a0e14', side: THREE.DoubleSide, roughness: 0.9 }),
  );
  intakeRing.position.set(0, 0, -0.226);
  g.add(intakeRing);

  const intakeDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.062, 24),
    new THREE.MeshStandardMaterial({ color: '#020306', roughness: 1 }),
  );
  intakeDisc.position.set(0, 0, -0.225);
  g.add(intakeDisc);

  // Exhaust ring (rear).
  const exhaust = new THREE.Mesh(
    new THREE.RingGeometry(0.07, 0.1, 24),
    new THREE.MeshStandardMaterial({ color: '#1a1a1a', side: THREE.DoubleSide, roughness: 0.9 }),
  );
  exhaust.position.set(0, 0, 0.226);
  exhaust.rotation.x = Math.PI;
  g.add(exhaust);

  return g;
}

/* ---------- Geometry builders ---------- */

function buildWingGeometry(): THREE.BufferGeometry {
  // Build the planform in 2D (x = span, y = chord). LE has y > 0, TE has y < 0.
  // After extrude (along +Z) and a -90° X rotation, the shape's chord (y) maps
  // to world -z (forward), and the extrusion thickness becomes vertical (y).
  const shape = new THREE.Shape();
  shape.moveTo(0.18, 0.35);
  shape.lineTo(1.2, 0.05);
  shape.lineTo(1.2, -0.3);
  shape.lineTo(0.18, -0.45);
  shape.lineTo(-0.18, -0.45);
  shape.lineTo(-1.2, -0.3);
  shape.lineTo(-1.2, 0.05);
  shape.lineTo(-0.18, 0.35);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: 0.045,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 4,
  });
  g.translate(0, 0, -0.0225);
  g.rotateX(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

function buildStabGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0.06, 0.18);
  shape.lineTo(0.55, 0.02);
  shape.lineTo(0.55, -0.18);
  shape.lineTo(0.06, -0.2);
  shape.lineTo(-0.06, -0.2);
  shape.lineTo(-0.55, -0.18);
  shape.lineTo(-0.55, 0.02);
  shape.lineTo(-0.06, 0.18);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: 0.03,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 2,
    curveSegments: 4,
  });
  g.translate(0, 0, -0.015);
  g.rotateX(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

function buildFinGeometry(): THREE.BufferGeometry {
  // Shape in (x = chord, y = height). After R_y(-90°), shape_x → world_z (aft)
  // and the extrusion thickness becomes lateral (world x).
  const shape = new THREE.Shape();
  shape.moveTo(0.0, 0.0);
  shape.lineTo(0.4, 0.0);
  shape.lineTo(0.55, 0.55);
  shape.lineTo(0.32, 0.62);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: 0.05,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 4,
  });
  g.translate(0, 0, -0.025);
  g.rotateY(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

/* ---------- Satellite line-of-sight arrow ---------- */

type ArrowHandles = {
  group: THREE.Group;
  line: Line2;
  lineGeometry: LineGeometry;
  lineMaterial: LineMaterial;
  tip: THREE.Group;
  dispose: () => void;
};

function buildSatelliteArrow(): ArrowHandles {
  const group = new THREE.Group();

  // Fat line via Line2/LineMaterial — gives the screen-space width that
  // plain THREE.Line can't provide on most platforms.
  const lineGeometry = new LineGeometry();
  lineGeometry.setPositions([0, 0, 0, 0, 0, 0]);
  const lineMaterial = new LineMaterial({
    color: new THREE.Color('#ffd166').getHex(),
    linewidth: 2,
    transparent: true,
    opacity: 0.85,
    worldUnits: false,
  });
  lineMaterial.resolution.set(1, 1);
  const line = new Line2(lineGeometry, lineMaterial);
  line.computeLineDistances();
  group.add(line);

  const tip = new THREE.Group();
  tip.visible = false;
  const tipMesh = new THREE.Mesh(
    new THREE.ConeGeometry(0.07, 0.18, 16),
    new THREE.MeshStandardMaterial({
      color: '#ffd166',
      emissive: '#ffb930',
      emissiveIntensity: 0.6,
      toneMapped: false,
    }),
  );
  tip.add(tipMesh);
  group.add(tip);

  return {
    group,
    line,
    lineGeometry,
    lineMaterial,
    tip,
    dispose: () => {
      lineGeometry.dispose();
      lineMaterial.dispose();
      disposeObject(group);
    },
  };
}

function hideSatelliteArrow(arrow: ArrowHandles) {
  arrow.tip.visible = false;
  arrow.lineGeometry.setPositions([0, 0, 0, 0, 0, 0]);
  arrow.line.computeLineDistances();
}

function updateSatelliteArrow(arrow: ArrowHandles, aircraftId: string | null) {
  if (!aircraftId) {
    hideSatelliteArrow(arrow);
    return;
  }
  const store = useAircraftStore.getState();
  const a = store.aircraft[aircraftId];
  if (!a) {
    hideSatelliteArrow(arrow);
    return;
  }
  // This flight's own independent playback position — decoupled from every other
  // loaded flight (its own play/pause/speed/scrub, or a chart click).
  const t0 = a.raw.timeSec[0];
  const t1 = a.raw.timeSec[a.raw.timeSec.length - 1];
  const elapsed = store.playbackSec[aircraftId] ?? 0;
  const t = t0 + elapsed;
  // Hide outside this flight's own time filter (defaults to its full duration).
  const [wStart, wEnd] = getAircraftWindowBounds(aircraftId, t1 - t0);
  if (elapsed < wStart || elapsed > wEnd) {
    hideSatelliteArrow(arrow);
    return;
  }
  const { i, alpha } = lerpPosition(a.raw.timeSec, t, MAX_INTERP_GAP_SEC);
  const lat = sampleScalar(a.raw.lat, i, alpha);
  const lon = sampleScalar(a.raw.lon, i, alpha);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    hideSatelliteArrow(arrow);
    return;
  }
  const altFt = sampleScalar(a.derived.selectedAltFt, i, alpha);
  const altKm = (Number.isFinite(altFt) ? altFt : 0) * 0.0003048;
  const v = vec3.create();
  geoLinkUnitEnu(lat, lon, altKm, store.satellite, v);
  // ENU (E=+X, N=+Y, U=+Z) → preview world (X=+X, Y=+Up, Z=+S i.e. -N).
  const dir = new THREE.Vector3(v[0], v[2], -v[1]);
  if (
    !Number.isFinite(dir.x) ||
    !Number.isFinite(dir.y) ||
    !Number.isFinite(dir.z) ||
    dir.lengthSq() < 1e-12
  ) {
    hideSatelliteArrow(arrow);
    return;
  }
  dir.normalize();
  const length = 3.2;
  const end = dir.clone().multiplyScalar(length);
  if (!Number.isFinite(end.x) || !Number.isFinite(end.y) || !Number.isFinite(end.z)) {
    hideSatelliteArrow(arrow);
    return;
  }
  try {
    arrow.lineGeometry.setPositions([0, 0, 0, end.x, end.y, end.z]);
    arrow.line.computeLineDistances();
  } catch {
    hideSatelliteArrow(arrow);
    return;
  }
  arrow.tip.visible = true;
  arrow.tip.position.copy(end);
  const quat = new THREE.Quaternion().setFromUnitVectors(UP, dir);
  arrow.tip.quaternion.copy(quat);
}

/* ---------- Disposal ---------- */

export function disposeObject(root: THREE.Object3D) {
  root.traverse((obj) => {
    const anyObj = obj as THREE.Object3D & {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (anyObj.geometry && typeof anyObj.geometry.dispose === 'function') {
      anyObj.geometry.dispose();
    }
    const mat = anyObj.material;
    if (Array.isArray(mat)) {
      for (const m of mat) m.dispose();
    } else if (mat) {
      mat.dispose();
    }
  });
}
