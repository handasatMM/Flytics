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
import {
  parseAntennaSelection, ANTENNA_ACTIVE_COLOR, ANTENNA_IDLE_COLOR,
  ANTENNA_ACTIVE_EMISSIVE, ANTENNA_IDLE_EMISSIVE,
} from '../../lib/antenna';
import type { AntennaSelection } from '../../lib/antenna';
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

/* The ground antenna stands ON the ground, and the aircraft is above it, so
 * the elevation angle between them is something you can read off the screen
 * instead of having to take on trust.
 *
 * buildStage() puts the ground plane at y = -1 and the aircraft sits at the
 * origin, so the vertical separation is fixed at 1 unit. That leaves the
 * HORIZONTAL distance as the only free parameter, and it is what carries the
 * angle: placing the antenna at height/tan(elevation) makes the line from the
 * antenna up to the aircraft sit at the true elevation angle.
 *
 * The angle comes from real geometry - the aircraft's lat/lon/altitude against
 * the tower's position - and deliberately NOT from the reported
 * gndAntennaElevation. This whole view exists to show where the two ends think
 * they are pointing versus where the aircraft actually is; if the scene were
 * built from the reported angle, the reported-angle arrow would point exactly
 * at the aircraft by construction and every pointing error would become
 * invisible at the precise moment it mattered. */
const GROUND_Y = -1;                     // must match buildStage()
const PLANE_HEIGHT = 0 - GROUND_Y;
/* Below about 13 degrees the true distance runs off the 5-unit ground disc, so
 * it is clamped and the drawn angle then reads steeper than reality. Clamping
 * is the lesser evil: the alternative puts the antenna outside the scene where
 * it cannot be seen at all. */
const TOWER_MAX_DISTANCE = 4.2;
const TOWER_MIN_DISTANCE = 0.12;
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
    scene.fog = new THREE.Fog('#070b10', 13, 30);

    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.set(4.6, 3.0, 5.6);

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

    const antennas = buildAircraftAntennas(plane.group);

    const tower = buildTower();
    scene.add(tower.group);

    const groundArrow = buildAngleArrow(GROUND_ARROW_COLOR);
    scene.add(groundArrow.group);

    const aircraftArrow = buildAngleArrow(AIRCRAFT_ARROW_COLOR);
    scene.add(aircraftArrow.group);

    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      // `updateStyle` left at its default (true) on purpose. Passing false
      // sets only the canvas's width/height ATTRIBUTES, which three multiplies
      // by the pixel ratio - with no CSS size to constrain it, the canvas then
      // lays out at that backing-store size. At a 1.75 pixel ratio a 601x246
      // host was holding a 1048x427 canvas, and `.three-preview`'s overflow:
      // hidden quietly cropped away the outer 40% of every frame. That is why
      // the ground antenna could sit "off screen" while being perfectly well
      // placed in the scene.
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      groundArrow.lineMaterial.resolution.set(w, h);
      aircraftArrow.lineMaterial.resolution.set(w, h);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const clock = new THREE.Clock();
    const desiredTarget = new THREE.Vector3();
    const panDelta = new THREE.Vector3();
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
        antSelect: AntennaSelection | null;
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
              // Not interpolated: a selection is a state, and there is no
              // halfway between the top antenna and the bottom one. The sample
              // at or before the playback head is the one that is true now.
              antSelect: parseAntennaSelection(a.raw.antSelectInd[i]),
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

      antennas.setSelection(sample ? sample.antSelect : null);
      updateTowerAndArrows(tower, groundArrow, aircraftArrow, sample);

      /* Keep both ends of the angle on screen.
       *
       * The antenna is no longer at a fixed distance - it stands where the
       * real elevation angle puts it, which at a shallow angle is most of the
       * way across the ground disc. Aiming the orbit at the origin, as this
       * did when the tower floated at a fixed 3 units, leaves the antenna off
       * the edge of the frame exactly when the angle is most interesting.
       *
       * So the view centres between the aircraft and the antenna. The camera
       * is moved by the same delta as the target, which pans the view without
       * touching the direction or distance the user has orbited to - it stays
       * their camera, pointed somewhere more useful. Eased, so a change of
       * antenna or a fast seek glides instead of snapping. */
      if (tower.group.visible) {
        desiredTarget.copy(tower.group.position).multiplyScalar(0.5);
      } else {
        desiredTarget.set(0, 0, 0);
      }
      panDelta.copy(desiredTarget).sub(controls.target).multiplyScalar(0.06);
      if (panDelta.lengthSq() > 1e-10) {
        controls.target.add(panDelta);
        camera.position.add(panDelta);
      }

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

