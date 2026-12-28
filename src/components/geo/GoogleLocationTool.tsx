import { FormEvent, useEffect, useRef, useState } from 'react';
import { GEO_CONTINENTS } from '../../lib/geo/config';
import type { GeoContinent } from '../../lib/geo/config';
import { addLocation } from '../../services/geoService';
import { errorMessage, timedSignal } from './GeoGate';
import { loadGoogleMaps, panoramaOptions } from './googleMaps';
import type { StreetViewPanoramaLike } from './googleMaps';

/**
 * Owner tool: finds the Street View panorama next to a coordinate the owner chose, lets them pick the start
 * heading and stores pano ID, heading and the owner's own coordinate. Google allows caching pano IDs; the stored
 * coordinate is the owner's input (used for scoring), not a coordinate returned by Google.
 * Each search and preview is a billable Google request (Dynamic Street View).
 */
export function GoogleLocationTool({ userId, onSaved }: { userId: string; onSaved: () => void }) {
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [continent, setContinent] = useState<GeoContinent>('EU');
  const [pano, setPano] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const preview = useRef<HTMLDivElement | null>(null);
  const panorama = useRef<StreetViewPanoramaLike | null>(null);
  const coordinate = { lat: Number(lat), lng: Number(lng) };
  const validCoordinate = lat.trim() !== '' && lng.trim() !== '' && Number.isFinite(coordinate.lat) && Number.isFinite(coordinate.lng)
    && Math.abs(coordinate.lat) <= 90 && Math.abs(coordinate.lng) <= 180;

  useEffect(() => () => { panorama.current = null; }, []);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    if (!validCoordinate) {
      setMessage({ tone: 'error', text: 'Bitte gib eine gültige Koordinate ein (Breite −90 bis 90, Länge −180 bis 180).' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const api = await loadGoogleMaps();
      const service = new api.StreetViewService();
      const { data } = await service.getPanorama({ location: coordinate, radius: 50, preference: 'nearest', sources: ['outdoor'] });
      const found = data.location?.pano;
      if (!found || !preview.current) throw new Error('Im Umkreis von 50 m gibt es kein Street-View-Panorama.');
      panorama.current = new api.StreetViewPanorama(preview.current, panoramaOptions('no_move', { panoRef: found, heading: 0, pitch: 0 }));
      setPano(found);
    } catch (error) {
      setPano(null);
      setMessage({ tone: 'error', text: error instanceof Error && error.message.startsWith('Im Umkreis') ? error.message : 'Kein Panorama gefunden oder Google Maps nicht erreichbar.' });
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!pano || !panorama.current) return;
    const pov = panorama.current.getPov();
    setBusy(true);
    setMessage(null);
    const { signal, done } = timedSignal();
    try {
      await addLocation(userId, {
        continent, lat: coordinate.lat, lng: coordinate.lng,
        heading: ((pov.heading % 360) + 360) % 360, pitch: Math.max(-90, Math.min(90, pov.pitch)), panoRef: pano,
      }, signal);
      setMessage({ tone: 'ok', text: 'Standort gespeichert.' });
      setPano(null);
      onSaved();
    } catch (error) {
      setMessage({ tone: 'error', text: errorMessage(error) });
    } finally {
      done();
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void search(event)}>
        <label className="flex flex-col gap-1 text-sm text-slate-300">Breite
          <input className="input w-32" inputMode="decimal" value={lat} onChange={(event) => setLat(event.target.value)} placeholder="48.8584" />
        </label>
        <label className="flex flex-col gap-1 text-sm text-slate-300">Länge
          <input className="input w-32" inputMode="decimal" value={lng} onChange={(event) => setLng(event.target.value)} placeholder="2.2945" />
        </label>
        <label className="flex flex-col gap-1 text-sm text-slate-300">Kontinent
          <select className="input" value={continent} onChange={(event) => setContinent(event.target.value as GeoContinent)}>
            {GEO_CONTINENTS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <button type="submit" className="btn btn-ghost" disabled={busy}>Panorama suchen</button>
      </form>
      <div className="relative h-72 overflow-hidden rounded-xl bg-ink-900">
        <div ref={preview} className="h-full w-full" aria-label="Vorschau des Panoramas" />
        {!pano && <p className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-slate-500">Noch keine Vorschau. Gib eine Koordinate ein und suche ein Panorama.</p>}
      </div>
      {pano && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-slate-400">Drehe die Vorschau in die gewünschte Startblickrichtung und speichere dann.</p>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>Standort speichern</button>
        </div>
      )}
      {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className={`text-sm ${message.tone === 'error' ? 'text-red-200' : 'text-emerald-200'}`}>{message.text}</p>}
    </div>
  );
}
