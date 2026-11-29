import { lazy, Suspense, useRef, useState } from 'react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Container from '@mui/material/Container';
import Dialog from '@mui/material/Dialog';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import Skeleton from '@mui/material/Skeleton';
import Typography from '@mui/material/Typography';
import { OperatorLoginForm } from '@/features/operator-login';
import { useHomeSettings } from '@/shared/api/home-settings';
import { useDeviceStream } from '@/shared/api/use-device-stream';
import { HomeHeader } from '@/widgets/home-header';
import { DeviceCard } from './DeviceCard';
import styles from './dashboard.module.css';

const AssistantPanel = lazy(() => import('./AssistantPanel').then(
  ({ AssistantPanel }) => ({ default: AssistantPanel }),
  () => ({
    default: ({ open }: { open: boolean }) => open ? (
      <Alert id="assistant-panel" severity="error">Не удалось загрузить чат. Обновите страницу и попробуйте снова.</Alert>
    ) : null,
  }),
));

export function HomePage() {
  const [assistantPanel, setAssistantPanel] = useState<'idle' | 'open' | 'closed'>('idle');
  const [loginOpen, setLoginOpen] = useState(false);
  const assistantOpen = assistantPanel === 'open';
  const assistantToggle = useRef<HTMLButtonElement>(null);
  const { status, devices } = useDeviceStream();
  const { data: settings, error: settingsError } = useHomeSettings();
  const live = status === 'live';
  const connecting = status === 'connecting';
  const online = devices.filter(({ availability }) => availability === 'online').length;
  const visibleDevices = settings?.dashboard.showOfflineDevices === false
    ? devices.filter(({ availability }) => availability !== 'offline') : devices;
  const preferencesByDevice = new Map(settings?.devicePreferences.map((device) => [device.deviceId, device]));
  const roomNames = new Map(settings?.rooms.map((room) => [room.id, room.name]));
  const connectionLabel = live ? 'Локальное подключение'
    : connecting ? 'Подключение к устройствам…' : 'Восстановление соединения…';
  function closeAssistant() {
    setAssistantPanel('closed');
    assistantToggle.current?.focus();
  }

  return (
    <>
      <HomeHeader status={(
        <Chip
          role="status"
          label={connectionLabel}
          variant="outlined"
          color={live ? 'success' : connecting ? 'default' : 'warning'}
          className={styles.badge}
        />
      )} />
      <Container component="main" maxWidth="lg" className={styles.dashboard}>
        <div className={styles.pageHeading}>
          <Typography component="h1" className={styles.pageTitle}>Мой дом</Typography>
          <Button
            ref={assistantToggle}
            variant="outlined"
            aria-expanded={assistantOpen}
            aria-controls={assistantOpen ? 'assistant-panel' : undefined}
            onClick={() => setAssistantPanel(assistantOpen ? 'closed' : 'open')}
          >
            Папсель
          </Button>
        </div>

        {status === 'reconnecting' && (
          <Alert severity="warning">
            Связь с сервером потеряна. Подключение восстановится автоматически.
            {devices.length > 0 && ' Показаны последние полученные данные. Управление приостановлено.'}
          </Alert>
        )}
        {settingsError && live && <Alert severity="warning">Не удалось обновить настройки дома.</Alert>}

        <div className={styles.workspace} data-assistant-open={assistantOpen}>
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
            {live && visibleDevices.length === 0 && (
              <Typography className={styles.empty} color="text.secondary">
                {devices.length === 0 ? 'Устройства ещё не обнаружены.' : 'Устройства не в сети скрыты в настройках.'}
              </Typography>
            )}
            {visibleDevices.length > 0 && (
              <div className={styles.deviceGrid}>
                {visibleDevices.map((device) => {
                  const preference = preferencesByDevice.get(device.id);
                  return (
                    <DeviceCard
                      key={device.id}
                      device={device}
                      live={live}
                      displayName={preference?.displayName ?? device.friendlyName}
                      roomName={preference?.roomId ? roomNames.get(preference.roomId) : undefined}
                      onLoginRequired={() => setLoginOpen(true)}
                    />
                  );
                })}
              </div>
            )}
          </section>
          {assistantPanel !== 'idle' && (
            <Suspense fallback={assistantOpen ? <Typography role="status">Загрузка ассистента…</Typography> : null}>
              <AssistantPanel open={assistantOpen} onClose={closeAssistant} />
            </Suspense>
          )}
        </div>
        <Dialog open={loginOpen} onClose={() => setLoginOpen(false)} aria-labelledby="device-login-title">
          <DialogTitle id="device-login-title">Вход для управления устройствами</DialogTitle>
          <DialogContent>
            <OperatorLoginForm onLogin={() => setLoginOpen(false)} onCancel={() => setLoginOpen(false)} />
          </DialogContent>
        </Dialog>
      </Container>
    </>
  );
}
