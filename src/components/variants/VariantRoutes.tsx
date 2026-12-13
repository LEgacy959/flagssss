import { lazy } from 'react';
import { Layout } from '../Layout';
import Home from '../../pages/Home';
import { useUiVariant } from '../../context/UiVariantContext';

// Alternative shells load on demand; builds without the switcher never request them.
const AtlasLayout = lazy(() => import('./atlas/AtlasLayout'));
const AtlasHome = lazy(() => import('./atlas/AtlasHome'));
const ArenaLayout = lazy(() => import('./arena/ArenaLayout'));
const ArenaHome = lazy(() => import('./arena/ArenaHome'));

/** App shell for the active UI variant. Variant 1 is the unchanged production layout. */
export function VariantLayout() {
  const { variant } = useUiVariant();
  if (variant === 2) return <AtlasLayout />;
  if (variant === 3) return <ArenaLayout />;
  return <Layout />;
}

/** Start page for the active UI variant. All other pages are shared by every variant. */
export function VariantHome() {
  const { variant } = useUiVariant();
  if (variant === 2) return <AtlasHome />;
  if (variant === 3) return <ArenaHome />;
  return <Home />;
}