/* ---------- Ground antenna model ---------- */

/* A real dish on a real mount, not a stick with a cap on it. The parts carry
 * meaning, so they are modelled rather than suggested: the pad fixes it to the
 * ground, the yoke is what lets it move in elevation, and the dish is the
 * thing whose aim the rest of this view is about. The dish is a separate
 * sub-group precisely so it can be aimed independently of the structure
 * holding it up - the pedestal always stands upright, the dish turns. */

type TowerHandles = {
  group: THREE.Group;
  /** Aimed every frame at the REPORTED pointing angle, so a dish visibly not
   * facing the aircraft is a pointing error you can see rather than infer. */
  dish: THREE.Group;
  /** Height of the dish pivot above the antenna's base, so the ground-angle
   * arrow can leave the dish instead of the dirt under it. */
  feedLocalY: number;
  dispose: () => void;
};

const DISH_RADIUS = 0.26;
const DISH_FOCAL = 0.22;
/** Depth of the bowl at its rim, from the parabola y = r^2 / (4f). */
const DISH_DEPTH = (DISH_RADIUS * DISH_RADIUS) / (4 * DISH_FOCAL);
const YOKE_HEIGHT = 0.46;

/** A cylinder stretched between two points - used for the feed struts, which
 * run at angles no primitive gives for free. */
function strutBetween(a: THREE.Vector3, b: THREE.Vector3, radius: number, mat: THREE.Material): THREE.Mesh {
  const dir = b.clone().sub(a);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 6), mat);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  // CylinderGeometry runs along +Y; point that at the far end.
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
  return mesh;
}

