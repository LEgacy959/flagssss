import type { GeoMode } from '../../lib/geo/config';

/**
 * Minimal typings for the parts of the Google Maps JavaScript API that Geo Challenge uses (no @types package,
 * no npm loader: the API is loaded with the documented script tag). Every call to Google is a billable event:
 * one panorama = Dynamic Street View, one map = Dynamic Maps. Nothing here runs without VITE_GOOGLE_MAPS_API_KEY.
 */

export interface LatLngLiteral { lat: number; lng: number }
interface Listener { remove(): void }
export interface Pov { heading: number; pitch: number }

export interface StreetViewPanoramaLike {
  getPano(): string;
  setPano(pano: string): void;
  getPov(): Pov;
  setPov(pov: Pov): void;
  getZoom(): number;
  setZoom(zoom: number): void;
  addListener(event: string, handler: () => void): Listener;
}

export interface MapMouseEvent { latLng: { lat(): number; lng(): number } | null }

export interface MapLike {
  addListener(event: 'click', handler: (event: MapMouseEvent) => void): Listener;
  fitBounds(bounds: unknown, padding?: number): void;
  setCenter(center: LatLngLiteral): void;
  setZoom(zoom: number): void;
}

export interface MarkerLike { map: MapLike | null; position: LatLngLiteral | null }
export interface PolylineLike { setMap(map: MapLike | null): void }

export interface GoogleMapsApi {
  StreetViewPanorama: new (element: HTMLElement, options: Record<string, unknown>) => StreetViewPanoramaLike;
  StreetViewService: new () => { getPanorama(request: Record<string, unknown>): Promise<{ data: { location?: { pano: string; latLng?: { lat(): number; lng(): number } } } }> };
  Map: new (element: HTMLElement, options: Record<string, unknown>) => MapLike;
  LatLngBounds: new () => { extend(point: LatLngLiteral): void };
  Polyline: new (options: Record<string, unknown>) => PolylineLike;
  marker: { AdvancedMarkerElement: new (options: Record<string, unknown>) => MarkerLike; PinElement: new (options: Record<string, unknown>) => HTMLElement };
  event: { clearInstanceListeners(instance: unknown): void };
}

type ImportLibrary = (name: string) => Promise<Record<string, unknown>>;
type GoogleWindow = Window & { google?: { maps?: { importLibrary?: ImportLibrary } }; __flagmaniaGeoMapsReady?: () => void };

export function googleMapsKey(): string | null {
  return import.meta.env.VITE_GOOGLE_MAPS_API_KEY?.trim() || null;
}

export function googleMapId(): string {
  return import.meta.env.VITE_GOOGLE_MAPS_MAP_ID?.trim() || 'DEMO_MAP_ID';
}

let loading: Promise<GoogleMapsApi> | null = null;

