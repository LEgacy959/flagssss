import { KeyboardEvent, useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { GeoMode, GeoProvider } from '../../lib/geo/config';
import type { GeoScene } from '../../services/geoService';
import { MockPanorama } from './MockPanorama';
import { blockedKey, googleMapsKey, loadGoogleMaps, panoramaOptions, restrictPanorama } from './googleMaps';

export interface StreetViewStageProps {
  provider: GeoProvider;
  scene: GeoScene;
  mode: GeoMode;
}

/** Full-size panorama for the current round. Remount (key) per round so every round starts fresh. */
export function StreetViewStage({ provider, scene, mode }: StreetViewStageProps) {
  if (provider === 'mock') return <MockPanorama scene={scene} mode={mode} />;
  if (!googleMapsKey()) {
    return (
      <div role="alert" className="grid h-full place-items-center bg-ink-950 p-6 text-center text-sm text-slate-300">
        Dieses Spiel nutzt Google Street View, aber in dieser Version der Website ist kein Google-Maps-Schlüssel eingerichtet.
      </div>
    );
  }
  return <GooglePanorama scene={scene} mode={mode} />;
}

function GooglePanorama({ scene, mode }: { scene: GeoScene; mode: GeoMode }) {
  const element = useRef<HTMLDivElement | null>(null);
  const controls = useRef<ReturnType<typeof restrictPanorama> | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);

  const { panoRef, heading, pitch } = scene;
  // Primitive dependencies: the polled state creates a new scene object every time, and every new panorama is a
  // billable Dynamic Street View load.
  useEffect(() => {
    const start = { panoRef, heading, pitch };
    let active = true;
    let dispose = () => undefined as void;
    setStatus('loading');
    loadGoogleMaps().then((api) => {
      if (!active || !element.current) return;
      const panorama = new api.StreetViewPanorama(element.current, panoramaOptions(mode, start));
      const restriction = restrictPanorama(panorama, mode, start);
      const statusListener = panorama.addListener('status_changed', () => {
        const value = (panorama as unknown as { getStatus?: () => string }).getStatus?.();
        if (value && value !== 'OK') {
          setStatus('error');
          setError('Das Panorama für diese Runde ist nicht verfügbar. Gib trotzdem einen Tipp ab.');
        }
      });
      controls.current = restriction;
      setStatus('ready');
      dispose = () => {
        restriction.dispose();
        statusListener.remove();
        api.event.clearInstanceListeners(panorama);
      };
    }).catch((reason: unknown) => {
      if (!active) return;
      setStatus('error');
      setError(reason instanceof Error ? reason.message : 'Google Street View konnte nicht geladen werden.');
    });
    return () => {
      active = false;
      controls.current = null;
      dispose();
    };
  }, [panoRef, heading, pitch, mode]);

  // Capture phase: runs before Street View's own key handlers inside the container.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    if (blockedKey(mode, event.key)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <div className="relative h-full w-full bg-ink-950" onKeyDownCapture={onKeyDownCapture} data-mode={mode}>
      <div ref={element} className="h-full w-full" aria-label="Street-View-Panorama" role="application" />
      {mode === 'nmpz' && (
        // NMPZ: the panorama receives no pointer, touch or wheel input at all.
        <div
          className="absolute inset-0 z-10"
          aria-hidden="true"
          data-testid="nmpz-shield"
          onPointerDown={(event) => event.preventDefault()}
          onWheel={(event) => event.preventDefault()}
          onDoubleClick={(event) => event.preventDefault()}
        />
      )}
      {status === 'loading' && <p role="status" className="absolute inset-0 grid place-items-center text-sm text-slate-400">Street View wird geladen …</p>}
      {status === 'error' && error && <p role="alert" className="absolute inset-x-4 top-4 rounded-lg bg-red-500/15 p-3 text-sm text-red-100 ring-1 ring-red-300/20">{error}</p>}
      {mode === 'move' && status === 'ready' && (
        <button
          type="button"
          className="absolute bottom-3 left-3 z-20 flex min-h-10 items-center gap-2 rounded-lg bg-ink-900/90 px-3 text-sm text-white ring-1 ring-white/10 hover:bg-ink-800"
          onClick={() => controls.current?.returnToStart()}
        >
          <RotateCcw size={16} /> Zum Start
        </button>
      )}
    </div>
  );
}
