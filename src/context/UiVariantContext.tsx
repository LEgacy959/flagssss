import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { initialUiVariant, UI_VARIANT_STORAGE_KEY, UiVariant } from '../lib/uiVariant';

interface UiVariantState {
  /** Whether players can choose a variant. Always true in the app; tests can turn it off. */
  enabled: boolean;
  variant: UiVariant;
  setVariant: (variant: UiVariant) => void;
}

const UiVariantContext = createContext<UiVariantState>({ enabled: false, variant: 1, setVariant: () => undefined });

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function UiVariantProvider({ children, enabled = true }: { children: ReactNode; enabled?: boolean }) {
  const [variant, setState] = useState<UiVariant>(() =>
    initialUiVariant(enabled, browserStorage(), typeof window === 'undefined' ? '' : window.location.search),
  );
  const active: UiVariant = enabled ? variant : 1;

  const setVariant = useCallback(
    (next: UiVariant) => {
      if (!enabled) return;
      setState(next);
      try {
        browserStorage()?.setItem(UI_VARIANT_STORAGE_KEY, String(next));
      } catch {
        // Not persisting the choice is acceptable; the switch still applies to this tab.
      }
    },
    [enabled],
  );

  useEffect(() => {
    if (typeof document === 'undefined' || !document.documentElement) return;
    document.documentElement.setAttribute('data-ui', String(active));
  }, [active]);

  const value = useMemo(() => ({ enabled, variant: active, setVariant }), [enabled, active, setVariant]);
  return <UiVariantContext.Provider value={value}>{children}</UiVariantContext.Provider>;
}

export function useUiVariant() {
  return useContext(UiVariantContext);
}
