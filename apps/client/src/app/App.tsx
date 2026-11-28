import { lazy, Suspense } from 'react';
import CssBaseline from '@mui/material/CssBaseline';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import Typography from '@mui/material/Typography';
import { Route, Routes } from 'react-router';
import { HomePage } from '@/pages/home';

const RoomsPage = lazy(() => import('@/pages/rooms').then(({ RoomsPage }) => ({ default: RoomsPage })));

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
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/rooms" element={(
          <Suspense fallback={<Typography role="status" sx={{ p: 3 }}>Загрузка…</Typography>}>
            <RoomsPage />
          </Suspense>
        )} />
      </Routes>
    </ThemeProvider>
  );
}
