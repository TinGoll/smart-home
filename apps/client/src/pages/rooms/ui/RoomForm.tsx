import { useState } from 'react';
import type { Room } from '@smart-home/shared';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';

interface RoomFormProps {
  room?: Room;
  busy: boolean;
  save: (name: string) => Promise<boolean>;
  confirmDelete?: () => void;
}

export function RoomForm({ room, busy, save, confirmDelete }: RoomFormProps) {
  const [draft, setDraft] = useState<string>();
  const name = draft ?? room?.name ?? '';
  const validEdit = name.trim() !== '' && name.trim() !== room?.name;

  return (
    <Stack component="form" direction={{ xs: 'column', sm: 'row' }} spacing={1.5} onSubmit={(event) => {
      event.preventDefault();
      if (!validEdit || busy) return;
      void save(name.trim()).then((saved) => { if (saved) setDraft(undefined); });
    }}>
      <TextField
        size="small"
        label={room ? 'Название комнаты' : 'Новая комната'}
        value={name}
        disabled={busy}
        onChange={(event) => setDraft(event.target.value)}
        slotProps={{ htmlInput: { maxLength: 60 } }}
      />
      <Button type="submit" variant={room ? 'outlined' : 'contained'} disabled={!validEdit || busy}>
        {room ? 'Сохранить' : 'Добавить комнату'}
      </Button>
      {confirmDelete && (
        <Button type="button" color="error" disabled={busy} onClick={confirmDelete}
          aria-label={`Удалить комнату «${room?.name}»`}>
          Удалить
        </Button>
      )}
    </Stack>
  );
}
