import { useState } from 'react';
import type { Room } from '@smart-home/shared';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import FormControlLabel from '@mui/material/FormControlLabel';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { HomeHeader } from '@/widgets/home-header';
import { useDeviceStream } from '@/shared/api/use-device-stream';
import {
  createRoom, deleteRoom, HomeSettingsError, renameRoom, saveDashboardPreferences, saveDevicePreferences, useHomeSettings,
} from '@/shared/api/home-settings';
import { DevicePreferencesForm } from './DevicePreferencesForm';
import { RoomForm } from './RoomForm';

export function RoomsPage() {
  const { data, error, mutate } = useHomeSettings();
  const { status, devices } = useDeviceStream();
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState<string>();
  const [roomToDelete, setRoomToDelete] = useState<Room | null>(null);
  const deviceNames = new Map(devices.map((device) => [device.id, device.friendlyName]));
  const devicePreferences = new Map(data?.devicePreferences.map((preference) => [preference.deviceId, preference]));
  const deviceIds = new Set([...deviceNames.keys(), ...devicePreferences.keys()]);

  async function save(write: () => Promise<void>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setWriteError(undefined);
    try {
      await write();
      await mutate();
      return true;
    } catch (cause) {
      if (cause instanceof HomeSettingsError && cause.status === 409) {
        setWriteError('Комната с таким названием уже есть.');
      } else if (cause instanceof HomeSettingsError && cause.status === 404) {
        setWriteError('Комната уже удалена. Проверьте список и повторите действие.');
        await mutate();
      } else if (cause instanceof HomeSettingsError && cause.status === 400) {
        setWriteError('Проверьте название и выбранную комнату.');
      } else {
        setWriteError('Не удалось подтвердить сохранение. Проверьте подключение и попробуйте ещё раз.');
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <HomeHeader />
      <Container component="main" maxWidth="lg" sx={{ py: { xs: 4, md: 7 } }}>
        <Stack spacing={3}>
          <Typography component="h1" variant="h3" sx={{ fontWeight: 700, fontSize: { xs: '2rem', md: '2.625rem' } }}>
            Комнаты
          </Typography>
          {error && (
            <Alert severity="error" action={<Button color="inherit" onClick={() => void mutate()}>Повторить</Button>}>
              Не удалось загрузить настройки дома.
            </Alert>
          )}
          {writeError && <Alert severity="error">{writeError}</Alert>}
          {busy && <Typography role="status" color="text.secondary">Сохраняем изменения…</Typography>}
          {!data && !error && <Typography role="status" color="text.secondary">Загружаем настройки…</Typography>}
          {data && (
            <>
              <Paper variant="outlined" sx={{ p: 2.5 }}>
                <Stack spacing={2}>
                  <RoomForm busy={busy} save={(name) => save(() => createRoom(name))} />
                  {data.rooms.map((room) => (
                    <RoomForm
                      key={room.id}
                      room={room}
                      busy={busy}
                      save={(name) => save(() => renameRoom(room.id, name))}
                      confirmDelete={() => setRoomToDelete(room)}
                    />
                  ))}
                </Stack>
              </Paper>
              <Stack component="section" aria-labelledby="device-preferences-title" spacing={1.5}>
                <Typography id="device-preferences-title" component="h2" variant="h5" fontWeight={650}>
                  Устройства
                </Typography>
                {status !== 'live' && (
                  <Typography role="status" color="text.secondary">
                    {status === 'connecting' ? 'Загружаем список устройств…' : 'Восстанавливаем связь с устройствами…'}
                  </Typography>
                )}
                {status === 'live' && deviceIds.size === 0 && (
                  <Typography color="text.secondary">Устройства ещё не обнаружены.</Typography>
                )}
                {[...deviceIds].map((id) => (
                  <DevicePreferencesForm
                    key={id}
                    id={id}
                    friendlyName={deviceNames.get(id)}
                    preferences={devicePreferences.get(id)}
                    rooms={data.rooms}
                    busy={busy}
                    save={(preferences) => save(() => saveDevicePreferences(id, preferences))}
                  />
                ))}
              </Stack>
              <Paper component="section" aria-labelledby="dashboard-preferences-title" variant="outlined" sx={{ p: 2.5 }}>
                <Typography id="dashboard-preferences-title" component="h2" variant="h5" fontWeight={650}>
                  Настройки панели
                </Typography>
                <FormControlLabel
                  label="Показывать устройства не в сети"
                  control={<Switch checked={data.dashboard.showOfflineDevices} disabled={busy}
                    onChange={(_event, checked) => void save(() => saveDashboardPreferences({ showOfflineDevices: checked }))} />}
                />
              </Paper>
            </>
          )}
        </Stack>
      </Container>
      <Dialog open={roomToDelete !== null} onClose={() => setRoomToDelete(null)} aria-labelledby="delete-room-title">
        <DialogTitle id="delete-room-title">Удалить комнату «{roomToDelete?.name}»?</DialogTitle>
        <DialogContent>
          <DialogContentText>Устройства этой комнаты останутся в списке без привязки к комнате.</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button autoFocus onClick={() => setRoomToDelete(null)}>Отмена</Button>
          <Button color="error" disabled={!roomToDelete || busy} onClick={() => {
            if (!roomToDelete) return;
            const { id } = roomToDelete;
            setRoomToDelete(null);
            void save(() => deleteRoom(id));
          }}>Удалить</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
