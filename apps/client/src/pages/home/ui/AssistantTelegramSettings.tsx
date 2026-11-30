import { useEffect, useRef, useState } from 'react';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import type { TelegramLinkCode, TelegramLinkStatus } from '@smart-home/shared';
import { getTelegramLinkStatus, issueTelegramCode, revokeTelegramLink, TelegramOperatorExpired } from '../api/assistant';
import styles from './assistant-panel.module.css';

export function AssistantTelegramSettings({ token, onSessionExpired }: {
  token: string;
  onSessionExpired: () => void;
}) {
  const [status, setStatus] = useState<TelegramLinkStatus | null>(null);
  const [code, setCode] = useState<TelegramLinkCode | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const active = useRef(false);

  useEffect(() => {
    let mounted = true;
    active.current = true;
    void getTelegramLinkStatus(token)
      .then((initial) => { if (mounted) setStatus(initial); })
      .catch((error: unknown) => {
        if (!mounted) return;
        if (error instanceof TelegramOperatorExpired) onSessionExpired();
        else setError('Не удалось проверить привязку Telegram.');
      })
      .finally(() => { if (mounted) setPending(false); });
    return () => { mounted = false; active.current = false; };
  }, [token, onSessionExpired]);

  async function manage(action: 'issue' | 'refresh' | 'revoke') {
    setPending(true);
    setError('');
    try {
      if (action === 'issue') {
        setCode(await issueTelegramCode(token));
      } else if (action === 'revoke') {
        await revokeTelegramLink(token);
        setStatus((current) => current && { ...current, linked: false });
        setCode(null);
      } else {
        const current = await getTelegramLinkStatus(token);
        setStatus(current);
        if (current.linked || !current.enabled) setCode(null);
      }
    } catch (error) {
      if (!active.current) return;
      if (error instanceof TelegramOperatorExpired) onSessionExpired();
      else setError('Операция с привязкой Telegram не удалась. Обновите статус и попробуйте ещё раз.');
    } finally {
      if (active.current) setPending(false);
    }
  }

  return (
    <section className={styles.telegram} aria-label="Привязка Telegram">
      <Typography component="h3" variant="subtitle1">Привязка Telegram</Typography>
      {!status && pending && <Typography role="status" variant="body2">Проверяем привязку…</Typography>}
      {status?.linked && <Typography variant="body2">Telegram-аккаунт привязан.</Typography>}
      {status && !status.enabled && <Typography variant="body2">Интеграция Telegram отключена на сервере.</Typography>}
      {status?.enabled && <Typography variant="body2">Привязанный аккаунт получает доступ к общей памяти оператора.</Typography>}
      {status?.enabled && !status.linked && !code && (
        <Typography variant="body2">Получите одноразовый код для личного чата со своим ботом.</Typography>
      )}
      {code && (
        <>
          <Typography variant="body2">Отправьте своему боту в личном чате</Typography>
          <Typography component="code" variant="body2">/link {code.code}</Typography>
          <Typography variant="body2">Код действует до {new Date(code.expiresAt).toLocaleTimeString('ru-RU')}.</Typography>
        </>
      )}
      {error && <Typography role="alert" color="error" variant="body2">{error}</Typography>}
      <div className={styles.actions}>
        {status?.enabled && !status.linked && (
          <Button size="small" variant="contained" disabled={pending} onClick={() => void manage('issue')}>
            {code ? 'Получить новый код' : 'Получить код'}
          </Button>
        )}
        {status?.linked && (
          <Button size="small" color="error" disabled={pending} onClick={() => void manage('revoke')}>
            Отозвать привязку
          </Button>
        )}
        <Button size="small" disabled={pending} onClick={() => void manage('refresh')}>Обновить статус</Button>
      </div>
    </section>
  );
}