/** Loads the Maps JavaScript API once (language German) and resolves the libraries Geo Challenge needs. */
export function loadGoogleMaps(key = googleMapsKey()): Promise<GoogleMapsApi> {
  if (!key) return Promise.reject(new Error('Für Street View ist kein Google-Maps-Schlüssel eingerichtet.'));
  if (loading) return loading;
  loading = new Promise<GoogleMapsApi>((resolve, reject) => {
    const win = window as GoogleWindow;
    const ready = async () => {
      try {
        const importLibrary = win.google?.maps?.importLibrary;
        if (!importLibrary) throw new Error('missing importLibrary');
        const [maps, streetView, marker, core] = await Promise.all([
          importLibrary('maps'), importLibrary('streetView'), importLibrary('marker'), importLibrary('core'),
        ]);
        resolve({ ...core, ...maps, ...streetView, marker } as unknown as GoogleMapsApi);
      } catch {
        loading = null;
        reject(new Error('Google Maps konnte nicht geladen werden.'));
      }
    };
    win.__flagmaniaGeoMapsReady = () => void ready();
    const script = document.createElement('script');
    const params = new URLSearchParams({ key, v: 'weekly', loading: 'async', callback: '__flagmaniaGeoMapsReady', language: 'de', region: 'DE' });
    script.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
    script.async = true;
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error('Google Maps konnte nicht geladen werden. Prüfe die Verbindung und den API-Schlüssel.'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/** Street View options for a mode. Restrictions that the API cannot express are enforced by restrictPanorama. */
export function panoramaOptions(mode: GeoMode, scene: { panoRef: string; heading: number; pitch: number }): Record<string, unknown> {
  const canMove = mode === 'move';
  const canLook = mode !== 'nmpz';
  return {
    pano: scene.panoRef,
    pov: { heading: scene.heading, pitch: scene.pitch },
    zoom: 0,
    // Hide everything that would reveal the location or offer shortcuts.
    addressControl: false,
    showRoadLabels: false,
    imageDateControl: false,
    fullscreenControl: false,
    enableCloseButton: false,
    motionTracking: false,
    motionTrackingControl: false,
    // Movement
    linksControl: canMove,
    clickToGo: canMove,
    // Looking around
    panControl: canLook,
    zoomControl: canLook,
    scrollwheel: canLook,
    disableDoubleClickZoom: !canLook,
    // Street View has no keyboard option (keyboardShortcuts exists only on MapOptions); arrow-key moves in No Move
    // and NMPZ are undone by restrictPanorama, and NMPZ blocks keys in StreetViewStage.
  };
}

const POV_TOLERANCE = 0.01;

/**
 * Enforces the mode on a live panorama: No Move and NMPZ snap back to the start panorama if a navigation slips
 * through (keyboard, links), NMPZ additionally restores heading, pitch and zoom. The component also blocks
 * pointer and keyboard input for NMPZ. All of this runs in the player's browser: it stops normal play, not a
 * player who manipulates the page with developer tools.
 */
export function restrictPanorama(panorama: StreetViewPanoramaLike, mode: GeoMode, scene: { panoRef: string; heading: number; pitch: number }) {
  const listeners: Listener[] = [];
  const start = { pano: scene.panoRef, pov: { heading: scene.heading, pitch: scene.pitch }, zoom: 0 };
  if (mode !== 'move') {
    listeners.push(panorama.addListener('pano_changed', () => {
      if (panorama.getPano() !== start.pano) panorama.setPano(start.pano);
    }));
  }
  if (mode === 'nmpz') {
    listeners.push(panorama.addListener('pov_changed', () => {
      const pov = panorama.getPov();
      if (Math.abs(pov.heading - start.pov.heading) > POV_TOLERANCE || Math.abs(pov.pitch - start.pov.pitch) > POV_TOLERANCE) {
        panorama.setPov(start.pov);
      }
    }));
    listeners.push(panorama.addListener('zoom_changed', () => {
      if (panorama.getZoom() !== start.zoom) panorama.setZoom(start.zoom);
    }));
  }
  return {
    /** Back to the spawn point and the original view (the "Zum Start" button in Move). */
    returnToStart() {
      panorama.setPano(start.pano);
      panorama.setPov(start.pov);
      panorama.setZoom(start.zoom);
    },
    dispose() {
      for (const listener of listeners) listener.remove();
    },
  };
}

/** Keys the Street View widget uses for moving (arrows up/down, W/S) and for turning/zooming. */
export function blockedKey(mode: GeoMode, key: string): boolean {
  const lower = key.toLowerCase();
  const moveKeys = ['arrowup', 'arrowdown', 'w', 's', 'pageup', 'pagedown'];
  const lookKeys = ['arrowleft', 'arrowright', 'a', 'd', '+', '-', '=', '_'];
  if (mode === 'move') return false;
  if (mode === 'no_move') return moveKeys.includes(lower);
  return moveKeys.includes(lower) || lookKeys.includes(lower);
}

/** Provider for new games on this deployment: Google with a configured key, otherwise the mock test mode. */
export function activeProvider(): 'google' | 'mock' {
  return googleMapsKey() ? 'google' : 'mock';
}
