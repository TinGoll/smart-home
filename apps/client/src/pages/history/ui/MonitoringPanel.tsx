import type { DeviceAvailability } from '@smart-home/shared';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useMonitoringStatus } from '@/shared/api/telemetry';

const labels: Record<DeviceAvailability, string> = {
  online: 'Доступен',
  offline: 'Недоступен',
  unknown: 'Статус неизвестен',
};

const checkTimeFormat = new Intl.DateTimeFormat('ru-RU', { timeStyle: 'medium' });

export function MonitoringPanel() {
  const { data: current } = useMonitoringStatus();
  const components: { label: string; status: DeviceAvailability }[] = [
    { label: 'API', status: current === null ? 'offline' : current?.api ?? 'unknown' },
    { label: 'MQTT', status: current?.mqtt ?? 'unknown' },
    { label: 'Zigbee2MQTT', status: current?.zigbee ?? 'unknown' },
    { label: 'SQLite', status: current?.sqlite ?? 'unknown' },
  ];

  return (
    <Stack component="section" spacing={1.5} aria-labelledby="monitoring-title">
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={0.5}>
        <Typography id="monitoring-title" component="h2" variant="h5" fontWeight={650}>Состояние компонентов</Typography>
        {current && (
          <Typography variant="body2" color="text.secondary">
            Устройств в сети {current.onlineDevices} из {current.knownDevices}
          </Typography>
        )}
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' }, gap: 1.5 }}>
        {components.map(({ label, status }) => (
          <Paper variant="outlined" key={label} sx={{ p: { xs: 1.5, sm: 2 }, overflowWrap: 'anywhere' }}>
            <Typography fontWeight={650}>{label}</Typography>
            <Typography variant="body2" color={status === 'online' ? 'success.light' : status === 'offline'
              ? 'warning.light' : 'text.secondary'}>
              {labels[status]}
            </Typography>
          </Paper>
        ))}
      </Box>
      {current && (
        <Typography variant="body2" color="text.secondary">
          Обновлено в {checkTimeFormat.format(current.checkedAt)}
        </Typography>
      )}
    </Stack>
  );
}
