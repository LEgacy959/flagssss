import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Country } from '../data/countries';

interface Props {
  country: Pick<Country, 'iso' | 'flag' | 'flagHi' | 'en'>;
  className?: string;
  hidden?: boolean;
}

/** Zeigt die Flagge unverzerrt (object-contain) mit Lade- und Fehlerzustand. */
export function FlagImage({ country, className = '', hidden }: Props) {
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);

  return (
    <div className={`relative flex items-center justify-center ${className}`}>
      {state === 'loading' && <div className="skeleton absolute inset-0 rounded-xl" />}
      {state === 'error' ? (
        <button
          onClick={() => {
            setState('loading');
            setAttempt((a) => a + 1);
          }}
          className="btn-ghost text-sm"
        >
          <RotateCcw size={16} /> Flagge konnte nicht geladen werden – erneut versuchen
        </button>
      ) : (
        <img
          key={`${country.iso}-${attempt}`}
          src={`${country.flag}${attempt ? `?r=${attempt}` : ''}`}
          srcSet={`${country.flag} 640w, ${country.flagHi} 1280w`}
          sizes="(max-width: 640px) 90vw, 560px"
          alt={hidden ? 'Flagge' : `Flagge von ${country.en}`}
          draggable={false}
          onLoad={() => setState('ok')}
          onError={() => setState('error')}
          className={`max-h-full max-w-full rounded-lg object-contain shadow-2xl shadow-black/60 ring-1 ring-white/10 transition-opacity duration-300 ${
            state === 'ok' ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </div>
  );
}

export function FlagThumb({ iso, className = 'h-6' }: { iso: string; className?: string }) {
  return (
    <img
      src={`https://flagcdn.com/h40/${iso}.png`}
      alt=""
      loading="lazy"
      className={`w-auto rounded-sm object-contain ring-1 ring-white/10 ${className}`}
    />
  );
}
