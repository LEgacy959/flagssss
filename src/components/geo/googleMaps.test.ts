import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { blockedKey, panoramaOptions, restrictPanorama } from './googleMaps.ts';
import type { StreetViewPanoramaLike } from './googleMaps.ts';

const scene = { panoRef: 'StartPanoramaId_1234', heading: 120, pitch: 5 };

/** Stand-in for google.maps.StreetViewPanorama: records calls and fires listeners like the real one. */
function fakePanorama() {
  const handlers = new Map<string, Set<() => void>>();
  const state = { pano: scene.panoRef, pov: { heading: scene.heading, pitch: scene.pitch }, zoom: 0 };
  const fire = (event: string) => { for (const handler of handlers.get(event) ?? []) handler(); };
  const panorama: StreetViewPanoramaLike & { user: { move(p: string): void; look(h: number, p: number): void; zoom(z: number): void }; listeners(): number } = {
    getPano: () => state.pano,
    setPano: (p) => { if (p !== state.pano) { state.pano = p; fire('pano_changed'); } },
    getPov: () => state.pov,
    setPov: (p) => { state.pov = { ...p }; fire('pov_changed'); },
    getZoom: () => state.zoom,
    setZoom: (z) => { if (z !== state.zoom) { state.zoom = z; fire('zoom_changed'); } },
    addListener: (event, handler) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(handler);
      return { remove: () => handlers.get(event)!.delete(handler) };
    },
    // What a user (click-to-go, arrows, drag, scroll) would do inside the widget.
    user: {
      move: (p) => { state.pano = p; fire('pano_changed'); },
      look: (h, p) => { state.pov = { heading: h, pitch: p }; fire('pov_changed'); },
      zoom: (z) => { state.zoom = z; fire('zoom_changed'); },
    },
    listeners: () => [...handlers.values()].reduce((sum, set) => sum + set.size, 0),
  };
  return { panorama, state };
}

describe('Google Street View restrictions', () => {
  it('configures controls per mode and hides location hints in every mode', () => {
    const move = panoramaOptions('move', scene);
    const noMove = panoramaOptions('no_move', scene);
    const nmpz = panoramaOptions('nmpz', scene);
    for (const options of [move, noMove, nmpz]) {
      assert.equal(options.pano, scene.panoRef);
      assert.deepEqual(options.pov, { heading: 120, pitch: 5 });
      assert.equal(options.addressControl, false);
      assert.equal(options.showRoadLabels, false);
      assert.equal(options.imageDateControl, false);
      assert.equal(options.motionTracking, false);
      assert.equal(options.fullscreenControl, false);
    }
    assert.deepEqual([move.clickToGo, move.linksControl, move.zoomControl, move.scrollwheel], [true, true, true, true]);
    assert.deepEqual([noMove.clickToGo, noMove.linksControl, noMove.zoomControl, noMove.scrollwheel, noMove.panControl], [false, false, true, true, true]);
    assert.deepEqual([nmpz.clickToGo, nmpz.linksControl, nmpz.zoomControl, nmpz.scrollwheel, nmpz.panControl, nmpz.disableDoubleClickZoom], [false, false, false, false, false, true]);
  });

  it('lets Move navigate and return to the start', () => {
    const { panorama, state } = fakePanorama();
    const restriction = restrictPanorama(panorama, 'move', scene);
    panorama.user.move('NextPanoramaId_5678');
    panorama.user.look(10, 0);
    panorama.user.zoom(2);
    assert.equal(state.pano, 'NextPanoramaId_5678');
    restriction.returnToStart();
    assert.deepEqual(state, { pano: scene.panoRef, pov: { heading: 120, pitch: 5 }, zoom: 0 });
    restriction.dispose();
  });

  it('keeps No Move on the spawn panorama but allows looking around and zooming', () => {
    const { panorama, state } = fakePanorama();
    const restriction = restrictPanorama(panorama, 'no_move', scene);
    panorama.user.move('NextPanoramaId_5678');
    assert.equal(state.pano, scene.panoRef);
    panorama.user.look(300, -10);
    panorama.user.zoom(3);
    assert.deepEqual(state.pov, { heading: 300, pitch: -10 });
    assert.equal(state.zoom, 3);
    restriction.dispose();
    assert.equal(panorama.listeners(), 0);
  });

  it('freezes NMPZ: no moving, no turning, no zooming', () => {
    const { panorama, state } = fakePanorama();
    const restriction = restrictPanorama(panorama, 'nmpz', scene);
    panorama.user.move('NextPanoramaId_5678');
    panorama.user.look(300, -10);
    panorama.user.zoom(3);
    assert.deepEqual(state, { pano: scene.panoRef, pov: { heading: 120, pitch: 5 }, zoom: 0 });
    restriction.dispose();
  });

  it('blocks the keys Street View uses for the forbidden actions', () => {
    for (const key of ['ArrowUp', 'ArrowDown', 'w', 'S', 'ArrowLeft', '+', '-']) assert.equal(blockedKey('move', key), false, key);
    for (const key of ['ArrowUp', 'ArrowDown', 'w', 's']) assert.equal(blockedKey('no_move', key), true, key);
    for (const key of ['ArrowLeft', 'ArrowRight', '+', '-', 'Tab']) assert.equal(blockedKey('no_move', key), false, key);
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'a', 'd', '+', '-', '=']) assert.equal(blockedKey('nmpz', key), true, key);
    assert.equal(blockedKey('nmpz', 'Tab'), false);
  });
});
