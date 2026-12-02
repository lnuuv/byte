import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

/**
 * Decorative hero scene: a fanned stack of "report pages" whose evidence lines are marked with
 * highlighter strips, beside three ascending P/M/D bars. Procedural geometry only; ~10 draw calls.
 * The parent decides whether 3D is appropriate and provides a static fallback.
 */
export interface HeroPalette {
  paper: string;
  ink: string;
  highlight: string;
  primary: string;
  primarySoft: string;
  accent: string;
  shadow: string;
}

const PAGE_W = 1.9;
const PAGE_H = 2.55;
const PAGES = [
  { x: -0.55, y: 0.05, z: -0.45, rz: 0.09, ry: 0.18 },
  { x: -0.25, y: 0.0, z: -0.2, rz: 0.03, ry: 0.12 },
  { x: 0.05, y: -0.05, z: 0.05, rz: -0.035, ry: 0.06 },
];
const LINES_PER_PAGE = 13;
// Lines (by page, line index) that carry an evidence highlight.
const HIGHLIGHTS: Array<[number, number, number]> = [
  [2, 3, 0.72], [2, 7, 0.55], [2, 10, 0.86], [1, 5, 0.6], [0, 8, 0.5],
];

function lineLayout(page: number, line: number) {
  const top = PAGE_H / 2 - 0.42;
  const y = top - line * 0.15;
  // Ragged line lengths, deterministic per page/line (RTL: aligned to the right edge).
  const len = line === 0 ? 0.9 : 0.95 + ((page * 7 + line * 13) % 9) / 14;
  const width = Math.min(len, PAGE_W - 0.36);
  return { y, width, x: PAGE_W / 2 - 0.18 - width / 2 };
}

function ShadowPlane({ color }: { color: string }) {
  const texture = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    grad.addColorStop(0, 'rgba(0,0,0,0.55)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }, []);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0.1, -1.55, -0.1]} scale={[4.6, 2.2, 1]}>
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial map={texture} color={color} transparent depthWrite={false} opacity={0.5} />
    </mesh>
  );
}

