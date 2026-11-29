import { useEffect, useState } from 'react';
import type { DeviceView, SwitchState } from '@smart-home/shared';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { Link, Navigate, useParams } from 'react-router';
import { OperatorLoginForm } from '@/features/operator-login';
import { DeviceCommandError, sendDeviceCommand } from '@/shared/api/device-command';
import { useHomeSettings } from '@/shared/api/home-settings';
import { useDeviceStream } from '@/shared/api/use-device-stream';
import { logoutOperator } from '@/shared/auth/operator-api';
import { useOperatorSession } from '@/shared/auth/operator-session';
import { quickControlPath } from '@/shared/config/quick-control';
import { powerActionLabels } from '@/shared/ui/device-command-labels';

const reportTimeoutMs = 11_000;
const temperatureFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const commandErrors: Partial<Record<number, string>> = {
  401: 'Сессия завершилась. Войдите снова.',
  403: 'Нет доступа к управлению этим устройством.',
  409: 'Уже выполняется другая команда.',
  503: 'Устройство или связь недоступны.',
};

type Request = { status: 'sending' } | { status: 'waiting'; value: SwitchState } | { status: 'error'; message: string };

export function QuickControlPage() {
  const { deviceId } = useParams();
  const id = deviceId?.toLowerCase();
  const valid = id && /^0x[0-9a-f]{16}$/u.test(id);
  if (valid && id !== deviceId) return <Navigate to={quickControlPath(id)} replace />;
  return (
    <Container component="main" maxWidth="xs" sx={{ display: 'flex', flexDirection: 'column', gap: 2, minHeight: '100dvh', py: 3 }}>
      <Button component={Link} to="/" sx={{ alignSelf: 'start' }}>К обзору</Button>
      {valid
        ? <QuickDevice key={id} id={id} />
        : <Alert severity="error">Некорректный адрес устройства.</Alert>}
    </Container>
  );
}

