import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Dumbbell, Globe, GraduationCap, Search, SearchX, X } from 'lucide-react';
import { Continent, CONTINENTS, COUNTRIES, COUNTRY_BY_ISO, Country, similarTo } from '../data/countries';
import { GameConfig } from '../lib/game';
import { suggest } from '../lib/match';
import { FlagImage, FlagThumb } from '../components/FlagImage';
import { Empty } from '../components/ui';
import { useStore } from '../store/StoreContext';
import { useProgressProfile } from '../context/AccountXpContext';

type Filter = Continent | 'ALL';

const TIER_LABEL: Record<Country['tier'], string> = { 1: 'Bekannt', 2: 'Mittel', 3: 'Selten' };

export default function Learn() {
  const { settings } = useStore();
  const { profile } = useProgressProfile();
  const navigate = useNavigate();
  const lang = settings.lang;
  const [filter, setFilter] = useState<Filter>('ALL');
  const [query, setQuery] = useState('');
  const [showSuggest, setShowSuggest] = useState(false);
  const [selected, setSelected] = useState<Country | null>(null);

  const name = (c: Country) => (lang === 'de' ? c.de : c.en);
  const continentName = (id: Continent) => {
    const c = CONTINENTS.find((x) => x.id === id);
    return c ? (lang === 'de' ? c.de : c.en) : id;
  };

  const pool = useMemo(
    () => COUNTRIES.filter((c) => settings.includeTerritories || !c.territory),
    [settings.includeTerritories],
  );

  const suggestions = useMemo(
    () => suggest(query, lang, 6).filter((c) => pool.includes(c)),
    [query, lang, pool],
  );

  const list = useMemo(() => {
    const matched = query.trim() ? new Set(suggest(query, lang, COUNTRIES.length).map((c) => c.iso)) : null;
    return pool
      .filter((c) => filter === 'ALL' || c.continent === filter)
      .filter((c) => !matched || matched.has(c.iso))
      .sort((a, b) => (lang === 'de' ? a.de.localeCompare(b.de, 'de') : a.en.localeCompare(b.en)));
  }, [pool, filter, query, lang]);

  const mistakes = useMemo(
    () => profile.mistakes.filter((iso) => COUNTRY_BY_ISO[iso]),
    [profile.mistakes],
  );

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSelected(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  const trainMistakes = () => {
    const config: GameConfig = {
      mode: 'world',
      difficulty: settings.difficulty,
      includeTerritories: settings.includeTerritories,
      fixedIsos: mistakes,
    };
    navigate('/game', { state: { config } });
  };

  const similar = selected ? similarTo(selected.iso) : [];
  const stat = selected ? profile.perCountry[selected.iso] : undefined;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="h-title flex items-center gap-3">
            <GraduationCap className="text-sky-200" /> <span className="text-gradient">Lernen</span>
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">Entdecke Flaggen, vergleiche ähnliche Muster und trainiere gezielt deine schwierigen Länder.</p>
        </div>
        <button className="btn-primary" onClick={trainMistakes} disabled={mistakes.length === 0}>
          <Dumbbell size={18} /> Fehler trainieren ({mistakes.length})
        </button>
      </header>

      <div className="relative">
        <Search size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" />
        <input
          className="input pl-11 pr-10"
          placeholder="Land suchen …"
          value={query}
          aria-label="Land suchen"
          aria-autocomplete="list"
          onChange={(e) => {
            setQuery(e.target.value);
            setShowSuggest(true);
          }}
          onFocus={() => setShowSuggest(true)}
          onBlur={() => setTimeout(() => setShowSuggest(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && suggestions[0]) {
              setSelected(suggestions[0]);
              setShowSuggest(false);
            }
          }}
        />
        {query && (
          <button
            aria-label="Suche leeren"
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
            onClick={() => setQuery('')}
          >
            <X size={18} />
          </button>
        )}
        {showSuggest && suggestions.length > 0 && (
          <ul role="listbox" className="card absolute z-20 mt-2 w-full space-y-1 p-2">
            {suggestions.map((c) => (
              <li key={c.iso} role="option" aria-selected={false}>
                <button
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-white/10"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setSelected(c);
                    setShowSuggest(false);
                  }}
                >
                  <FlagThumb iso={c.iso} className="h-5" />
                  <span className="text-white">{name(c)}</span>
                  <span className="ml-auto text-xs text-slate-500">{continentName(c.continent)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Kontinent">
        {([{ id: 'ALL' as Filter, label: lang === 'de' ? 'Alle' : 'All' }, ...CONTINENTS.map((c) => ({ id: c.id as Filter, label: continentName(c.id) }))]).map(
          (f) => (
            <button
              key={f.id}
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`chip min-h-10 px-4 text-sm transition ${
                filter === f.id ? 'border-indigo-100/20 bg-indigo-100/[0.07] text-white' : 'hover:bg-white/[0.07]'
              }`}
            >
              {f.id === 'ALL' && <Globe size={14} />} {f.label}
            </button>
          ),
        )}
      </div>

      {list.length === 0 ? (
        <Empty
          icon={<SearchX size={40} />}
          title="Keine Länder gefunden"
          text="Passe Suche oder Kontinent-Filter an."
          action={
            <button
              className="btn-ghost"
              onClick={() => {
                setQuery('');
                setFilter('ALL');
              }}
            >
              Filter zurücksetzen
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {list.map((c) => (
            <button
              key={c.iso}
              onClick={() => setSelected(c)}
              className="card card-interactive flex min-h-36 flex-col items-center gap-3 p-4 text-center"
            >
              <div className="flex h-16 w-full items-center justify-center">
                <FlagThumb iso={c.iso} className="h-12 max-w-full" />
              </div>
              <div className="text-center">
                <div className="font-semibold text-white">{name(c)}</div>
                <div className="text-xs text-slate-400">{continentName(c.continent)}</div>
              </div>
            </button>
          ))}
        </div>
      )}

      <AnimatePresence>
        {selected && (
          <motion.div
            className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/75 p-3 backdrop-blur-sm sm:p-5"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelected(null)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label={name(selected)}
              className="card my-auto max-h-[min(90vh,52rem)] w-full max-w-2xl space-y-5 overflow-y-auto border-white/10 bg-ink-900"
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl font-bold text-white">{name(selected)}</h2>
                  <p className="text-sm text-slate-400">{lang === 'de' ? selected.en : selected.de}</p>
                </div>
                <button className="btn-ghost px-3 py-3" aria-label="Schließen" onClick={() => setSelected(null)}>
                  <X size={18} />
                </button>
              </div>

              <FlagImage country={selected} className="h-56 sm:h-72" />

              <div className="flex flex-wrap gap-2">
                <span className="chip">{continentName(selected.continent)}</span>
                <span className="chip">{TIER_LABEL[selected.tier]}</span>
                {selected.territory && <span className="chip">Gebiet</span>}
                {stat && (
                  <span className="chip">
                    {stat.correct} richtig · {stat.wrong} falsch
                  </span>
                )}
              </div>

              {similar.length > 0 && (
                <section>
                  <h3 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate-400">Ähnliche Flaggen</h3>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <div className="rounded-xl border border-indigo-100/20 bg-indigo-100/[0.04] p-3 text-center">
                      <div className="flex h-14 items-center justify-center">
                        <FlagThumb iso={selected.iso} className="h-12 max-w-full" />
                      </div>
                      <div className="mt-2 text-xs font-semibold text-white">{name(selected)}</div>
                    </div>
                    {similar.map((s) => (
                      <button
                        key={s.iso}
                        onClick={() => setSelected(s)}
                        className="rounded-xl border border-white/10 bg-white/5 p-3 text-center transition hover:bg-white/10"
                      >
                        <div className="flex h-14 items-center justify-center">
                          <FlagThumb iso={s.iso} className="h-12 max-w-full" />
                        </div>
                        <div className="mt-2 text-xs text-slate-200">{name(s)}</div>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
