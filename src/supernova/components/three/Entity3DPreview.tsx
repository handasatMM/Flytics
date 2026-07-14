import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { useSupernovaStore, getSupernovaWindowBounds } from '../../features/aircraft/store';
import { lerpPosition, sampleAngle, sampleScalar } from '../../../lib/math/interpolate';
import { buildStage, buildPlane, disposeObject } from '../../../components/three/Aircraft3DPreview';

type Props = { aircraftId: string | null };

/**
 * 3D pose preview for a Supernova entity — reuses the satellite-comms app's plane
 * model/ground stage verbatim. No satellite line-of-sight arrow here (Supernova has
 * no satellite-geometry concept); heading/pitch come from the derived
 * course-over-ground and climb-angle columns instead of real attitude data, and roll
 * is always 0 (no roll data in this schema at all).
 */
const DEFAULT_COLOR = '#3498db';

export function Entity3DPreview({ aircraftId }: Props) {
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

    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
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
        (id ? useSupernovaStore.getState().aircraft[id]?.color : null) ?? DEFAULT_COLOR;
      if (desired !== lastColorHex) {
        lastColorHex = desired;
        const c = new THREE.Color(desired);
        for (const m of plane.bodyMaterials) m.color.copy(c);
      }

      if (id) {
        const a = useSupernovaStore.getState().aircraft[id];
        if (!a) {
          plane.group.visible = false;
        } else {
          const t0 = a.raw.timeSec[0];
          const t1 = a.raw.timeSec[a.raw.timeSec.length - 1];
          const playbackElapsed = useSupernovaStore.getState().playbackSec[id] ?? 0;
          const t = t0 + playbackElapsed;
          const [wStart, wEnd] = getSupernovaWindowBounds(id, t1 - t0);
          if (playbackElapsed < wStart || playbackElapsed > wEnd) {
            plane.group.visible = false;
          } else {
            plane.group.visible = true;
            const { i, alpha } = lerpPosition(a.raw.timeSec, t);
            const heading = sampleAngle(a.derived.headingDeg, i, alpha);
            const pitch = sampleScalar(a.derived.pitchDeg, i, alpha);
            const hd = Number.isFinite(heading) ? heading : 0;
            const pr = Number.isFinite(pitch) ? pitch : 0;
            // Same YXZ convention as the satellite-comms preview; roll is always 0 —
            // this schema has no roll data.
            plane.group.rotation.set(
              THREE.MathUtils.degToRad(pr),
              THREE.MathUtils.degToRad(-hd),
              0,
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
      disposeObject(scene);
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, []);

  return <div ref={hostRef} className="three-preview" />;
}