function QuickDevice({ id }: { id: string }) {
  const { devices, status } = useDeviceStream();
  const { data: settings } = useHomeSettings();
  const { session, setSession } = useOperatorSession();
  const [request, setRequest] = useState<Request | null>(null);
  const [leaving, setLeaving] = useState(false);
  const device = devices.find((item) => item.id === id);
  const name = settings?.devicePreferences.find((item) => item.deviceId === id)?.displayName
    ?? device?.friendlyName ?? 'Устройство';
  const state = device?.reportedState.state;
  const temperature = device?.reportedState.temperature;
  const pending = device?.pendingCommand;
  const target = nextPowerAction(device);
  const waiting = request?.status === 'waiting' && request.value !== state;
  const online = status === 'live' && device?.availability === 'online';
  const commandStatus = pending || waiting ? 'Ожидание отчёта устройства…'
    : request?.status === 'sending' ? 'Отправка команды…' : undefined;

  useEffect(() => {
    const manifest = document.createElement('link');
    manifest.rel = 'manifest';
    manifest.href = `/devices/${id}/manifest.webmanifest`;
    document.head.append(manifest);
    return () => manifest.remove();
  }, [id]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = name;
    return () => { document.title = previousTitle; };
  }, [name]);

  useEffect(() => {
    if (request?.status !== 'waiting') return;
    if (!waiting) {
      setRequest(null);
      return;
    }
    const timeout = setTimeout(() => {
      setRequest({ status: 'error', message: 'Устройство не подтвердило команду вовремя.' });
    }, reportTimeoutMs);
    return () => clearTimeout(timeout);
  }, [request, waiting]);

  async function send(value: SwitchState) {
    if (!session || !online || pending || leaving || request?.status === 'sending' || waiting) return;
    setRequest({ status: 'sending' });
    try {
      await sendDeviceCommand(id, { property: 'state', value }, session.token);
      setRequest({ status: 'waiting', value });
    } catch (error) {
      const code = error instanceof DeviceCommandError ? error.status : undefined;
      if (code === 401) {
        setSession((current) => current === session ? null : current);
      }
      setRequest({ status: 'error', message: commandErrors[code ?? 0] ?? 'Сервер не подтвердил приём команды.' });
    }
  }

  async function logout() {
    if (!session || leaving) return;
    setLeaving(true);
    try {
      await logoutOperator(session.token);
      setSession((current) => current === session ? null : current);
      setRequest(null);
    } catch {
      setRequest({ status: 'error', message: 'Не удалось завершить сессию. Попробуйте ещё раз.' });
    } finally {
      setLeaving(false);
    }
  }

  const availability = status === 'connecting' ? 'Подключение…'
    : status === 'reconnecting' ? 'Восстановление соединения…'
      : device?.availability === 'online' ? 'В сети'
        : device?.availability === 'offline' ? 'Не в сети' : 'Доступность неизвестна';
  const reading = state === 'ON' ? 'Включено' : state === 'OFF' ? 'Выключено'
    : temperature !== undefined ? `${temperatureFormat.format(temperature)} °C` : 'Нет данных';

  return (
    <Paper variant="outlined" sx={{ display: 'flex', flexDirection: 'column', flex: 1, p: { xs: 2.5, sm: 3 } }}>
      <Stack spacing={{ xs: 1.5, sm: 2 }} sx={{ flex: 1 }}>
        <Typography component="h1" variant="h4" sx={{ overflowWrap: 'anywhere' }}>{name}</Typography>
        {(device || status !== 'live') && <Typography role="status" color="text.secondary">{availability}</Typography>}
        {device && <Typography aria-live="polite" variant="h5" fontWeight={650}>{reading}</Typography>}
        {!device && status === 'live' && <Alert severity="warning">Устройство пока не обнаружено.</Alert>}
        {device && !target && <Typography color="text.secondary">Управление питанием недоступно.</Typography>}
        <Stack spacing={1} sx={{ flex: 1, justifyContent: 'center' }}>
          {target && (
            <Button variant="contained" size="large"
              sx={{
                alignSelf: 'center', width: 'clamp(9rem, 48vw, 12rem)', maxWidth: '100%', aspectRatio: '1',
                px: 1, borderRadius: '50%', fontSize: '1.25rem', fontWeight: 700, overflowWrap: 'anywhere',
                ...(state === 'OFF' && {
                  '&:not(.Mui-disabled)': {
                    bgcolor: 'grey.700', color: 'common.white',
                    '&:hover': { bgcolor: 'grey.800' },
                  },
                }),
              }}
              disabled={!session || !online || Boolean(pending) || leaving || request?.status === 'sending' || waiting}
              onClick={() => void send(target)}>
              {powerActionLabels[target]}
            </Button>
          )}
          {request?.status === 'error' && <Alert severity="error">{request.message}</Alert>}
          {(target || commandStatus) && (
            <Typography role="status" variant="body2" color="text.secondary" textAlign="center" sx={{ minBlockSize: '2lh' }}>
              {commandStatus}
            </Typography>
          )}
        </Stack>
        {!session && target && (
          <>
            <Typography>Войдите, чтобы управлять устройством.</Typography>
            <OperatorLoginForm autoFocus={false} onLogin={() => setRequest(null)} />
          </>
        )}
        {session && (
          <Button sx={{ alignSelf: 'start' }} disabled={leaving || request?.status === 'sending' || waiting}
            onClick={() => void logout()}>Выйти</Button>
        )}
        <Typography component="details" variant="body2" color="text.secondary" sx={{ '& summary': { cursor: 'pointer' } }}>
          <summary>Добавить на главный экран</summary>
          В Safari выберите «Поделиться» → «На экран „Домой“» и включите «Открыть как веб‑приложение».
          В Chrome откройте меню → «Добавить на главный экран» → «Установить», если этот пункт доступен.
        </Typography>
      </Stack>
    </Paper>
  );
}

function nextPowerAction(device: DeviceView | undefined): SwitchState | undefined {
  if (!device || (device.kind !== 'light' && device.kind !== 'switch')) return;
  const capability = device.capabilities.find((item) => item.property === 'state');
  if (!capability?.writable || !capability.reported) return;
  const state = device.reportedState.state;
  const target = state === 'ON' ? 'OFF' : state === 'OFF' ? 'ON' : capability.values[0];
  return target && capability.values.includes(target) ? target : undefined;
}
