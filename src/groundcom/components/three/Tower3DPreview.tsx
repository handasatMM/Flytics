import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { buildStage, buildPlane, disposeObject } from '../../../components/three/Aircraft3DPreview';
import { useGroundComStore, getAircraftWindowBounds } from '../../features/aircraft/store';
import { lerpPosition, sampleAngle, sampleScalar } from '../../../lib/math/interpolate';
import { geoGroundStationUnitEnu, enuFromElevationAzimuthDeg } from '../../../lib/math/satellite';
import { resolveActiveTower } from '../../lib/towerLink';
import { vec3 } from 'gl-matrix';

type Props = { aircraftId: string | null };

/*
 * Forked from the base app's Aircraft3DPreview.tsx — same plane model and
 * ground stage (reused directly via buildStage/buildPlane/disposeObject, not
 * duplicated), with the satellite line-of-sight arrow replaced by a real
 * tower object plus two independent antenna-angle arrows:
 *   - the tower's own MEASURED pointing angle at the aircraft
 *     (gndAntennaElevation/gndAntennaAzimuth)
 *   - the aircraft's own COMMANDED pointing angle
 *     (adtAntennaElevationCmd/adtAntennaAzimuthInd)
 * Drawn independently rather than derived from each other, so a real
 * pointing mismatch between them is visible rather than assumed away.
 *
 * The scene is stylized, not to real scale (see Aircraft3DPreview.tsx's own
 * comment on this) — the tower is placed at a fixed artistic distance in the
 * REAL direction toward it (via geoGroundStationUnitEnu), the same trick the
 * satellite arrow already used for its own fixed-length ray.
 */

const UP = new THREE.Vector3(0, 1, 0);
const DEFAULT_COLOR = '#3498db';
const TOWER_DISTANCE = 3.0;
const GROUND_ARROW_LENGTH = 1.0;
const AIRCRAFT_ARROW_LENGTH = 1.3;
const GROUND_ARROW_COLOR = '#22d3ee';
const AIRCRAFT_ARROW_COLOR = '#f59e0b';

