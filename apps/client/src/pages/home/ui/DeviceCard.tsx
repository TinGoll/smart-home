import { useEffect, useId, useState } from 'react';
import type { DeviceView, SwitchState } from '@smart-home/shared';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { Link } from 'react-router';
import { DeviceCommandError, sendDeviceCommand } from '@/shared/api/device-command';
import { useOperatorSession } from '@/shared/auth/operator-session';
import { quickControlPath } from '@/shared/config/quick-control';
import styles from './dashboard.module.css';

const kindLabels = {
  light: 'Лампа',
  switch: 'Розетка',
  sensor: 'Датчик',
  unknown: 'Устройство',
};
const availabilityLabels = {
  online: 'В сети',
  offline: 'Не в сети',
  unknown: 'Доступность неизвестна',
};
const temperatureFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const streamUpdateTimeoutMs = 5_000;

type CommandRequest = { status: 'idle' | 'sending' | 'failed' | 'forbidden' } | { status: 'accepted'; value: SwitchState };

interface DeviceCardProps {
  device: DeviceView;
  live: boolean;
  displayName: string;
  roomName?: string;
  onLoginRequired: () => void;
}

export function DeviceCard({ device, displayName, live, roomName, onLoginRequired }: DeviceCardProps) {
  const titleId = useId();
  const { session, setSession } = useOperatorSession();
  const [request, setRequest] = useState<CommandRequest>({ status: 'idle' });
  const { model, kind, availability, capabilities, reportedState, pendingCommand } = device;
  const stateCapability = capabilities.find((capability) => capability.property === 'state');
  const supportedActions = stateCapability?.writable ? stateCapability.values : [];
  const hasTemperature = capabilities.some((capability) => capability.property === 'temperature');
  const { state, temperature } = reportedState;
  const nextValue = state === 'ON' ? 'OFF' : 'ON';
  const canReachDevice = live && availability === 'online';
  const accepted = request.status === 'accepted';
  const awaitingUpdate = accepted && canReachDevice && !pendingCommand && request.value !== state;
  const disabled = !canReachDevice || request.status === 'sending' || pendingCommand !== null || awaitingUpdate;
  const showSwitch = state !== undefined && supportedActions.includes(nextValue) && supportedActions.includes(state);
  const waitingForDevice = live && pendingCommand !== null;
  let commandStatus: string | undefined;
  if (waitingForDevice) {
    commandStatus = pendingCommand.value === 'ON' ? 'Ожидание включения…' : 'Ожидание выключения…';
  } else if (request.status === 'sending' && !pendingCommand) {
    commandStatus = 'Отправка команды…';
  } else if (awaitingUpdate) {
    commandStatus = 'Ожидаем обновления от сервера…';
  }
  const commandError = request.status === 'failed' ? 'Сервер не подтвердил приём команды.'
    : request.status === 'forbidden' ? 'Нет доступа к управлению этим устройством.' : undefined;

  useEffect(() => {
    if (!accepted) return;
    if (!awaitingUpdate) {
      setRequest({ status: 'idle' });
      return;
    }
    // REST and WebSocket may deliver the receipt and pending update in either order.
    const timer = setTimeout(() => setRequest({ status: 'idle' }), streamUpdateTimeoutMs);
    return () => clearTimeout(timer);
  }, [accepted, awaitingUpdate]);

  async function changePower(value: SwitchState): Promise<void> {
    if (disabled || !supportedActions.includes(value) || value === state) return;
    setRequest({ status: 'sending' });
    try {
      const command = { property: 'state', value } as const;
      const token = window.location.protocol === 'https:' ? session?.token : undefined;
      await sendDeviceCommand(device.id, command, token).catch((error: unknown) => {
        if (token || !session || !(error instanceof DeviceCommandError) || error.status !== 401) throw error;
        return sendDeviceCommand(device.id, command, session.token);
      });
      setRequest({ status: 'accepted', value });
    } catch (error) {
      if (error instanceof DeviceCommandError && error.status === 401) {
        setSession((current) => current === session ? null : current);
        setRequest({ status: 'idle' });
        onLoginRequired();
      } else {
        setRequest({ status: error instanceof DeviceCommandError && error.status === 403 ? 'forbidden' : 'failed' });
      }
    }
  }

  return (
    <Card component="article" aria-labelledby={titleId} variant="outlined" className={styles.deviceCard}>
      <div className={styles.cardTop}>
        <span className={styles.deviceMark} data-kind={kind} aria-hidden="true"><span /></span>
        <Chip
          label={live ? availabilityLabels[availability] : 'Последние данные'}
          variant="outlined"
          size="small"
          color={!live || availability === 'unknown' ? 'default' : availability === 'online' ? 'success' : 'error'}
          className={styles.badge}
        />
      </div>
      <div>
        <Typography id={titleId} component="h3" variant="h6" className={styles.deviceName}>{displayName}</Typography>
        <Typography variant="body2" color="text.secondary">
          {kindLabels[kind]}{roomName && ` · ${roomName}`}{model && ` · ${model}`}
        </Typography>
      </div>

      {(stateCapability?.reported || supportedActions.length > 0) && (
        <div className={styles.cardReading}>
          <div>
            <Typography variant="body2" color="text.secondary">Питание</Typography>
            <Typography fontWeight={600}>
              {state === 'ON' ? 'Включено' : state === 'OFF' ? 'Выключено' : 'Нет данных'}
            </Typography>
          </div>
          {showSwitch ? (
            <Switch
              checked={state === 'ON'}
              disabled={disabled}
              onChange={() => void changePower(nextValue)}
              slotProps={{ input: { role: 'switch', 'aria-label': `Питание: ${displayName}` } }}
            />
          ) : (
            <div className={styles.powerActions}>
              {(['ON', 'OFF'] as const).filter((value) => supportedActions.includes(value)).map((value) => (
                <Button variant="outlined" size="small" key={value} disabled={disabled || value === state}
                  onClick={() => void changePower(value)}>
                  {value === 'ON' ? 'Включить' : 'Выключить'}
                </Button>
              ))}
            </div>
          )}
          {supportedActions.length > 0 && (
            <Typography component="div" variant="body2" className={styles.commandFeedback}
              color={waitingForDevice || awaitingUpdate ? 'warning.light' : 'text.secondary'}>
              <span role="status">{commandStatus}</span>
              {commandError && commandStatus === undefined && (
                <Typography component="span" role="alert" variant="inherit" color="error.light">
                  {commandError}
                </Typography>
              )}
            </Typography>
          )}
        </div>
      )}
      {hasTemperature && (
        <div className={styles.cardReading}>
          <div>
            <Typography variant="body2" color="text.secondary">Температура</Typography>
            <Typography variant={temperature === undefined ? 'body1' : 'h5'} fontWeight={600}>
              {temperature === undefined ? 'Нет данных' : `${temperatureFormat.format(temperature)} °C`}
            </Typography>
          </div>
        </div>
      )}
      <Button component={Link} to={quickControlPath(device.id)} size="small" sx={{ alignSelf: 'start' }}>
        Страница устройства
      </Button>
    </Card>
  );
}
