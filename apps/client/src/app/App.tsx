import CssBaseline from '@mui/material/CssBaseline';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { Route, Routes } from 'react-router';
import { HomePage } from '@/pages/home';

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
      </Routes>
    </ThemeProvider>
  );
}