export function Tower3DPreview({ aircraftId }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const aircraftIdRef = useRef<string | null>(aircraftId);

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

    const tower = buildTower();
    scene.add(tower.group);

    const groundArrow = buildAngleArrow(GROUND_ARROW_COLOR);
    scene.add(groundArrow.group);

    const aircraftArrow = buildAngleArrow(AIRCRAFT_ARROW_COLOR);
    scene.add(aircraftArrow.group);

    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      groundArrow.lineMaterial.resolution.set(w, h);
      aircraftArrow.lineMaterial.resolution.set(w, h);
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

      const desired =
        (id ? useGroundComStore.getState().aircraft[id]?.color : null) ?? DEFAULT_COLOR;
      if (desired !== lastColorHex) {
        lastColorHex = desired;
        const c = new THREE.Color(desired);
        for (const m of plane.bodyMaterials) m.color.copy(c);
      }

      let sample: {
        lat: number; lon: number; altFt: number;
        gndAntennaElevation: number; gndAntennaAzimuth: number;
        adtAntennaElevationCmd: number; adtAntennaAzimuthInd: number;
        tower: ReturnType<typeof resolveActiveTower>;
      } | null = null;

      if (id) {
        const a = useGroundComStore.getState().aircraft[id];
        if (!a) {
          plane.group.visible = false;
        } else {
          const t0 = a.raw.timeSec[0];
          const t1 = a.raw.timeSec[a.raw.timeSec.length - 1];
          const el = useGroundComStore.getState().playbackSec[id] ?? 0;
          const t = t0 + el;
          const [wStart, wEnd] = getAircraftWindowBounds(id, t1 - t0);
          if (el < wStart || el > wEnd) {
            plane.group.visible = false;
          } else {
            plane.group.visible = true;
            const { i, alpha } = lerpPosition(a.raw.timeSec, t);
            const heading = sampleAngle(a.raw.heading, i, alpha);
            const pitch = sampleScalar(a.raw.pitch, i, alpha);
            const roll = sampleScalar(a.raw.roll, i, alpha);
            const pr = Number.isFinite(pitch) ? pitch : 0;
            const hd = Number.isFinite(heading) ? heading : 0;
            const rl = Number.isFinite(roll) ? roll : 0;
            plane.group.rotation.set(
              THREE.MathUtils.degToRad(pr),
              THREE.MathUtils.degToRad(-hd),
              THREE.MathUtils.degToRad(-rl),
              'YXZ',
            );

            sample = {
              lat: sampleScalar(a.raw.lat, i, alpha),
              lon: sampleScalar(a.raw.lon, i, alpha),
              altFt: sampleScalar(a.raw.altitude, i, alpha),
              gndAntennaElevation: sampleScalar(a.raw.gndAntennaElevation, i, alpha),
              gndAntennaAzimuth: sampleAngle(a.raw.gndAntennaAzimuth, i, alpha),
              adtAntennaElevationCmd: sampleScalar(a.raw.adtAntennaElevationCmd, i, alpha),
              adtAntennaAzimuthInd: sampleAngle(a.raw.adtAntennaAzimuthInd, i, alpha),
              tower: resolveActiveTower(useGroundComStore.getState().towers, a.raw.gndStationCmd[i]),
            };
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

      updateTowerAndArrows(tower, groundArrow, aircraftArrow, sample);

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
      tower.dispose();
      groundArrow.dispose();
      aircraftArrow.dispose();
      disposeObject(scene);
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, []);

  return <div ref={hostRef} className="three-preview" />;
}

/* ---------- Tower model ---------- */

type TowerHandles = { group: THREE.Group; dispose: () => void };

function buildTower(): TowerHandles {
  const group = new THREE.Group();
  group.visible = false;

  const steel = new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.7, roughness: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: '#1f2937', metalness: 0.5, roughness: 0.6 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.06, 12), dark);
  base.position.set(0, 0.03, 0);
  group.add(base);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.6, 8), steel);
  mast.position.set(0, 0.36, 0);
  mast.castShadow = true;
  group.add(mast);

  // Small dish, tilted to read as a directional antenna rather than a plain cap.
  const dish = new THREE.Mesh(
    new THREE.SphereGeometry(0.09, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.3, roughness: 0.5, side: THREE.DoubleSide }),
  );
  dish.position.set(0, 0.62, 0);
  dish.rotation.x = Math.PI / 2.6;
  dish.castShadow = true;
  group.add(dish);

  const beaconMat = new THREE.MeshStandardMaterial({
    color: '#ef4444', emissive: '#ef4444', emissiveIntensity: 0.8, toneMapped: false,
  });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.025, 10, 10), beaconMat);
  beacon.position.set(0, 0.68, 0);
  group.add(beacon);

  return { group, dispose: () => disposeObject(group) };
}

/* ---------- Angle arrows (ground-measured / aircraft-commanded) ---------- */

type ArrowHandles = {
  group: THREE.Group;
  line: Line2;
  lineGeometry: LineGeometry;
  lineMaterial: LineMaterial;
  tip: THREE.Group;
  dispose: () => void;
};

function buildAngleArrow(colorHex: string): ArrowHandles {
  const group = new THREE.Group();

  const lineGeometry = new LineGeometry();
  lineGeometry.setPositions([0, 0, 0, 0, 0, 0]);
  const lineMaterial = new LineMaterial({
    color: new THREE.Color(colorHex).getHex(),
    linewidth: 2,
    transparent: true,
    opacity: 0.9,
    worldUnits: false,
  });
  lineMaterial.resolution.set(1, 1);
  const line = new Line2(lineGeometry, lineMaterial);
  line.computeLineDistances();
  group.add(line);

  const tip = new THREE.Group();
  tip.visible = false;
  const tipMesh = new THREE.Mesh(
    new THREE.ConeGeometry(0.05, 0.14, 14),
    new THREE.MeshStandardMaterial({
      color: colorHex, emissive: colorHex, emissiveIntensity: 0.6, toneMapped: false,
    }),
  );
  tip.add(tipMesh);
  group.add(tip);

  return {
    group, line, lineGeometry, lineMaterial, tip,
    dispose: () => {
      lineGeometry.dispose();
      lineMaterial.dispose();
      disposeObject(group);
    },
  };
}