function Pages({ palette, reduced }: { palette: HeroPalette; reduced: boolean }) {
  const group = useRef<THREE.Group>(null);
  const lines = useRef<THREE.InstancedMesh>(null);
  const marks = useRef<THREE.InstancedMesh>(null);
  const intro = useRef(reduced ? 1 : 0);
  const { pointer } = useThree();
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const pageMatrices = useMemo(() => PAGES.map((p) => {
    const o = new THREE.Object3D();
    o.position.set(p.x, p.y, p.z);
    o.rotation.set(0, p.ry, p.rz);
    o.updateMatrix();
    return o.matrix.clone();
  }), []);

  const writeInstances = (progress: number) => {
    const L = lines.current;
    const M = marks.current;
    if (!L || !M) return;
    let i = 0;
    PAGES.forEach((_, pi) => {
      for (let li = 0; li < LINES_PER_PAGE; li++) {
        const { y, width, x } = lineLayout(pi, li);
        tmp.position.set(x, y, 0.0125);
        tmp.rotation.set(0, 0, 0);
        tmp.scale.set(width, li === 0 ? 0.06 : 0.032, 1);
        tmp.updateMatrix();
        tmp.matrix.premultiply(pageMatrices[pi]!);
        L.setMatrixAt(i++, tmp.matrix);
      }
    });
    L.instanceMatrix.needsUpdate = true;
    HIGHLIGHTS.forEach(([pi, li, frac], k) => {
      const { y, width } = lineLayout(pi, li);
      const local = Math.max(0, Math.min(1, progress * 1.6 - k * 0.18));
      const eased = 1 - Math.pow(1 - local, 3);
      const w = width * frac * Math.max(eased, 0.0001);
      // Highlights grow from the right edge (start of an Arabic line).
      tmp.position.set(PAGE_W / 2 - 0.18 - w / 2, y, 0.0105);
      tmp.rotation.set(0, 0, 0);
      tmp.scale.set(w + 0.04, 0.11, 1);
      tmp.updateMatrix();
      tmp.matrix.premultiply(pageMatrices[pi]!);
      M.setMatrixAt(k, tmp.matrix);
    });
    M.instanceMatrix.needsUpdate = true;
  };

  useEffect(() => writeInstances(intro.current), []); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((state, delta) => {
    const g = group.current;
    if (!g) return;
    if (intro.current < 1) {
      intro.current = Math.min(1, intro.current + delta / 1.8);
      writeInstances(intro.current);
    }
    if (reduced) return;
    const t = state.clock.elapsedTime;
    const targetY = pointer.x * 0.12 - 0.22;
    const targetX = -pointer.y * 0.08 + 0.06;
    const k = 1 - Math.exp(-delta * 3);
    g.rotation.y += (targetY - g.rotation.y) * k;
    g.rotation.x += (targetX - g.rotation.x) * k;
    g.position.y = Math.sin(t * 0.6) * 0.04;
  });

  const pageGeo = useMemo(() => new THREE.BoxGeometry(PAGE_W, PAGE_H, 0.018), []);
  const unitPlane = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  useEffect(() => () => { pageGeo.dispose(); unitPlane.dispose(); }, [pageGeo, unitPlane]);

  return (
    <group ref={group} rotation={[0.06, -0.22, 0]} position={[-0.3, 0, 0]}>
      {PAGES.map((p, i) => (
        <mesh key={i} geometry={pageGeo} position={[p.x, p.y, p.z]} rotation={[0, p.ry, p.rz]}>
          <meshStandardMaterial color={palette.paper} roughness={0.92} metalness={0} />
        </mesh>
      ))}
      <instancedMesh ref={lines} args={[unitPlane, undefined, PAGES.length * LINES_PER_PAGE]} frustumCulled={false}>
        <meshBasicMaterial color={palette.ink} transparent opacity={0.42} depthWrite={false} />
      </instancedMesh>
      <instancedMesh ref={marks} args={[unitPlane, undefined, HIGHLIGHTS.length]} frustumCulled={false}>
        <meshBasicMaterial color={palette.highlight} transparent opacity={0.62} depthWrite={false} />
      </instancedMesh>
      <Bars palette={palette} />
    </group>
  );
}

function Bars({ palette }: { palette: HeroPalette }) {
  const geo = useMemo(() => new THREE.BoxGeometry(0.34, 1, 0.34), []);
  useEffect(() => () => geo.dispose(), [geo]);
  const bars = [
    { h: 0.75, color: palette.primarySoft },
    { h: 1.25, color: palette.primarySoft },
    { h: 1.85, color: palette.accent },
  ];
  return (
    <group position={[1.55, -1.5, 0.35]} rotation={[0, -0.35, 0]}>
      {bars.map((b, i) => (
        <mesh key={i} geometry={geo} position={[i * 0.46, b.h / 2, 0]} scale={[1, b.h, 1]}>
          <meshStandardMaterial color={b.color} roughness={0.55} metalness={0.05} />
        </mesh>
      ))}
      <mesh position={[0.46, -0.03, 0]}>
        <boxGeometry args={[1.5, 0.06, 0.6]} />
        <meshStandardMaterial color={palette.primary} roughness={0.6} />
      </mesh>
    </group>
  );
}

export default function Hero3D({ palette, reduced, onContextLost }: { palette: HeroPalette; reduced: boolean; onContextLost: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(Boolean(e?.isIntersecting)), { threshold: 0.01 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={container} className="absolute inset-0" aria-hidden>
      <Canvas
        dpr={[1, 1.75]}
        frameloop={visible ? (reduced ? 'demand' : 'always') : 'never'}
        camera={{ position: [0, 0.15, 7.4], fov: 36 }}
        gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}
        onCreated={({ gl }) => {
          gl.outputColorSpace = THREE.SRGBColorSpace;
          gl.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); onContextLost(); }, { once: true });
        }}
      >
        <ambientLight intensity={1.6} />
        <directionalLight position={[3, 4, 5]} intensity={1.8} />
        <directionalLight position={[-4, 1, 2]} intensity={0.5} />
        <Pages palette={palette} reduced={reduced} />
        <ShadowPlane color={palette.shadow} />
      </Canvas>
    </div>
  );
}
