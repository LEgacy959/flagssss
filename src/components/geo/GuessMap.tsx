import { useEffect, useRef, useState } from 'react';
import { GEO_MARKER_COLORS } from '../../lib/geo/config';
import type { GeoProvider } from '../../lib/geo/config';
import type { GeoLatLng } from '../../services/geoService';
import { MockGuessMap } from './MockGuessMap';
import { googleMapId, loadGoogleMaps } from './googleMaps';
import type { GoogleMapsApi, MapLike, MarkerLike, PolylineLike } from './googleMaps';

export interface GuessMapResult {
  target: GeoLatLng;
  guesses: { label: string; color: string; position: GeoLatLng }[];
}

export interface GuessMapProps {
  marker: GeoLatLng | null;
  /** Omit to make the map read-only (after the guess is locked, results). */
  onPick?: (position: GeoLatLng) => void;
  result?: GuessMapResult;
  label: string;
}

/**
 * Guess map for a game. Google Street View may only be combined with a Google map (Maps Platform Terms
 * 3.2.3(e)), so Google games use the Google map and only mock games use the simplified test map.
 */
export function GuessMap({ provider, ...props }: GuessMapProps & { provider: GeoProvider }) {
  return provider === 'google' ? <GoogleGuessMap {...props} /> : <MockGuessMap {...props} />;
}

// The PinElement itself is the marker content (PinElement.element and the glyph option are deprecated).
function pin(api: GoogleMapsApi, color: string, glyphText?: string) {
  return new api.marker.PinElement({ background: color, borderColor: GEO_MARKER_COLORS.outline, glyphColor: GEO_MARKER_COLORS.outline, glyphText });
}

export function GoogleGuessMap({ marker, onPick, result, label }: GuessMapProps) {
  const element = useRef<HTMLDivElement | null>(null);
  const [api, setApi] = useState<GoogleMapsApi | null>(null);
  const [map, setMap] = useState<MapLike | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;

  useEffect(() => {
    let active = true;
    loadGoogleMaps().then((loaded) => {
      if (!active || !element.current) return;
      setApi(loaded);
      const created = new loaded.Map(element.current, {
        center: { lat: 20, lng: 0 }, zoom: 1, minZoom: 1, mapId: googleMapId(),
        streetViewControl: false, mapTypeControl: false, fullscreenControl: false, rotateControl: false,
        clickableIcons: false, gestureHandling: 'greedy', keyboardShortcuts: true,
      });
      created.addListener('click', (event) => {
        if (!event.latLng || !pickRef.current) return;
        pickRef.current({ lat: event.latLng.lat(), lng: event.latLng.lng() });
      });
      setMap(created);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Google Maps konnte nicht geladen werden.');
    });
    return () => {
      active = false;
    };
  }, []);

  // Own marker while guessing.
  useEffect(() => {
    if (!api || !map || result || !marker) return;
    const own: MarkerLike = new api.marker.AdvancedMarkerElement({ map, position: marker, content: pin(api, GEO_MARKER_COLORS.me), title: 'Dein Tipp' });
    return () => { own.map = null; };
  }, [api, map, marker, result]);

  // Result: target, guesses, connecting lines, fitted view.
  useEffect(() => {
    if (!api || !map || !result) return;
    const markers: MarkerLike[] = [new api.marker.AdvancedMarkerElement({ map, position: result.target, content: pin(api, GEO_MARKER_COLORS.target, '★'), title: 'Tatsächlicher Standort' })];
    const lines: PolylineLike[] = [];
    const bounds = new api.LatLngBounds();
    bounds.extend(result.target);
    for (const guess of result.guesses) {
      markers.push(new api.marker.AdvancedMarkerElement({ map, position: guess.position, content: pin(api, guess.color), title: guess.label }));
      lines.push(new api.Polyline({ map, path: [guess.position, result.target], geodesic: true, strokeColor: guess.color, strokeOpacity: 0.9, strokeWeight: 2 }));
      bounds.extend(guess.position);
    }
    if (result.guesses.length) map.fitBounds(bounds, 48);
    else {
      map.setCenter(result.target);
      map.setZoom(4);
    }
    return () => {
      for (const m of markers) m.map = null;
      for (const l of lines) l.setMap(null);
    };
  }, [api, map, result]);

  return (
    <div className="relative h-full w-full bg-ink-900">
      <div ref={element} className="h-full w-full" role="application" aria-label={label} />
      {error && <p role="alert" className="absolute inset-0 grid place-items-center p-4 text-center text-sm text-red-200">{error}</p>}
    </div>
  );
}
