import { useState, type ReactNode } from 'react';
import type { AutomationDraft, AutomationTrigger, DeviceView, SwitchState } from '@smart-home/shared';
import Button from '@mui/material/Button';
import FormControlLabel from '@mui/material/FormControlLabel';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

interface AutomationFormProps {
  devices: readonly DeviceView[];
  deviceLabel: (id: string) => string;
  timeZone: string;
  busy: boolean;
  save: (draft: AutomationDraft) => Promise<boolean>;
}

export function AutomationForm({ devices, deviceLabel, timeZone, busy, save }: AutomationFormProps) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<AutomationTrigger['kind']>('temperature');
  const [sourceId, setSourceId] = useState('');
  const [comparison, setComparison] = useState<'above' | 'below'>('above');
  const [threshold, setThreshold] = useState('25');
  const [time, setTime] = useState('');
  const [targetId, setTargetId] = useState('');
  const [value, setValue] = useState<SwitchState>('ON');
  const [enabled, setEnabled] = useState(true);
  const sensors = devices.filter((device) => device.capabilities.some((item) => item.property === 'temperature'));
  const sources = sensors.some((device) => device.id === sourceId) ? sourceId : '';
  const targets = devices.flatMap((device) => {
    const state = device.capabilities.find((item) => item.property === 'state');
    return state?.writable && state.values.length ? [{ id: device.id, values: state.values }] : [];
  });
  const target = targets.find((device) => device.id === targetId);
  const selectedValue = target?.values.includes(value) ? value : target?.values[0];
  const degrees = Number(threshold);
  let trigger: AutomationTrigger | undefined;
  if (kind === 'temperature' && sources && threshold.trim() !== '' && Number.isFinite(degrees)) {
    trigger = { kind, deviceId: sources, comparison, threshold: degrees };
  } else if (kind === 'daily' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    trigger = { kind, time };
  }
  const nameToSave = name.trim();
  const canSave = Boolean(nameToSave && trigger && target && selectedValue);

  return (
    <Paper component="form" variant="outlined" sx={{ p: 2.5 }} onSubmit={(event) => {
      event.preventDefault();
      if (!nameToSave || !trigger || !target || !selectedValue || busy) return;
      void save({ name: nameToSave, enabled, trigger, action: { deviceId: target.id, value: selectedValue } })
        .then((saved) => { if (saved) setName(''); });
    }}>
      <Stack spacing={2}>
        <Typography component="h2" variant="h5" fontWeight={650}>Новое правило</Typography>
        <TextField label="Название правила" size="small" value={name} onChange={(event) => setName(event.target.value)}
          disabled={busy} slotProps={{ htmlInput: { maxLength: 60 } }} sx={{ maxWidth: 400 }} />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap">
          <AutomationSelect label="Условие" value={kind} disabled={busy}
            choose={(next) => setKind(next === 'daily' ? 'daily' : 'temperature')}>
            <option value="temperature">Температура</option>
            <option value="daily">Ежедневное расписание</option>
          </AutomationSelect>
          {kind === 'temperature' ? (
            <>
              <AutomationSelect label="Датчик" value={sources} disabled={busy} choose={setSourceId}>
                <option value="">Выберите датчик</option>
                {sensors.map(({ id }) => <option key={id} value={id}>{deviceLabel(id)}</option>)}
              </AutomationSelect>
              <AutomationSelect label="Пересечение порога" value={comparison} disabled={busy}
                choose={(next) => setComparison(next === 'below' ? 'below' : 'above')}>
                <option value="above">Стало выше</option>
                <option value="below">Стало ниже</option>
              </AutomationSelect>
              <TextField label="Порог, °C" size="small" type="number" value={threshold} disabled={busy}
                onChange={(event) => setThreshold(event.target.value)} slotProps={{ htmlInput: { step: 'any' } }} />
            </>
          ) : (
            <TextField label="Время" size="small" type="time" value={time} disabled={busy}
              onChange={(event) => setTime(event.target.value)} slotProps={{ inputLabel: { shrink: true } }}
              helperText={timeZone} />
          )}
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap">
          <AutomationSelect label="Устройство" value={target?.id ?? ''} disabled={busy} choose={setTargetId}>
            <option value="">Выберите устройство</option>
            {targets.map(({ id }) => <option key={id} value={id}>{deviceLabel(id)}</option>)}
          </AutomationSelect>
          <AutomationSelect label="Действие" value={selectedValue ?? ''} disabled={busy || !target}
            choose={(next) => setValue(next === 'OFF' ? 'OFF' : 'ON')}>
            {!target && <option value="">Выберите устройство</option>}
            {target?.values.map((option) => (
              <option key={option} value={option}>{option === 'ON' ? 'Включить' : 'Выключить'}</option>
            ))}
          </AutomationSelect>
        </Stack>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
          <FormControlLabel label="Включить после создания"
            control={<Switch checked={enabled} disabled={busy} onChange={(_event, checked) => setEnabled(checked)} />} />
          <Button type="submit" variant="contained" disabled={busy || !canSave}>Создать правило</Button>
        </Stack>
      </Stack>
    </Paper>
  );
}

function AutomationSelect({ label, value, disabled, choose, children }: {
  label: string; value: string; disabled: boolean; choose: (value: string) => void; children: ReactNode;
}) {
  return (
    <TextField select size="small" label={label} value={value} disabled={disabled}
      onChange={(event) => choose(event.target.value)} sx={{ minWidth: { sm: 160 }, maxWidth: '100%' }}
      slotProps={{ inputLabel: { shrink: true }, select: { native: true } }}>
      {children}
    </TextField>
  );
}
