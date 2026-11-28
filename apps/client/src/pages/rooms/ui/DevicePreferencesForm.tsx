import { useId, useState } from 'react';
import type { DevicePreferences, Room } from '@smart-home/shared';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

interface DevicePreferencesFormProps {
  id: string;
  friendlyName?: string;
  preferences?: DevicePreferences;
  rooms: readonly Room[];
  busy: boolean;
  save: (preferences: DevicePreferences) => Promise<boolean>;
}

const defaultPreferences: DevicePreferences = { displayName: null, roomId: null };

export function DevicePreferencesForm({ id, friendlyName, preferences, rooms, busy, save }: DevicePreferencesFormProps) {
  const titleId = useId();
  const [draft, setDraft] = useState<DevicePreferences>();
  const saved = preferences ?? defaultPreferences;
  const values = draft ?? saved;
  const roomId = rooms.some(({ id }) => id === values.roomId) ? values.roomId : null;
  const name = values.displayName?.trim() || null;
  const changed = name !== saved.displayName || roomId !== saved.roomId;

  return (
    <Paper component="article" aria-labelledby={titleId} variant="outlined" sx={{ p: 2, overflowWrap: 'anywhere' }}>
      <Typography id={titleId} component="h3" fontWeight={650}>{friendlyName ?? id}</Typography>
      {!friendlyName && <Typography variant="body2" color="text.secondary">Устройство пока не обнаружено.</Typography>}
      <Stack component="form" direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 1.5 }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!changed || busy) return;
          void save({ displayName: name, roomId }).then((ok) => { if (ok) setDraft(undefined); });
        }}>
        <TextField
          size="small"
          label="Имя на панели"
          value={values.displayName ?? ''}
          onChange={(event) => setDraft({ ...values, displayName: event.target.value })}
          disabled={busy}
          slotProps={{ htmlInput: { maxLength: 60 } }}
        />
        <TextField
          size="small"
          label="Комната"
          select
          value={roomId ?? ''}
          onChange={(event) => setDraft({ ...values, roomId: event.target.value || null })}
          disabled={busy}
          slotProps={{ inputLabel: { shrink: true }, select: { native: true } }}
          sx={{ minWidth: { sm: 180 } }}
        >
          <option value="">Без комнаты</option>
          {rooms.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </TextField>
        <Button type="submit" variant="outlined" disabled={!changed || busy}>Сохранить</Button>
      </Stack>
    </Paper>
  );
}
