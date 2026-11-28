import { useEffect, useRef, useState, type FormEvent } from 'react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTheme } from '@mui/material/styles';
import { sendAssistantMessage } from '../api/assistant';
import styles from './assistant-panel.module.css';

interface Message {
  id: number;
  role: 'user' | 'assistant';
  text: string;
}

const maxMessages = 20;

export function AssistantPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [pendingMessage, setPendingMessage] = useState<Message | null>(null);
  const [error, setError] = useState(false);
  const nextMessageId = useRef(0);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, mobile, messages, pendingMessage, error]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || pendingMessage) return;
    const question: Message = { id: nextMessageId.current++, role: 'user', text };
    setPendingMessage(question);
    setError(false);
    setDraft('');
    try {
      const reply = await sendAssistantMessage({ message: text });
      const answer: Message = { id: nextMessageId.current++, role: 'assistant', text: reply };
      setMessages((current) => current.concat(question, answer).slice(-maxMessages));
    } catch {
      setError(true);
      setDraft((current) => current || text);
    } finally {
      setPendingMessage(null);
    }
  }

  if (!open) return null;

  const visibleMessages = pendingMessage ? messages.concat(pendingMessage) : messages;
  const heading = (
    <div className={styles.heading}>
      <Typography id="assistant-title" component="h2" variant="h6">Ассистент</Typography>
      <Button size="small" onClick={onClose}>Закрыть</Button>
    </div>
  );
  const chat = (
    <>
      <div ref={log} role="log" aria-label="Диалог" className={styles.log} tabIndex={0}>
        {visibleMessages.length === 0 && (
          <Typography color="text.secondary" variant="body2">
            Спросите «Какая температура?» или «Лампа включена?».
          </Typography>
        )}
        {visibleMessages.map(({ id, role, text }) => (
          <div key={id} data-role={role} className={styles.message}>
            <Typography color="text.secondary" variant="caption">{role === 'user' ? 'Вы' : 'Ассистент'}</Typography>
            <Typography variant="body2">{text}</Typography>
          </div>
        ))}
        {pendingMessage && <Typography role="status" color="text.secondary" variant="body2">Ожидаем ответ…</Typography>}
      </div>
      {error && (
        <Typography role="alert" color="error" variant="body2" className={styles.error}>
          Ассистент сейчас недоступен. Попробуйте отправить сообщение ещё раз.
        </Typography>
      )}
      <form className={styles.form} onSubmit={submit}>
        <TextField
          label="Сообщение"
          size="small"
          fullWidth
          autoFocus
          slotProps={{ htmlInput: { maxLength: 500 } }}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button type="submit" variant="contained" disabled={Boolean(pendingMessage) || !draft.trim()}>Отправить</Button>
      </form>
    </>
  );

  if (mobile) {
    return (
      <Dialog
        id="assistant-panel"
        open
        fullScreen
        onClose={onClose}
        aria-labelledby="assistant-title"
        slotProps={{ paper: { elevation: 0 } }}
      >
        {heading}
        {chat}
      </Dialog>
    );
  }

  return (
    <Paper id="assistant-panel" component="aside" variant="outlined" aria-labelledby="assistant-title" className={styles.panel}>
      {heading}
      {chat}
    </Paper>
  );
}
