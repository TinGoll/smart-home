import { useState, type FormEvent } from 'react';
import Button from '@mui/material/Button';
import Box from '@mui/material/Box';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { loginOperator } from '@/shared/auth/operator-api';
import { useOperatorSession } from '@/shared/auth/operator-session';

export function OperatorLoginForm({
  onLogin, onCancel, cancelLabel = 'Отмена', autoFocus = true,
}: {
  onLogin?: () => void;
  onCancel?: () => void;
  cancelLabel?: string;
  autoFocus?: boolean;
}) {
  const { setSession } = useOperatorSession();
  const [token, setToken] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !token.trim()) return;
    setPending(true);
    setError('');
    try {
      const session = await loginOperator(token.trim());
      if (session) {
        setSession(session);
        onLogin?.();
      } else {
        setToken('');
        setError('Неверный ключ оператора.');
      }
    } catch {
      setError('Вход сейчас недоступен. Попробуйте ещё раз.');
    } finally {
      setPending(false);
    }
  }

  return (
    <Box component="form" onSubmit={submit} sx={{ display: 'grid', gap: 1 }}>
      <TextField
        label="Ключ оператора"
        type="password"
        size="small"
        fullWidth
        autoFocus={autoFocus}
        autoComplete="off"
        disabled={pending}
        slotProps={{ htmlInput: { maxLength: 64 } }}
        value={token}
        onChange={(event) => setToken(event.target.value)}
      />
      {error && <Typography role="alert" color="error" variant="body2">{error}</Typography>}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        <Button type="submit" variant="contained" disabled={pending || !token.trim()}>
          {pending ? 'Вход…' : 'Войти'}
        </Button>
        {onCancel && <Button disabled={pending} onClick={onCancel}>{cancelLabel}</Button>}
      </Box>
    </Box>
  );
}