function hideArrow(arrow: ArrowHandles) {
  arrow.tip.visible = false;
  arrow.lineGeometry.setPositions([0, 0, 0, 0, 0, 0]);
  arrow.line.computeLineDistances();
}

/** ENU (E=+X, N=+Y, U=+Z) → preview world (X=+X, Y=+Up, Z=+S i.e. -N) — same
 * mapping the base app's satellite arrow uses. */
function enuToWorld(v: vec3): THREE.Vector3 {
  return new THREE.Vector3(v[0], v[2], -v[1]);
}

function setArrow(arrow: ArrowHandles, origin: THREE.Vector3, dir: THREE.Vector3, length: number) {
  if (!Number.isFinite(dir.x) || !Number.isFinite(dir.y) || !Number.isFinite(dir.z) || dir.lengthSq() < 1e-12) {
    hideArrow(arrow);
    return;
  }
  dir.normalize();
  const end = origin.clone().add(dir.clone().multiplyScalar(length));
  if (!Number.isFinite(end.x) || !Number.isFinite(end.y) || !Number.isFinite(end.z)) {
    hideArrow(arrow);
    return;
  }
  try {
    arrow.lineGeometry.setPositions([origin.x, origin.y, origin.z, end.x, end.y, end.z]);
    arrow.line.computeLineDistances();
  } catch {
    hideArrow(arrow);
    return;
  }
  arrow.tip.visible = true;
  arrow.tip.position.copy(end);
  arrow.tip.quaternion.copy(new THREE.Quaternion().setFromUnitVectors(UP, dir));
}

function updateTowerAndArrows(
  tower: TowerHandles,
  groundArrow: ArrowHandles,
  aircraftArrow: ArrowHandles,
  sample: {
    lat: number; lon: number; altFt: number;
    gndAntennaElevation: number; gndAntennaAzimuth: number;
    adtAntennaElevationCmd: number; adtAntennaAzimuthInd: number;
    tower: { lat: number; lon: number } | null;
  } | null,
) {
  if (!sample || !sample.tower || !Number.isFinite(sample.lat) || !Number.isFinite(sample.lon)) {
    tower.group.visible = false;
    hideArrow(groundArrow);
    hideArrow(aircraftArrow);
    return;
  }

  const altKm = (Number.isFinite(sample.altFt) ? sample.altFt : 0) * 0.0003048;
  const dirToTower = geoGroundStationUnitEnu(
    sample.lat, sample.lon, altKm, sample.tower.lat, sample.tower.lon, 0,
  );
  const towerWorldDir = enuToWorld(dirToTower);
  if (towerWorldDir.lengthSq() < 1e-12) {
    tower.group.visible = false;
    hideArrow(groundArrow);
    hideArrow(aircraftArrow);
    return;
  }
  towerWorldDir.normalize();
  const towerPos = towerWorldDir.clone().multiplyScalar(TOWER_DISTANCE);
  tower.group.visible = true;
  tower.group.position.copy(towerPos);
  // Face the tower's mast/dish assembly back toward the aircraft, so it
  // reads as "aimed this way" rather than a fixed prop.
  tower.group.lookAt(0, towerPos.y, 0);

  // Ground arrow: from the tower's placed position, in the direction its OWN
  // measured angle reports — independent of towerWorldDir, so a pointing
  // error shows up as this arrow visibly NOT aiming back at the aircraft.
  const groundDir = enuFromElevationAzimuthDeg(sample.gndAntennaElevation, sample.gndAntennaAzimuth);
  setArrow(groundArrow, towerPos, enuToWorld(groundDir), GROUND_ARROW_LENGTH);

  // Aircraft arrow: from the plane's origin, in the direction its own
  // commanded angle reports.
  const aircraftDir = enuFromElevationAzimuthDeg(sample.adtAntennaElevationCmd, sample.adtAntennaAzimuthInd);
  setArrow(aircraftArrow, new THREE.Vector3(0, 0, 0), enuToWorld(aircraftDir), AIRCRAFT_ARROW_LENGTH);
}
