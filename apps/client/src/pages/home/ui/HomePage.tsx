import { useEffect, useState } from 'react';
import Container from '@mui/material/Container';
import Typography from '@mui/material/Typography';
import { watchDevices, type DeviceStreamState } from '@/shared/api/device-stream';

export function HomePage() {
  const [stream, setStream] = useState<DeviceStreamState>({ status: 'connecting', devices: [] });
  useEffect(() => watchDevices(setStream), []);

  const online = stream.devices.filter(({ availability }) => availability === 'online').length;
  const status = stream.status === 'live' ? `Устройств в сети ${online} из ${stream.devices.length}`
    : stream.status === 'connecting' ? 'Подключение к устройствам…' : 'Восстановление соединения…';

  return (
    <Container component="main" maxWidth="md" sx={{ py: 6 }}>
      <Typography component="h1" variant="h4">Smart Home</Typography>
      <Typography role="status" color="text.secondary" sx={{ mt: 1 }}>{status}</Typography>
    </Container>
  );
}
