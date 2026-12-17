import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { act, createElement, Fragment } from 'react';
import TestRenderer from 'react-test-renderer';
import { createServer, ViteDevServer } from 'vite';

// Offline mode (no Supabase variables): every variant must work without a backend.

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, String(value)),
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear(),
  };
}

const NAV_TARGETS = ['/', '/play', '/learn', '/stats', '/ranking', '/friends', '/duels', '/settings', '/auth'];

describe('UI variants', () => {
  let vite: ViteDevServer;
  const storage = memoryStorage();
  const attributes = new Map<string, string>();
  const restore: (() => void)[] = [];

  before(async () => {
    for (const name of ['localStorage', 'sessionStorage', 'document'] as const) {
      const original = Object.getOwnPropertyDescriptor(globalThis, name);
      restore.push(() => (original ? Object.defineProperty(globalThis, name, original) : delete (globalThis as Record<string, unknown>)[name]));
    }
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: memoryStorage() });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        documentElement: {
          classList: { toggle: () => undefined },
          setAttribute: (name: string, value: string) => void attributes.set(name, value),
        },
      },
    });
    const originalAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    restore.push(() => ((globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalAct));
    vite = await createServer({ configFile: false, envFile: false, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
  });

  after(async () => {
    await vite?.close();
    for (const undo of restore.reverse()) undo();
  });

  async function renderApp(options: { enabled?: boolean; path?: string }) {
    const [{ default: App }, { StoreProvider }, { AuthProvider }, { AccountXpProvider }, { UiVariantProvider }, router] = await Promise.all([
      vite.ssrLoadModule('/src/App.tsx'),
      vite.ssrLoadModule('/src/store/StoreContext.tsx'),
      vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/context/AccountXpContext.tsx'),
      vite.ssrLoadModule('/src/context/UiVariantContext.tsx'),
      vite.ssrLoadModule('react-router-dom'),
    ]);
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    await act(async () => {
      renderer = TestRenderer.create(
        createElement(
          router.MemoryRouter,
          { initialEntries: [options.path ?? '/'], future: { v7_startTransition: true, v7_relativeSplatPath: true } },
          createElement(StoreProvider, null,
            createElement(AuthProvider, null,
              createElement(Fragment, null,
                createElement(AccountXpProvider, null,
                  createElement(UiVariantProvider, options.enabled === undefined ? null : { enabled: options.enabled }, createElement(App))))))),
      );
    });
    return renderer!;
  }

  const text = (renderer: TestRenderer.ReactTestRenderer) => JSON.stringify(renderer.toJSON());
  const hrefs = (renderer: TestRenderer.ReactTestRenderer) => new Set(renderer.root.findAllByType('a').map((link) => link.props.href as string));

  async function waitFor(renderer: TestRenderer.ReactTestRenderer, needle: string) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (text(renderer).includes(needle)) return;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    assert.fail(`"${needle}" was not rendered`);
  }

  const HOME_MARKERS: Record<number, string> = { 1: 'Wie willst du spielen?', 2: 'Dein Atlas', 3: 'Wähle deine Arena' };

  for (const variant of [1, 2, 3] as const) {
    it(`variant ${variant} renders its own shell and keeps every navigation target`, async () => {
      storage.setItem('flagmania:ui-variant', String(variant));
      const renderer = await renderApp({ enabled: true });
      try {
        await waitFor(renderer, HOME_MARKERS[variant]);
        for (const [other, marker] of Object.entries(HOME_MARKERS)) {
          if (Number(other) !== variant) assert.equal(text(renderer).includes(marker), false, `variant ${variant} must not render home ${other}`);
        }
        const links = hrefs(renderer);
        for (const target of NAV_TARGETS) assert.ok(links.has(target), `variant ${variant} links to ${target}`);
        assert.equal(attributes.get('data-ui'), String(variant));
        assert.ok(renderer.root.findAll((node) => node.props['aria-label'] === 'Hauptnavigation').length > 0);
        const homeLogo = renderer.root.findAll((node) => node.type === 'a' && node.props['aria-label'] === 'Flagmania Startseite')[0];
        assert.equal(homeLogo.findByType('img').props.src, '/brand/flagmania-horizontal.svg');
      } finally {
        act(() => renderer.unmount());
      }
    });
  }

  it('shows the shield logo on the account page', async () => {
    storage.setItem('flagmania:ui-variant', '1');
    const renderer = await renderApp({ enabled: true, path: '/auth' });
    try {
      await waitFor(renderer, 'Dein Flagmania-Konto');
      const shields = renderer.root.findAllByType('img').filter((image) => image.props.src === '/brand/flagmania-shield.svg');
      assert.ok(shields.length > 0);
      for (const shield of shields) assert.equal(shield.props.alt, 'FLAGMANIA');
    } finally {
      act(() => renderer.unmount());
    }
  });

  it('links brand icons that exist in the declared size', () => {
    const html = readFileSync('index.html', 'utf8');
    const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8')) as { icons: { src: string; sizes: string }[] };
    const linked = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*sizes="([^"]+)" href="([^"]+)"/g)].map(([, sizes, src]) => ({ sizes, src }));
    const pngSizes = new Set<string>();
    assert.equal(linked.length, 5, 'ICO, two PNGs, SVG and the Apple touch icon');
    for (const { src, sizes } of [...linked, ...manifest.icons]) {
      const file = readFileSync(`public${src.split('?')[0]}`);
      if (sizes === 'any') {
        assert.match(file.toString('utf8'), /^<svg /);
        continue;
      }
      if (src.startsWith('/favicon.ico')) {
        // ICO directory: type 1, then one 16-byte entry per image. The SPA rewrite would hide a missing file.
        assert.equal(file.readUInt32LE(0), 0x00010000);
        const entries = Array.from({ length: file.readUInt16LE(4) }, (_, index) => 6 + index * 16);
        assert.equal(entries.map((entry) => `${file[entry]}x${file[entry + 1]}`).join(' '), sizes);
        for (const entry of entries) assert.ok(file.readUInt32LE(entry + 12) + file.readUInt32LE(entry + 8) <= file.length);
        continue;
      }
      // PNG header: width and height are big-endian integers at bytes 16 and 20.
      assert.equal(`${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`, sizes, src);
      pngSizes.add(sizes);
    }
    assert.deepEqual([...pngSizes].sort(), ['16x16', '180x180', '192x192', '32x32', '512x512']);
  });

  it('switches variants from the settings page without a reload and remembers the choice', async () => {
    storage.setItem('flagmania:ui-variant', '1');
    const renderer = await renderApp({ enabled: true, path: '/settings' });
    try {
      await waitFor(renderer, 'Design');
      const radios = renderer.root.findAll((node) => node.type === 'button' && node.props.role === 'radio' && node.findAll((child) => child.children.includes('Atlas')).length > 0);
      assert.equal(radios.length, 1, 'the settings page shows one Atlas option');
      await act(async () => radios[0].props.onClick());
      assert.equal(storage.getItem('flagmania:ui-variant'), '2');
      assert.equal(attributes.get('data-ui'), '2');
      await waitFor(renderer, 'Gemeinschaft');
    } finally {
      act(() => renderer.unmount());
    }
  });

  it('defaults to Classic and offers the design choice in the app as shipped', async () => {
    storage.removeItem('flagmania:ui-variant');
    const renderer = await renderApp({ path: '/' });
    try {
      await waitFor(renderer, HOME_MARKERS[1]);
      assert.equal(attributes.get('data-ui'), '1');
    } finally {
      act(() => renderer.unmount());
    }
    const settings = await renderApp({ path: '/settings' });
    try {
      await waitFor(settings, 'Standard ist Classic');
      assert.equal(settings.root.findAll((node) => node.props['aria-label'] === 'UI-Variante').length, 1);
    } finally {
      act(() => settings.unmount());
    }
  });

  it('hides the design settings when variants are disabled', async () => {
    const renderer = await renderApp({ enabled: false, path: '/settings' });
    try {
      await waitFor(renderer, 'Lokale Daten');
      assert.equal(renderer.root.findAll((node) => node.props['aria-label'] === 'UI-Variante').length, 0);
    } finally {
      act(() => renderer.unmount());
    }
  });

  it('stays on Classic when variants are disabled, regardless of the stored choice', async () => {
    storage.setItem('flagmania:ui-variant', '3');
    const renderer = await renderApp({ enabled: false });
    try {
      await waitFor(renderer, HOME_MARKERS[1]);
      assert.equal(text(renderer).includes(HOME_MARKERS[3]), false);
      assert.equal(attributes.get('data-ui'), '1');
    } finally {
      act(() => renderer.unmount());
    }
  });
});
