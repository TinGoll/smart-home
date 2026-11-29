import { lazy, Suspense } from 'react';
import CssBaseline from '@mui/material/CssBaseline';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import { Route, Routes } from 'react-router';
import { HomePage } from '@/pages/home';
import { OperatorSessionProvider } from '@/shared/auth/operator-session';
import { quickControlRoute } from '@/shared/config/quick-control';

const RoomsPage = lazy(() => import('@/pages/rooms').then(({ RoomsPage }) => ({ default: RoomsPage })));
const AutomationsPage = lazy(() => import('@/pages/automations').then(({ AutomationsPage }) => ({ default: AutomationsPage })));
const ScenesPage = lazy(() => import('@/pages/scenes').then(({ ScenesPage }) => ({ default: ScenesPage })));
const HistoryPage = lazy(() => import('@/pages/history').then(({ HistoryPage }) => ({ default: HistoryPage })));
const QuickControlPage = lazy(() => import('@/pages/quick-control').then(({ QuickControlPage }) => ({ default: QuickControlPage })));

const theme = createTheme({
  palette: {
    mode: 'dark',
    background: { default: '#101318', paper: '#191E25' },
    text: { primary: '#E7EBF0', secondary: '#9CA8B7' },
    primary: { main: '#44C9B0' },
    divider: '#2A313B',
  },
  shape: { borderRadius: 12 },
  typography: { fontFamily: 'system-ui, sans-serif' },
});

export function App() {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <OperatorSessionProvider>
        <Suspense fallback={<Typography role="status" sx={{ p: 3 }}>Загрузка…</Typography>}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/rooms" element={<RoomsPage />} />
            <Route path="/automations" element={<AutomationsPage />} />
            <Route path="/scenes" element={<ScenesPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path={quickControlRoute} element={<QuickControlPage />} />
          </Routes>
        </Suspense>
      </OperatorSessionProvider>
    </ThemeProvider>
  );
}
