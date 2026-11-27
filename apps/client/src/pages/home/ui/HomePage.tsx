import Container from '@mui/material/Container';
import Typography from '@mui/material/Typography';

export function HomePage() {
  return (
    <Container component="main" maxWidth="md" sx={{ py: 6 }}>
      <Typography component="h1" variant="h4">Smart Home</Typography>
    </Container>
  );
}
