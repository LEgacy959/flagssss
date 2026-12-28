import { KeyboardEvent, PointerEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { WORLD_PATH, project, unproject } from '../../lib/geo/worldShapes';
import { GEO_MARKER_COLORS, clampLatitude, wrapLongitude } from '../../lib/geo/config';
import type { GuessMapProps } from './GuessMap';

interface View { x: number; y: number; w: number }

const FULL: View = { x: 0, y: 0, w: 360 };
const MIN_WIDTH = 4;

function clampView(view: View, aspect: number): View {
  const w = Math.max(MIN_WIDTH, Math.min(360, view.w));
  const h = w * aspect;
  const x = Math.max(0, Math.min(360 - w, view.x));
  const y = h >= 180 ? (180 - h) / 2 : Math.max(0, Math.min(180 - h, view.y));
  return { x, y, w };
}

/** Dependency-free world map for the mock provider (test mode). Drag to pan, wheel/buttons/keys to zoom. */
export function MockGuessMap({ marker, onPick, result, label }: GuessMapProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [aspect, setAspect] = useState(0.5);
  const [view, setView] = useState<View>(FULL);
  const drag = useRef<{ x: number; y: number; view: View; moved: boolean } | null>(null);
  const h = view.w * aspect;

  useEffect(() => {
    const element = svgRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setAspect(height / width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => setView((v) => clampView(v, aspect)), [aspect]);

  // Fit the result markers once a result is shown.
  useEffect(() => {
    if (!result) return;
    const points = [result.target, ...result.guesses.map((g) => g.position)].map((p) => project(p.lat, p.lng));
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const w = Math.max(20, (Math.max(...xs) - Math.min(...xs)) * 1.4, ((Math.max(...ys) - Math.min(...ys)) * 1.4) / aspect);
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2;
    const cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    setView(clampView({ x: cx - w / 2, y: cy - (w * aspect) / 2, w }, aspect));
  }, [result, aspect]);

  const zoom = useCallback((factor: number, center?: { x: number; y: number }) => {
    setView((v) => {
      const cx = center?.x ?? v.x + v.w / 2;
      const cy = center?.y ?? v.y + (v.w * aspect) / 2;
      const w = Math.max(MIN_WIDTH, Math.min(360, v.w * factor));
      const ratio = w / v.w;
      return clampView({ x: cx - (cx - v.x) * ratio, y: cy - (cy - v.y) * ratio, w }, aspect);
    });
  }, [aspect]);

  const toMap = (clientX: number, clientY: number) => {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: view.x + ((clientX - rect.left) / rect.width) * view.w, y: view.y + ((clientY - rect.top) / rect.height) * h };
  };

  useEffect(() => {
    const element = svgRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      setView((v) => {
        const vh = v.w * aspect;
        const cx = v.x + ((event.clientX - rect.left) / rect.width) * v.w;
        const cy = v.y + ((event.clientY - rect.top) / rect.height) * vh;
        const w = Math.max(MIN_WIDTH, Math.min(360, v.w * (event.deltaY > 0 ? 1.25 : 0.8)));
        const ratio = w / v.w;
        return clampView({ x: cx - (cx - v.x) * ratio, y: cy - (cy - v.y) * ratio, w }, aspect);
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [aspect]);

  const pick = (x: number, y: number) => {
    if (!onPick) return;
    const p = unproject(x, y);
    onPick({ lat: Math.round(clampLatitude(p.lat) * 1e5) / 1e5, lng: Math.round(wrapLongitude(p.lng) * 1e5) / 1e5 });
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    drag.current = { x: event.clientX, y: event.clientY, view, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const start = drag.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!start.moved && Math.hypot(dx, dy) < 5) return;
    start.moved = true;
    const rect = event.currentTarget.getBoundingClientRect();
    setView(clampView({ x: start.view.x - (dx / rect.width) * start.view.w, y: start.view.y - (dy / rect.height) * start.view.w * aspect, w: start.view.w }, aspect));
  };
  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    const start = drag.current;
    drag.current = null;
    if (start && !start.moved) {
      const p = toMap(event.clientX, event.clientY);
      pick(p.x, p.y);
    }
  };

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const step = view.w / 8;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[event.key]) {
      event.preventDefault();
      setView((v) => clampView({ x: v.x + moves[event.key][0], y: v.y + moves[event.key][1], w: v.w }, aspect));
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoom(0.7);
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      zoom(1 / 0.7);
    } else if ((event.key === 'Enter' || event.key === ' ') && onPick) {
      event.preventDefault();
      pick(view.x + view.w / 2, view.y + h / 2);
    }
  };

  const r = view.w / 90;
  const markerPoint = marker ? project(marker.lat, marker.lng) : null;
  const target = result ? project(result.target.lat, result.target.lng) : null;

  return (
    <div className="relative h-full w-full overflow-hidden bg-ink-950">
      <svg
        ref={svgRef}
        role="application"
        aria-label={`${label}. Pfeiltasten verschieben, Plus und Minus zoomen${onPick ? ', Eingabetaste setzt die Markierung in die Kartenmitte' : ''}.`}
        tabIndex={0}
        className={`peer h-full w-full touch-none select-none outline-none ${onPick ? 'cursor-crosshair' : 'cursor-grab'}`}
        viewBox={`${view.x} ${view.y} ${view.w} ${h}`}
        preserveAspectRatio="none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { drag.current = null; }}
        onKeyDown={onKeyDown}
      >
        <rect x={0} y={0} width={360} height={180} className="fill-ink-900" />
        {[30, 60, 90, 120, 150].map((y) => <line key={`lat${y}`} x1={0} x2={360} y1={y} y2={y} className="stroke-white/[0.06]" strokeWidth={view.w / 900} />)}
        {Array.from({ length: 11 }, (_, i) => (i + 1) * 30).map((x) => <line key={`lng${x}`} y1={0} y2={180} x1={x} x2={x} className="stroke-white/[0.06]" strokeWidth={view.w / 900} />)}
        <path d={WORLD_PATH} className="fill-slate-600/70 stroke-slate-400/40" strokeWidth={view.w / 1200} />
        {result && target && result.guesses.map((g) => {
          const p = project(g.position.lat, g.position.lng);
          return <line key={`line-${g.label}`} x1={p.x} y1={p.y} x2={target.x} y2={target.y} stroke={g.color} strokeWidth={r / 3} strokeDasharray={`${r} ${r / 1.5}`} />;
        })}
        {result && result.guesses.map((g) => {
          const p = project(g.position.lat, g.position.lng);
          return <circle key={`guess-${g.label}`} cx={p.x} cy={p.y} r={r} fill={g.color} stroke={GEO_MARKER_COLORS.outline} strokeWidth={r / 4}><title>{g.label}</title></circle>;
        })}
        {target && (
          <g>
            <circle cx={target.x} cy={target.y} r={r * 1.4} fill={GEO_MARKER_COLORS.target} stroke={GEO_MARKER_COLORS.outline} strokeWidth={r / 3}><title>Tatsächlicher Standort</title></circle>
            <circle cx={target.x} cy={target.y} r={r * 0.45} fill={GEO_MARKER_COLORS.outline} />
          </g>
        )}
        {!result && markerPoint && <circle cx={markerPoint.x} cy={markerPoint.y} r={r * 1.1} fill={GEO_MARKER_COLORS.me} stroke="white" strokeWidth={r / 3} />}
      </svg>
      {onPick && (
        <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 hidden h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-sky-300 peer-focus-visible:block" />
      )}
      <div className="absolute right-2 top-2 flex flex-col gap-1">
        <button type="button" className="grid h-9 w-9 place-items-center rounded-lg bg-ink-900/90 text-white ring-1 ring-white/10 hover:bg-ink-800" aria-label="Hineinzoomen" onClick={() => zoom(0.7)}><Plus size={16} /></button>
        <button type="button" className="grid h-9 w-9 place-items-center rounded-lg bg-ink-900/90 text-white ring-1 ring-white/10 hover:bg-ink-800" aria-label="Herauszoomen" onClick={() => zoom(1 / 0.7)}><Minus size={16} /></button>
      </div>
      <span className="pointer-events-none absolute bottom-1 left-2 text-[10px] text-slate-500">Testkarte (vereinfacht)</span>
    </div>
  );
}