function buildTower(): TowerHandles {
  const group = new THREE.Group();
  group.visible = false;

  const steel = new THREE.MeshStandardMaterial({ color: '#94a3b8', metalness: 0.7, roughness: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: '#1f2937', metalness: 0.5, roughness: 0.6 });
  const concrete = new THREE.MeshStandardMaterial({ color: '#3f4855', metalness: 0.05, roughness: 0.95 });

  // Concrete pad - the part that says "this is bolted to the ground".
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.34, 0.05, 20), concrete);
  pad.position.set(0, 0.025, 0);
  pad.receiveShadow = true;
  group.add(pad);

  // Pedestal, with a visible azimuth bearing ring at its collar.
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.10, 0.30, 14), steel);
  pedestal.position.set(0, 0.20, 0);
  pedestal.castShadow = true;
  group.add(pedestal);

  const bearing = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.035, 18), dark);
  bearing.position.set(0, 0.355, 0);
  group.add(bearing);

  // Yoke: two arms carrying the elevation axis the dish pivots on.
  for (const x of [-0.11, 0.11]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.16, 0.05), steel);
    arm.position.set(x, YOKE_HEIGHT - 0.08, 0);
    arm.castShadow = true;
    group.add(arm);
  }

  /* ---- the dish itself, aimed independently of the mount ---- */
  const dish = new THREE.Group();
  dish.position.set(0, YOKE_HEIGHT, 0);
  group.add(dish);

  // An actual parabola rather than a sliced sphere - the silhouette is what
  // makes this read as a dish at a glance.
  const profile: THREE.Vector2[] = [];
  const STEPS = 14;
  for (let i = 0; i <= STEPS; i++) {
    const r = (i / STEPS) * DISH_RADIUS;
    profile.push(new THREE.Vector2(r, (r * r) / (4 * DISH_FOCAL)));
  }
  const reflectorGeo = new THREE.LatheGeometry(profile, 36);
  // Lathe bowls open along +Y; turn it to open along +Z, which is the axis
  // THREE's lookAt aims - so aiming the dish is one lookAt call.
  reflectorGeo.rotateX(Math.PI / 2);
  reflectorGeo.computeVertexNormals();
  const reflector = new THREE.Mesh(
    reflectorGeo,
    new THREE.MeshStandardMaterial({
      color: '#d7dee8', metalness: 0.35, roughness: 0.45, side: THREE.DoubleSide,
    }),
  );
  reflector.castShadow = true;
  dish.add(reflector);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(DISH_RADIUS, 0.013, 8, 40), steel);
  rim.position.set(0, 0, DISH_DEPTH);
  dish.add(rim);

  // Feed horn at the focus, held by three struts off the rim.
  const feed = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.045, 0.07, 10), dark);
  feed.position.set(0, 0, DISH_FOCAL);
  feed.rotation.x = Math.PI / 2;
  dish.add(feed);

  const focusPt = new THREE.Vector3(0, 0, DISH_FOCAL - 0.02);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    const rimPt = new THREE.Vector3(
      Math.cos(a) * DISH_RADIUS * 0.94, Math.sin(a) * DISH_RADIUS * 0.94, DISH_DEPTH,
    );
    dish.add(strutBetween(rimPt, focusPt, 0.006, steel));
  }

  // Back brace, so the dish has mass behind it instead of being a shell.
  const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.055, 0.12, 10), dark);
  brace.position.set(0, 0, -0.06);
  brace.rotation.x = Math.PI / 2;
  dish.add(brace);

  // Obstruction light on the yoke - a mast-top light would be wrong now that
  // there is no mast.
  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.022, 10, 10),
    new THREE.MeshStandardMaterial({
      color: '#ef4444', emissive: '#ef4444', emissiveIntensity: 0.8, toneMapped: false,
    }),
  );
  beacon.position.set(0, YOKE_HEIGHT + 0.10, 0);
  group.add(beacon);

  return { group, dish, feedLocalY: YOKE_HEIGHT, dispose: () => disposeObject(group) };
}

/* ---------- Aircraft antennas (antSelectInd) ---------- */

/* The two blades the antSelectInd column chooses between. They are added to
 * the plane's own group rather than to buildPlane() itself, because that model
 * is shared with the satcom and Supernova views, which have no such column and
 * no business growing antennas because this module needed them.
 *
 * Both are always drawn and only their colour changes, so a switch reads as
 * the link moving from one antenna to the other rather than as hardware
 * blinking in and out of existence. */

type AircraftAntennaHandles = {
  setSelection: (sel: AntennaSelection | null) => void;
};

function buildBladeGeometry(): THREE.ExtrudeGeometry {
  // Side profile of a comm blade: broad at the root, swept aft and tapered.
  const shape = new THREE.Shape();
  shape.moveTo(-0.085, 0);
  shape.lineTo(0.085, 0);
  shape.lineTo(0.054, 0.115);
  shape.lineTo(-0.032, 0.115);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.014, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2,
  });
  geo.translate(0, 0, -0.007);   // centre the thickness on the fuselage spine
  // Shape X becomes fore/aft (+Z is aft on this model) and the extrusion
  // becomes the blade's thin cross-section.
  geo.rotateY(-Math.PI / 2);
  return geo;
}

