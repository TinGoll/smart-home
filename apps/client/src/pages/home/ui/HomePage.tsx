import { useEffect, useState } from 'react';
import Alert from '@mui/material/Alert';
import Chip from '@mui/material/Chip';
import Container from '@mui/material/Container';
import Skeleton from '@mui/material/Skeleton';
import Typography from '@mui/material/Typography';
import { watchDevices, type DeviceStreamState } from '@/shared/api/device-stream';
import { DeviceCard } from './DeviceCard';
import styles from './dashboard.module.css';

export function HomePage() {
  const [stream, setStream] = useState<DeviceStreamState>({ status: 'connecting', devices: [] });
  useEffect(() => watchDevices(setStream), []);

  const { status, devices } = stream;
  const live = status === 'live';
  const connecting = status === 'connecting';
  const online = devices.filter(({ availability }) => availability === 'online').length;
  const connectionLabel = live ? 'Локальное подключение'
    : connecting ? 'Подключение к устройствам…' : 'Восстановление соединения…';

  return (
    <>
      <header className={styles.header}>
        <Container maxWidth="lg" className={styles.headerContent}>
          <div className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true"><span /></span>
            Smart Home
          </div>
          <Chip
            role="status"
            label={connectionLabel}
            variant="outlined"
            color={live ? 'success' : connecting ? 'default' : 'warning'}
            className={styles.badge}
          />
        </Container>
      </header>
      <Container component="main" maxWidth="lg" className={styles.dashboard}>
        <Typography component="h1" className={styles.pageTitle}>Мой дом</Typography>

        {status === 'reconnecting' && (
          <Alert severity="warning">
            Связь с сервером потеряна. Подключение восстановится автоматически.
            {devices.length > 0 && ' Показаны последние полученные данные. Управление приостановлено.'}
          </Alert>
        )}

        <section aria-labelledby="devices-title" aria-busy={connecting}>
          <div className={styles.sectionHeader}>
            <Typography id="devices-title" component="h2" variant="h5" fontWeight={650}>Устройства</Typography>
            {live && (
              <Typography color="text.secondary">Устройств в сети {online} из {devices.length}</Typography>
            )}
          </div>
          {connecting && (
            <div className={styles.deviceGrid} aria-hidden="true">
              {[1, 2, 3].map((slot) => <Skeleton key={slot} variant="rounded" height={202} />)}
            </div>
          )}
          {live && devices.length === 0 && (
            <Typography className={styles.empty} color="text.secondary">Устройства ещё не обнаружены.</Typography>
          )}
          {devices.length > 0 && (
            <div className={styles.deviceGrid}>
              {devices.map((device) => <DeviceCard key={device.id} device={device} live={live} />)}
            </div>
          )}
        </section>
      </Container>
    </>
  );
}
