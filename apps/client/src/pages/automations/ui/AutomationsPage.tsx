import { useState } from 'react';
import type { AutomationOutcome, AutomationRule } from '@smart-home/shared';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogTitle from '@mui/material/DialogTitle';
import FormControlLabel from '@mui/material/FormControlLabel';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import {
  AutomationRequestError, createAutomation, deleteAutomation, setAutomationEnabled, useAutomations,
} from '@/shared/api/automations';
import { useHomeSettings } from '@/shared/api/home-settings';
import { useDeviceStream } from '@/shared/api/use-device-stream';
import { HomeHeader } from '@/widgets/home-header';
import { AutomationForm } from './AutomationForm';

const runLabels: Record<AutomationOutcome, string> = {
  accepted: 'Команда отправлена в MQTT',
  'already-reported': 'Нужное состояние уже было известно',
  unavailable: 'Устройство или связь недоступны',
  busy: 'Уже выполняется другая команда',
  'invalid-device': 'Устройство отсутствует или действие недоступно',
  failed: 'Команду отправить не удалось',
};
const temperatureFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

export function AutomationsPage() {
  const { data, error, mutate } = useAutomations();
  const { data: home } = useHomeSettings();
  const { devices, status } = useDeviceStream();
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState<string>();
  const [toDelete, setToDelete] = useState<AutomationRule>();
  const names = new Map(devices.map(({ id, friendlyName }) => [id, friendlyName]));
  for (const { deviceId, displayName } of home?.devicePreferences ?? []) {
    if (displayName) names.set(deviceId, displayName);
  }
  const deviceLabel = (id: string) => names.get(id) ?? id;
  const formatDate = data && new Intl.DateTimeFormat('ru-RU', {
    timeZone: data.timeZone, dateStyle: 'short', timeStyle: 'medium',
  });

  async function save(write: () => Promise<void>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setWriteError(undefined);
    try {
      await write();
      await mutate();
      return true;
    } catch (cause) {
      if (cause instanceof AutomationRequestError && cause.status === 409) {
        setWriteError('Можно сохранить до 32 правил.');
      } else if (cause instanceof AutomationRequestError && (cause.status === 400 || cause.status === 404)) {
        setWriteError('Проверьте правило и доступные устройства.');
        await mutate();
      } else {
        setWriteError('Не удалось подтвердить сохранение. Попробуйте ещё раз.');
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
            Автоматизации
          </Typography>
          {error && <Alert severity="error" action={<Button color="inherit" onClick={() => void mutate()}>Повторить</Button>}>
            Не удалось загрузить правила и журнал.
          </Alert>}
          {writeError && <Alert severity="error">{writeError}</Alert>}
          {!data && !error && <Typography role="status" color="text.secondary">Загружаем правила…</Typography>}
          {data && (
            <>
              {status !== 'live' && (
                <Typography role="status" color="text.secondary">Получаем список устройств…</Typography>
              )}
              <AutomationForm devices={devices} deviceLabel={deviceLabel} timeZone={data.timeZone} busy={busy}
                save={(draft) => save(() => createAutomation(draft))} />
              <Stack component="section" aria-labelledby="automation-rules-title" spacing={1.5}>
                <Typography id="automation-rules-title" component="h2" variant="h5" fontWeight={650}>Правила</Typography>
                {data.rules.length === 0 && <Typography color="text.secondary">Правил пока нет.</Typography>}
                {data.rules.map((rule) => (
                  <Paper component="article" key={rule.id} variant="outlined" sx={{ p: 2, overflowWrap: 'anywhere' }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
                      <Stack spacing={0.5} sx={{ flex: 1, minWidth: 0 }}>
                        <Typography component="h3" fontWeight={650}>{rule.name}</Typography>
                        <Typography variant="body2" color="text.secondary">
                          {describeRule(rule, deviceLabel, data.timeZone)}
                        </Typography>
                      </Stack>
                      <FormControlLabel label={rule.enabled ? 'Включено' : 'Выключено'} control={(
                        <Switch checked={rule.enabled} disabled={busy}
                          slotProps={{ input: { role: 'switch', 'aria-label': `Правило «${rule.name}»` } }}
                          onChange={(_event, checked) => void save(() => setAutomationEnabled(rule.id, checked))} />
                      )} />
                      <Button color="error" disabled={busy} onClick={() => setToDelete(rule)}
                        aria-label={`Удалить правило «${rule.name}»`}>Удалить</Button>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
              <Stack component="section" aria-labelledby="automation-runs-title" spacing={1.5}>
                <Typography id="automation-runs-title" component="h2" variant="h5" fontWeight={650}>Журнал</Typography>
                {data.runs.length === 0 && <Typography color="text.secondary">Срабатываний пока нет.</Typography>}
                {data.runs.map((run) => (
                  <Paper key={run.id} variant="outlined" sx={{ p: 2, overflowWrap: 'anywhere' }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between">
                      <Typography fontWeight={650}>{run.ruleName}</Typography>
                      <Typography component="time" dateTime={run.occurredAt} variant="body2" color="text.secondary">
                        {formatDate?.format(new Date(run.occurredAt))}
                      </Typography>
                    </Stack>
                    <Typography variant="body2" color="text.secondary">{runLabels[run.outcome]}</Typography>
                  </Paper>
                ))}
              </Stack>
            </>
          )}
        </Stack>
      </Container>
      <Dialog open={toDelete !== undefined} onClose={() => setToDelete(undefined)} aria-labelledby="delete-automation-title">
        <DialogTitle id="delete-automation-title">Удалить правило «{toDelete?.name}»?</DialogTitle>
        <DialogActions>
          <Button autoFocus onClick={() => setToDelete(undefined)}>Отмена</Button>
          <Button color="error" disabled={busy || !toDelete} onClick={() => {
            if (!toDelete) return;
            const { id } = toDelete;
            setToDelete(undefined);
            void save(() => deleteAutomation(id));
          }}>Удалить</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

function describeRule(rule: AutomationRule, deviceLabel: (id: string) => string, timeZone: string): string {
  const { trigger, action } = rule;
  const condition = trigger.kind === 'daily'
    ? `Ежедневно в ${trigger.time} (${timeZone})`
    : `${deviceLabel(trigger.deviceId)}: стало ${trigger.comparison === 'above' ? 'выше' : 'ниже'} ${temperatureFormat.format(trigger.threshold)} °C`;
  return `${condition} → ${action.value === 'ON' ? 'включить' : 'выключить'} ${deviceLabel(action.deviceId)}`;
}
