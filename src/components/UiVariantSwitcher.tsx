import { useEffect, useRef, useState } from 'react';
import { Check, Palette, X } from 'lucide-react';
import { UI_VARIANTS } from '../lib/uiVariant';
import { useUiVariant } from '../context/UiVariantContext';

/** Floating design switcher. Renders nothing unless the build allows UI variants (dev/preview). */
export function UiVariantSwitcher() {
  const { enabled, variant, setVariant } = useUiVariant();
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  if (!enabled) return null;

  return (
    <div ref={panelRef} className="fixed right-3 top-1/2 z-[60] -translate-y-1/2">
      {open ? (
        <div id="ui-variant-panel" className="w-64 rounded-xl border border-white/15 bg-slate-950/95 p-3 text-slate-200 shadow-2xl shadow-black/60 backdrop-blur" role="dialog" aria-label="UI-Variante wählen">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">UI-Variante</span>
            <button type="button" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white" aria-label="Variantenauswahl schließen" onClick={() => setOpen(false)}>
              <X size={16} />
            </button>
          </div>
          <div role="radiogroup" aria-label="UI-Variante" className="space-y-1">
            {UI_VARIANTS.map((item) => {
              const active = item.id === variant;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setVariant(item.id)}
                  className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition ${active ? 'border-white/25 bg-white/10' : 'border-transparent hover:bg-white/5'}`}
                >
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-white/10 text-xs font-bold text-white">{item.id}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-white">{item.name}</span>
                    <span className="block truncate text-[11px] text-slate-400">{item.desc}</span>
                  </span>
                  {active && <Check size={16} className="shrink-0 text-emerald-300" />}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-[10px] leading-snug text-slate-500">Nur in Entwicklung und Vorschau sichtbar. Alle Varianten nutzen dieselben Daten und dieselbe Spiellogik.</p>
        </div>
      ) : (
        <button
          type="button"
          aria-expanded={false}
          aria-controls="ui-variant-panel"
          aria-label={`UI-Variante wechseln (aktuell ${variant})`}
          title="UI-Variante wechseln"
          onClick={() => setOpen(true)}
          className="flex items-center gap-1.5 rounded-full border border-white/15 bg-slate-950/90 px-2.5 py-2 text-xs font-bold text-white shadow-lg shadow-black/50 backdrop-blur transition hover:border-white/30"
        >
          <Palette size={15} /> {variant}
        </button>
      )}
    </div>
  );
}
