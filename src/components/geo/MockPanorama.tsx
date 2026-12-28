import { KeyboardEvent, PointerEvent, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Minus, Plus, RotateCcw } from 'lucide-react';
import type { GeoMode } from '../../lib/geo/config';
import type { GeoScene } from '../../services/geoService';

/** Deterministic pseudo-random numbers from a string seed (mulberry32 over a simple string hash). */
function seededRandom(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ZOOMS = [1, 1.5, 2, 3];
const HUES = ['fill-slate-500', 'fill-slate-600', 'fill-stone-500', 'fill-zinc-500', 'fill-neutral-600', 'fill-slate-400'];

export interface MockPanoramaProps {
  scene: GeoScene;
  mode: GeoMode;
}

/**
 * Test-mode stand-in for Street View: a generated scene (no imagery, no location information). It honours the
 * three modes so the game flow can be played and tested without a Google key or costs.
 */
export function MockPanorama({ scene, mode }: MockPanoramaProps) {
  const canMove = mode === 'move';
  const canLook = mode !== 'nmpz';
  const [heading, setHeading] = useState(scene.heading);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [step, setStep] = useState(0);
  const drag = useRef<{ x: number; heading: number } | null>(null);
  const fov = 90 / ZOOMS[zoomIndex];

  const buildings = useMemo(() => {
    const random = seededRandom(`${scene.panoRef}:${step}`);
    return Array.from({ length: 28 }, (_, i) => ({
      angle: i * (360 / 28) + random() * 6,
      width: 6 + random() * 9,
      height: 18 + random() * 45,
      hue: HUES[Math.floor(random() * HUES.length)],
      windows: random() > 0.35,
    }));
  }, [scene.panoRef, step]);

  const turn = (delta: number) => setHeading((h) => (((h + delta) % 360) + 360) % 360);
  const zoom = (delta: number) => setZoomIndex((z) => Math.max(0, Math.min(ZOOMS.length - 1, z + delta)));
  const reset = () => {
    setHeading(scene.heading);
    setZoomIndex(0);
    setStep(0);
  };

  // Handlers only exist where the mode allows the action: NMPZ has none at all.
  const lookHandlers = canLook ? {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      drag.current = { x: event.clientX, heading };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (!drag.current) return;
      const width = event.currentTarget.getBoundingClientRect().width || 1;
      const delta = -((event.clientX - drag.current.x) / width) * fov;
      setHeading((((drag.current.heading + delta) % 360) + 360) % 360);
    },
    onPointerUp: () => { drag.current = null; },
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      const key = event.key.toLowerCase();
      if (key === 'arrowleft' || key === 'a') turn(-10);
      else if (key === 'arrowright' || key === 'd') turn(10);
      else if (key === '+' || key === '=') zoom(1);
      else if (key === '-') zoom(-1);
      else if (canMove && (key === 'arrowup' || key === 'w')) setStep((s) => s + 1);
      else if (canMove && (key === 'arrowdown' || key === 's')) setStep((s) => s - 1);
      else return;
      event.preventDefault();
    },
    tabIndex: 0,
  } : {};

  // Two copies of the 360° strip so the view wraps around.
  const left = heading - fov / 2;
  const compass = [['N', 0], ['O', 90], ['S', 180], ['W', 270]] as const;

  return (
    <div className="relative h-full w-full overflow-hidden bg-ink-950" data-testid="mock-panorama" data-mode={mode}>
      <div
        className={`h-full w-full outline-none focus-visible:ring-2 focus-visible:ring-sky-300 ${canLook ? 'cursor-grab touch-none' : 'cursor-default'}`}
        role="img"
        aria-label={`Testansicht im Modus ${mode === 'move' ? 'Move' : mode === 'no_move' ? 'No Move' : 'NMPZ'}`}
        {...lookHandlers}
      >
        <svg className="h-full w-full" viewBox={`${left} 0 ${fov} 100`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="geo-mock-sky" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" style={{ stopColor: 'rgb(var(--ink-800))' }} />
              <stop offset="1" style={{ stopColor: 'rgb(var(--neon-blue) / 0.35)' }} />
            </linearGradient>
          </defs>
          {[-360, 0, 360].map((offset) => (
            <g key={offset} transform={`translate(${offset} 0)`}>
              <rect x={0} y={0} width={360} height={62} fill="url(#geo-mock-sky)" />
              <rect x={0} y={62} width={360} height={38} className="fill-ink-800" />
              <rect x={0} y={78} width={360} height={6} className="fill-ink-700" />
              {buildings.map((b) => (
                <g key={b.angle}>
                  <rect x={b.angle} y={62 - b.height * 0.6} width={b.width} height={b.height * 0.6} className={b.hue} opacity={0.8} />
                  {b.windows && <rect x={b.angle + b.width * 0.2} y={62 - b.height * 0.5} width={b.width * 0.6} height={b.height * 0.3} className="fill-amber-200/20" />}
                </g>
              ))}
              {compass.map(([label, angle]) => (
                <text key={label} x={angle} y={95} fontSize={4} textAnchor="middle" className="fill-slate-400">{label}</text>
              ))}
            </g>
          ))}
        </svg>
      </div>
      <p className="pointer-events-none absolute left-3 top-3 max-w-[16rem] rounded-lg bg-amber-300/15 px-2.5 py-1.5 text-[11px] font-medium text-amber-100 ring-1 ring-amber-200/20">
        Testmodus: generierte Szene, kein echtes Street View
      </p>
      {canLook && (
        <div className="absolute bottom-3 left-3 flex gap-1">
          <button type="button" className="grid h-10 w-10 place-items-center rounded-lg bg-ink-900/90 text-white ring-1 ring-white/10" aria-label="Hineinzoomen" onClick={() => zoom(1)}><Plus size={16} /></button>
          <button type="button" className="grid h-10 w-10 place-items-center rounded-lg bg-ink-900/90 text-white ring-1 ring-white/10" aria-label="Herauszoomen" onClick={() => zoom(-1)}><Minus size={16} /></button>
          {canMove && (
            <>
              <button type="button" className="grid h-10 w-10 place-items-center rounded-lg bg-ink-900/90 text-white ring-1 ring-white/10" aria-label="Vorwärts bewegen" onClick={() => setStep((s) => s + 1)}><ArrowUp size={16} /></button>
              <button type="button" className="grid h-10 w-10 place-items-center rounded-lg bg-ink-900/90 text-white ring-1 ring-white/10" aria-label="Rückwärts bewegen" onClick={() => setStep((s) => s - 1)}><ArrowDown size={16} /></button>
            </>
          )}
          <button type="button" className="grid h-10 w-10 place-items-center rounded-lg bg-ink-900/90 text-white ring-1 ring-white/10" aria-label="Zurück zum Start" onClick={reset}><RotateCcw size={16} /></button>
        </div>
      )}
      <span className="sr-only" aria-live="polite">{canMove ? `Position ${step}` : ''}</span>
    </div>
  );
}