function buildAircraftAntennas(planeGroup: THREE.Group): AircraftAntennaHandles {
  const mkMat = () => new THREE.MeshStandardMaterial({
    color: ANTENNA_IDLE_COLOR,
    emissive: ANTENNA_ACTIVE_COLOR,
    emissiveIntensity: ANTENNA_IDLE_EMISSIVE,
    metalness: 0.4,
    roughness: 0.5,
    toneMapped: false,
  });

  const upMat = mkMat();
  const downMat = mkMat();
  const geo = buildBladeGeometry();

  // Top blade: aft of the canopy (z = -0.55), forward of the fin (z = 0.55).
  // The fuselage is about 0.17 in radius there, so it sits on the skin.
  const top = new THREE.Mesh(geo, upMat);
  top.position.set(0, 0.165, 0.02);
  top.castShadow = true;
  planeGroup.add(top);

  // Belly blade: deliberately BEHIND the wing. The wing root runs from z=-0.35
  // to z=0.45, and with it at z=0.18 the wing hid it from the default camera,
  // which looks down from about 20 degrees - so whenever the bottom antenna
  // was the live one, the view showed no green at all and read as "nothing
  // selected". Aft of the trailing edge it is visible without orbiting, and
  // still forward of the stabiliser at z=0.85.
  const bottom = new THREE.Mesh(geo, downMat);
  bottom.position.set(0, -0.145, 0.60);
  bottom.rotation.z = Math.PI;   // flips the blade under the belly
  bottom.castShadow = true;
  planeGroup.add(bottom);

  const paint = (mat: THREE.MeshStandardMaterial, live: boolean) => {
    mat.color.set(live ? ANTENNA_ACTIVE_COLOR : ANTENNA_IDLE_COLOR);
    mat.emissiveIntensity = live ? ANTENNA_ACTIVE_EMISSIVE : ANTENNA_IDLE_EMISSIVE;
  };

  return {
    // An unrecognised or missing value lights neither, rather than guessing.
    setSelection: (sel) => { paint(upMat, sel === 'up'); paint(downMat, sel === 'down'); },
  };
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

  // True elevation of the AIRCRAFT as seen from the antenna. dirToTower runs
  // aircraft -> antenna, so its Up component is negative when the aircraft is
  // above; negating it gives the angle the antenna has to look up through.
  const trueElevationRad = Math.asin(Math.max(-1, Math.min(1, -dirToTower[2])));

  // Horizontal bearing to the antenna, in world axes. Taking only E/N drops
  // the vertical part deliberately: height is fixed by the stage, and the
  // horizontal distance below is what carries the angle.
  const horizontal = new THREE.Vector3(dirToTower[0], 0, -dirToTower[1]);
  if (horizontal.lengthSq() < 1e-12) {
    // Directly overhead: no bearing to speak of, so put it straight below.
    horizontal.set(0, 0, 1);
  }
  horizontal.normalize();

  // The whole point of planting it: distance is chosen so the line from the
  // antenna up to the aircraft sits at the real elevation angle.
  let distance = trueElevationRad > 1e-4
    ? PLANE_HEIGHT / Math.tan(trueElevationRad)
    : TOWER_MAX_DISTANCE;
  if (!Number.isFinite(distance)) distance = TOWER_MAX_DISTANCE;
  distance = Math.min(TOWER_MAX_DISTANCE, Math.max(TOWER_MIN_DISTANCE, distance));

  const basePos = horizontal.multiplyScalar(distance);
  basePos.y = GROUND_Y;              // on the ground, never hovering over it
  tower.group.visible = true;
  tower.group.position.copy(basePos);
  // The mount stays upright - only the dish turns, below.
  tower.group.rotation.set(0, 0, 0);

  // The dish aims where the ground antenna REPORTS it is aiming, which is what
  // makes a pointing error visible: the dish misses the aircraft on screen.
  const groundDir = enuToWorld(
    enuFromElevationAzimuthDeg(sample.gndAntennaElevation, sample.gndAntennaAzimuth),
  );
  const feedPos = basePos.clone().setY(basePos.y + tower.feedLocalY);
  if (groundDir.lengthSq() > 1e-12) {
    groundDir.normalize();
    tower.dish.lookAt(feedPos.clone().add(groundDir));
  }

  // Ground arrow: leaves the dish along that same reported direction, so the
  // ray and the dish agree and only the aircraft can disagree with them.
  setArrow(groundArrow, feedPos, groundDir.clone(), GROUND_ARROW_LENGTH);

  // Aircraft arrow: from the plane's origin, in the direction its own
  // commanded angle reports.
  const aircraftDir = enuFromElevationAzimuthDeg(sample.adtAntennaElevationCmd, sample.adtAntennaAzimuthInd);
  setArrow(aircraftArrow, new THREE.Vector3(0, 0, 0), enuToWorld(aircraftDir), AIRCRAFT_ARROW_LENGTH);
}
