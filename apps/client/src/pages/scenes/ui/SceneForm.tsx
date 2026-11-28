import { useRef, useState } from 'react';
import type { DevicePowerAction, DeviceView, Scene, SceneDraft, SwitchState } from '@smart-home/shared';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { sceneActionLimit } from '@/shared/api/scenes';
import { powerActionLabels } from '@/shared/ui/device-command-labels';

interface SceneFormProps {
  scene?: Scene;
  devices: readonly DeviceView[];
  deviceLabel: (id: string) => string;
  busy: boolean;
  save: (draft: SceneDraft) => Promise<void>;
  cancel: () => void;
}

interface ActionRow extends DevicePowerAction {
  key: number;
}

export function SceneForm({ scene, devices, deviceLabel, busy, save, cancel }: SceneFormProps) {
  const [name, setName] = useState(scene?.name ?? '');
  const [rows, setRows] = useState<ActionRow[]>(() => scene
    ? scene.actions.map((action, key) => ({ ...action, key })) : [{ key: 0, deviceId: '', value: 'ON' }]);
  const nextKey = useRef(rows.length);
  const targets = new Map<string, readonly SwitchState[]>();
  for (const device of devices) {
    const state = device.capabilities.find((item) => item.property === 'state');
    if (state?.writable && state.values.length > 0) targets.set(device.id, state.values);
  }
  const savedActions = new Map(scene?.actions.map(({ deviceId, value }) => [deviceId, value]));
  const selectedIds = new Set(rows.map(({ deviceId }) => deviceId));
  const canAdd = rows.length < sceneActionLimit && !selectedIds.has('')
    && [...targets.keys()].some((id) => !selectedIds.has(id));
  const canSave = name.trim() !== '' && selectedIds.size === rows.length
    && rows.every(({ deviceId, value }) => targets.get(deviceId)?.includes(value) || savedActions.get(deviceId) === value);

  function changeDevice(row: ActionRow, deviceId: string): void {
    const values = targets.get(deviceId);
    const value = values?.includes(row.value) ? row.value : values?.[0] ?? 'ON';
    setRows((previous) => previous.map((item) => item.key === row.key ? { key: row.key, deviceId, value } : item));
  }

  return (
    <Paper component="form" variant="outlined" sx={{ p: 2.5 }} onSubmit={(event) => {
      event.preventDefault();
      if (!canSave || busy) return;
      void save({ name: name.trim(), actions: rows.map(({ deviceId, value }) => ({ deviceId, value })) });
    }}>
      <Stack spacing={2}>
        <Typography component="h2" variant="h5" fontWeight={650}>{scene ? 'Изменить сцену' : 'Новая сцена'}</Typography>
        <TextField size="small" label="Название сцены" value={name} disabled={busy} autoFocus
          onChange={(event) => setName(event.target.value)} slotProps={{ htmlInput: { maxLength: 60 } }}
          sx={{ maxWidth: 400 }} />
        {rows.map((row, index) => {
          const choices = new Set(targets.get(row.deviceId));
          choices.add(row.value);
          return (
            <Stack key={row.key} direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap">
              <TextField select size="small" label={`Устройство ${index + 1}`} value={row.deviceId} disabled={busy}
                onChange={(event) => changeDevice(row, event.target.value)}
                slotProps={{ inputLabel: { shrink: true }, select: { native: true } }}
                sx={{ minWidth: { sm: 200 }, maxWidth: '100%' }}
              >
                <option value="">Выберите устройство</option>
                {row.deviceId && !targets.has(row.deviceId) && (
                  <option value={row.deviceId}>{deviceLabel(row.deviceId)} (недоступно)</option>
                )}
                {[...targets.keys()].map((id) => (
                  <option key={id} value={id} disabled={selectedIds.has(id) && row.deviceId !== id}>{deviceLabel(id)}</option>
                ))}
              </TextField>
              <TextField select size="small" label={`Действие ${index + 1}`} value={row.value}
                disabled={busy || choices.size < 2}
                onChange={(event) => {
                  const value = event.target.value === 'OFF' ? 'OFF' : 'ON';
                  setRows((previous) => previous.map((item) => item.key === row.key ? { ...item, value } : item));
                }}
                slotProps={{ inputLabel: { shrink: true }, select: { native: true } }}
                sx={{ minWidth: { sm: 148 } }}
              >
                {[...choices].map((value) => <option key={value} value={value}>{powerActionLabels[value]}</option>)}
              </TextField>
              {rows.length > 1 && (
                <Button type="button" color="error" disabled={busy} aria-label={`Убрать действие ${index + 1}`}
                  onClick={() => setRows((previous) => previous.filter(({ key }) => key !== row.key))}>Убрать</Button>
              )}
            </Stack>
          );
        })}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <Button type="button" variant="outlined" disabled={busy || !canAdd} onClick={() => {
            const key = nextKey.current++;
            setRows((previous) => [...previous, { key, deviceId: '', value: 'ON' }]);
          }}>Добавить действие</Button>
          <Button type="submit" variant="contained" disabled={busy || !canSave}>Сохранить сцену</Button>
          <Button type="button" disabled={busy} onClick={cancel}>Отмена</Button>
        </Stack>
      </Stack>
    </Paper>
  );
}
