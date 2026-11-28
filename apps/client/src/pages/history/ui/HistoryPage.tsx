import { useState } from 'react';
import type { HistoryRange, TemperaturePoint } from '@smart-home/shared';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useHomeSettings } from '@/shared/api/home-settings';
import { useTemperatureHistory } from '@/shared/api/telemetry';
import { HomeHeader } from '@/widgets/home-header';
import { formatTemperature } from '../model/temperature-format';
import { MonitoringPanel } from './MonitoringPanel';
import { TemperatureChart } from './TemperatureChart';

const reportTimeFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });

export function HistoryPage() {
  const [range, setRange] = useState<HistoryRange>('hour');
  const [sensorId, setSensorId] = useState('');
  const { data, error, isLoading, mutate } = useTemperatureHistory(range, sensorId);
  const { data: home } = useHomeSettings();
  const names = new Map(home?.devicePreferences.map(({ deviceId, displayName }) => [deviceId, displayName]));
  const chosen = sensorId || data?.deviceId || '';
  const knownSensor = data?.sensors.some(({ id }) => id === chosen);
  const history = !error && !isLoading ? data : undefined;

  return (
    <>
      <HomeHeader />
      <Container component="main" maxWidth="lg" sx={{ py: { xs: 4, md: 7 } }}>
        <Stack spacing={3}>
          <Typography component="h1" variant="h3" sx={{ fontWeight: 700, fontSize: { xs: '2rem', md: '2.625rem' } }}>
            История
          </Typography>
          <MonitoringPanel />
          <Paper component="section" aria-labelledby="temperature-title" variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
            <Stack spacing={2}>
              <Typography id="temperature-title" component="h2" variant="h5" fontWeight={650}>Температура</Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <TextField select size="small" label="Датчик" value={chosen} disabled={!data?.sensors.length}
                  onChange={(event) => setSensorId(event.target.value)}
                  slotProps={{ inputLabel: { shrink: true }, select: { native: true } }}
                  sx={{ minWidth: { sm: 230 }, maxWidth: '100%' }}>
                  <option value="" disabled>{data ? 'Датчиков пока нет' : 'Загружаем датчики…'}</option>
                  {chosen && !knownSensor && <option value={chosen}>{names.get(chosen) ?? chosen}</option>}
                  {data?.sensors.map(({ id, friendlyName }) => (
                    <option value={id} key={id}>{names.get(id) ?? friendlyName}</option>
                  ))}
                </TextField>
                <TextField select size="small" label="Период" value={range}
                  onChange={(event) => {
                    const next = event.target.value;
                    if (next === 'hour' || next === 'day' || next === 'week') setRange(next);
                  }}
                  slotProps={{ inputLabel: { shrink: true }, select: { native: true } }}
                  sx={{ minWidth: { sm: 192 } }}>
                  <option value="hour">Последний час</option>
                  <option value="day">Последние 24 часа</option>
                  <option value="week">Последние 7 дней</option>
                </TextField>
              </Stack>
              {error && <Alert severity="error" action={<Button color="inherit" onClick={() => void mutate()}>Повторить</Button>}>
                Не удалось загрузить историю температуры.
              </Alert>}
              {isLoading && !error && <Typography role="status" color="text.secondary">Загружаем показания…</Typography>}
              {history && history.points.length === 0 && (
                <Typography color="text.secondary">За выбранный период показаний нет.</Typography>
              )}
              {history && history.points.length > 0 && (
                <>
                  <Typography variant="body2" color="text.secondary">
                    Последнее показание каждого интервала {history.intervalMs < 60_000
                      ? `в ${history.intervalMs / 1_000} с` : `в ${history.intervalMs / 60_000} мин`}
                  </Typography>
                  {history.points.length > 1 && <TemperatureChart history={history} />}
                  <RecentReadings points={history.points} />
                </>
              )}
            </Stack>
          </Paper>
        </Stack>
      </Container>
    </>
  );
}

function RecentReadings({ points }: { points: TemperaturePoint[] }) {
  return (
    <Table size="small" aria-label="Последние показания температуры">
      <TableHead>
        <TableRow><TableCell>Время отчёта</TableCell><TableCell align="right">Температура</TableCell></TableRow>
      </TableHead>
      <TableBody>
        {points.slice(-12).reverse().map(({ recordedAt, celsius }) => (
          <TableRow key={recordedAt}>
            <TableCell>
              <time dateTime={new Date(recordedAt).toISOString()}>{reportTimeFormat.format(recordedAt)}</time>
            </TableCell>
            <TableCell align="right">{formatTemperature(celsius)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
