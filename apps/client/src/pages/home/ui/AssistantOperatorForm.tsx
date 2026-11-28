import { useState, type FormEvent } from 'react';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type { AssistantOperatorSession } from '@smart-home/shared';
import { loginAssistantOperator } from '../api/assistant';
import styles from './assistant-panel.module.css';

export function AssistantOperatorForm({
  onLogin, onCancel,
}: {
  onLogin: (session: AssistantOperatorSession) => void;
  onCancel: () => void;
}) {
  const [token, setToken] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !token.trim()) return;
    setPending(true);
    setError('');
    try {
      const session = await loginAssistantOperator(token.trim());
      if (session) onLogin(session);
      else {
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
    <form className={styles.controls} onSubmit={submit}>
      <TextField
        label="Ключ оператора"
        type="password"
        size="small"
        fullWidth
        autoFocus
        autoComplete="off"
        disabled={pending}
        slotProps={{ htmlInput: { maxLength: 64 } }}
        value={token}
        onChange={(event) => setToken(event.target.value)}
      />
      {error && <Typography role="alert" color="error" variant="body2">{error}</Typography>}
      <div className={styles.actions}>
        <Button type="submit" variant="contained" disabled={pending || !token.trim()}>
          {pending ? 'Вход…' : 'Войти'}
        </Button>
        <Button disabled={pending} onClick={onCancel}>К чату</Button>
      </div>
    </form>
  );
}
