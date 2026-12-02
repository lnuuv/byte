import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { LazyMotion, MotionConfig, domAnimation } from 'motion/react';
import { QueryClientProvider } from '@tanstack/react-query';
import './styles/index.css';
import { loadPublicConfig } from './lib/config';
import { initSupabase } from './lib/supabase';
import { queryClient } from './lib/query';
import { I18nProvider } from './lib/i18n';
import { ThemeProvider } from './lib/theme';
import { AuthProvider } from './lib/auth';
import { ToastProvider } from './components/ui';
import { AppRouter } from './router';

const root = createRoot(document.getElementById('root')!);

function Fatal({ message }: { message: string }) {
  return (
    <div style={{ padding: 32, fontFamily: 'system-ui', maxWidth: 560, margin: '10vh auto' }}>
      <h1 style={{ fontSize: 20 }}>BTEC AI</h1>
      <p>{message}</p>
      <button onClick={() => location.reload()} style={{ marginTop: 12, padding: '8px 14px' }}>Retry / إعادة المحاولة</button>
    </div>
  );
}

loadPublicConfig()
  .then((cfg) => {
    initSupabase(cfg);
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <I18nProvider>
            <ThemeProvider>
              <LazyMotion features={domAnimation} strict>
                <MotionConfig reducedMotion="user">
                  <ToastProvider>
                    <AuthProvider>
                      <AppRouter />
                    </AuthProvider>
                  </ToastProvider>
                </MotionConfig>
              </LazyMotion>
            </ThemeProvider>
          </I18nProvider>
        </QueryClientProvider>
      </StrictMode>,
    );
  })
  .catch(() => root.render(<Fatal message="The server could not be reached. / تعذّر الوصول إلى الخادم." />));
