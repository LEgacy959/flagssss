import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { act, createElement } from 'react';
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

const NAV_TARGETS = ['/', '/play', '/learn', '/stats', '/ranking', '/friends', '/settings', '/auth'];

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

  async function renderApp(options: { enabled: boolean; path?: string }) {
    const [{ default: App }, { StoreProvider }, { AuthProvider }, { CloudSyncProvider }, { AccountXpProvider }, { UiVariantProvider }, router] = await Promise.all([
      vite.ssrLoadModule('/src/App.tsx'),
      vite.ssrLoadModule('/src/store/StoreContext.tsx'),
      vite.ssrLoadModule('/src/context/AuthContext.tsx'),
      vite.ssrLoadModule('/src/context/CloudSyncContext.tsx'),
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
              createElement(CloudSyncProvider, null,
                createElement(AccountXpProvider, null,
                  createElement(UiVariantProvider, { enabled: options.enabled }, createElement(App))))))),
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
      } finally {
        act(() => renderer.unmount());
      }
    });
  }

  it('switches variants at runtime without a reload and remembers the choice', async () => {
    storage.setItem('flagmania:ui-variant', '1');
    const listeners = new Map<string, unknown>();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { location: { search: '' }, addEventListener: (type: string, fn: unknown) => listeners.set(type, fn), removeEventListener: (type: string) => listeners.delete(type) },
    });
    const renderer = await renderApp({ enabled: true });
    try {
      await waitFor(renderer, HOME_MARKERS[1]);
      const toggle = renderer.root.find((node) => node.type === 'button' && String(node.props['aria-label'] ?? '').startsWith('UI-Variante wechseln'));
      await act(async () => toggle.props.onClick());
      const arena = renderer.root.find((node) => node.type === 'button' && node.props.role === 'radio' && node.findAll((child) => child.children.includes('Arena')).length > 0);
      await act(async () => arena.props.onClick());
      await waitFor(renderer, HOME_MARKERS[3]);
      assert.equal(storage.getItem('flagmania:ui-variant'), '3');
      assert.equal(attributes.get('data-ui'), '3');
    } finally {
      act(() => renderer.unmount());
      delete (globalThis as { window?: unknown }).window;
    }
  });

  it('keeps disabled builds on variant 1 without a switcher', async () => {
    storage.setItem('flagmania:ui-variant', '3');
    const renderer = await renderApp({ enabled: false });
    try {
      await waitFor(renderer, HOME_MARKERS[1]);
      assert.equal(text(renderer).includes(HOME_MARKERS[3]), false);
      assert.equal(renderer.root.findAll((node) => node.type === 'button' && String(node.props['aria-label'] ?? '').startsWith('UI-Variante')).length, 0);
      assert.equal(attributes.get('data-ui'), '1');
    } finally {
      act(() => renderer.unmount());
    }
  });
});
