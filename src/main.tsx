import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { StoreProvider } from './store/StoreContext';
import { AuthProvider } from './context/AuthContext';
import { AccountXpProvider } from './context/AccountXpContext';
import { UiVariantProvider } from './context/UiVariantContext';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <StoreProvider>
        <AuthProvider>
          <AccountXpProvider>
            <UiVariantProvider>
              <App />
            </UiVariantProvider>
          </AccountXpProvider>
        </AuthProvider>
      </StoreProvider>
    </BrowserRouter>
  </StrictMode>,
);
