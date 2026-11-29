import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTheme } from '@mui/material/styles';
import type {
  AssistantDecision, AssistantHistoryMessage, AssistantOperatorSession, AssistantPowerProposal,
} from '@smart-home/shared';
import { deviceCommandLabels, powerActionLabels } from '@/shared/ui/device-command-labels';
import {
  decideAssistantAction, getAssistantMessageError, logoutAssistantOperator, sendAssistantMessage,
} from '../api/assistant';
import { AssistantOperatorForm } from './AssistantOperatorForm';
import { AssistantTelegramSettings } from './AssistantTelegramSettings';
import styles from './assistant-panel.module.css';

interface Message {
  id: number;
  role: AssistantHistoryMessage['role'];
  text: string;
}

const maxMessages = 20;
const maxHistoryMessages = 10;
const maxUserMessageLength = 500;
const maxAssistantHistoryLength = 2_000;

export function AssistantPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
  const [messages, setMessages] = useState<Message[]>([]);
  const [history, setHistory] = useState<AssistantHistoryMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [pendingMessage, setPendingMessage] = useState<Message | null>(null);
  const [error, setError] = useState('');
  const [session, setSession] = useState<AssistantOperatorSession | null>(null);
  const [showLogin, setShowLogin] = useState(false);
  const [telegramOpen, setTelegramOpen] = useState(false);
  const [proposal, setProposal] = useState<AssistantPowerProposal | null>(null);
  const [controlPending, setControlPending] = useState(false);
  const nextMessageId = useRef(0);
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, mobile, telegramOpen, messages, pendingMessage, error]);

  const expireTelegramSession = useCallback(() => {
    setSession(null);
    setProposal(null);
    setShowLogin(true);
  }, []);

  function toggleTelegram() {
    setTelegramOpen(!telegramOpen);
    setShowLogin(!telegramOpen && !session);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || pendingMessage || controlPending) return;
    const question: Message = { id: nextMessageId.current++, role: 'user', text };
    setPendingMessage(question);
    setError('');
    setDraft('');
    try {
      const reply = await sendAssistantMessage(history.length ? { message: text, history } : { message: text }, session?.token);
      appendReply(reply.reply, question);
      if (reply.proposal) setProposal(reply.proposal);
      if (reply.requiresOperator) {
        setSession(null);
        setProposal(null);
        setShowLogin(true);
        setDraft((current) => current || text);
      } else {
        const answer = reply.proposal
          ? `${reply.reply.trim()} ${powerActionLabels[reply.proposal.value]} ${reply.proposal.device}.`
          : reply.reply.trim();
        appendHistory(
          { role: 'user', content: text },
          { role: 'assistant', content: answer.slice(0, maxAssistantHistoryLength) },
        );
      }
    } catch (error) {
      setError(getAssistantMessageError(error));
      setDraft((current) => current || text);
    } finally {
      setPendingMessage(null);
    }
  }

  async function decide(decision: AssistantDecision) {
    if (!session || !proposal || controlPending || pendingMessage) return;
    setControlPending(true);
    setError('');
    try {
      const outcome = await decideAssistantAction(proposal.id, decision, session.token);
      setProposal(null);
      if (outcome === 'session-expired') {
        setSession(null);
        setShowLogin(true);
        appendReply('Сессия оператора истекла. Войдите и отправьте команду снова.');
      } else if (outcome === 'confirmation-unavailable') {
        appendReply('Подтверждение недоступно. Отправьте команду снова.');
      } else {
        const answer = outcome === 'cancelled' ? 'Действие отменено.'
          : outcome === 'accepted' ? 'Команда отправлена. Состояние обновится после отчёта устройства.'
            : deviceCommandLabels[outcome] + '.';
        appendReply(answer);
        appendHistory({ role: 'assistant', content: answer });
      }
    } catch {
      if (decision === 'confirm') {
        setProposal(null);
        setError('Не удалось получить результат команды. Проверьте карточку устройства.');
      } else {
        setError('Не удалось отменить действие. Попробуйте ещё раз.');
      }
    } finally {
      setControlPending(false);
    }
  }

  async function logout() {
    if (!session || controlPending || pendingMessage) return;
    setControlPending(true);
    setError('');
    try {
      await logoutAssistantOperator(session.token);
      setSession(null);
      setProposal(null);
      appendReply('Сессия оператора завершена.');
    } catch {
      setError('Не удалось завершить сессию. Попробуйте ещё раз.');
    } finally {
      setControlPending(false);
    }
  }

  function appendReply(text: string, question?: Message) {
    const answer: Message = { id: nextMessageId.current++, role: 'assistant', text };
    setMessages((current) => current.concat(question ? [question, answer] : [answer]).slice(-maxMessages));
  }

  function appendHistory(...entries: AssistantHistoryMessage[]) {
    setHistory((current) => current.concat(entries).slice(-maxHistoryMessages));
  }

  if (!open) return null;

  const visibleMessages = pendingMessage ? messages.concat(pendingMessage) : messages;
  const heading = (
    <div className={styles.heading}>
      <Typography id="assistant-title" component="h2" variant="h6">Ассистент</Typography>
      <div className={styles.actions}>
        {session && !telegramOpen && (
          <Button
            size="small"
            title={`Сессия оператора до ${new Date(session.expiresAt).toLocaleTimeString('ru-RU')}`}
            onClick={() => void logout()}
            disabled={controlPending || Boolean(pendingMessage)}
          >
            Выйти
          </Button>
        )}
        {(!telegramOpen || session) && (
          <Button size="small" onClick={toggleTelegram} disabled={controlPending || Boolean(pendingMessage)}>
            {telegramOpen ? 'К чату' : 'Telegram'}
          </Button>
        )}
        <Button size="small" onClick={onClose}>Закрыть</Button>
      </div>
    </div>
  );
  const chat = telegramOpen && session ? (
    <AssistantTelegramSettings key={session.token} token={session.token} onSessionExpired={expireTelegramSession} />
  ) : (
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
          {error}
        </Typography>
      )}
      {proposal && (
        <section aria-label="Подтверждение команды" className={styles.controls}>
          <Typography variant="body2" fontWeight={650}>{powerActionLabels[proposal.value]} {proposal.device}</Typography>
          <Typography variant="caption" color="text.secondary">
            Подтвердите до {new Date(proposal.expiresAt).toLocaleTimeString('ru-RU')}.
          </Typography>
          <div className={styles.actions}>
            <Button variant="contained" size="small" onClick={() => void decide('confirm')}
              disabled={controlPending || Boolean(pendingMessage)}>
              Подтвердить
            </Button>
            <Button size="small" onClick={() => void decide('cancel')} disabled={controlPending || Boolean(pendingMessage)}>
              Отменить
            </Button>
          </div>
        </section>
      )}
      {showLogin ? (
        <AssistantOperatorForm
          onLogin={(operator) => { setSession(operator); setShowLogin(false); }}
          onCancel={() => { setShowLogin(false); setTelegramOpen(false); }}
        />
      ) : (
        <form className={styles.form} onSubmit={submit}>
          <TextField
            label="Сообщение"
            size="small"
            fullWidth
            autoFocus
            slotProps={{ htmlInput: { maxLength: maxUserMessageLength } }}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button type="submit" variant="contained" disabled={controlPending || Boolean(pendingMessage) || !draft.trim()}>
            Отправить
          </Button>
        </form>
      )}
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
