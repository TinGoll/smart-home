import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTheme } from '@mui/material/styles';
import type {
  AssistantDecision, AssistantHistoryMessage, AssistantMessage, AssistantPowerProposal,
} from '@smart-home/shared';
import { OperatorLoginForm } from '@/features/operator-login';
import { logoutOperator } from '@/shared/auth/operator-api';
import { useOperatorSession } from '@/shared/auth/operator-session';
import { deviceCommandLabels, powerActionLabels } from '@/shared/ui/device-command-labels';
import {
  decideAssistantAction, getAssistantMessageError, sendAssistantMessage,
} from '../api/assistant';
import { AssistantTelegramSettings } from './AssistantTelegramSettings';
import styles from './assistant-panel.module.css';

interface SessionScoped {
  memorySession?: string;
}

interface Message extends SessionScoped {
  id: number;
  role: AssistantHistoryMessage['role'];
  text: string;
  failure?: string;
}

type HistoryMessage = AssistantHistoryMessage & SessionScoped;

interface ConversationRequest extends AssistantMessage {
  history?: HistoryMessage[];
}

interface FailedTurn extends SessionScoped {
  messageId: number;
  request: ConversationRequest;
}

const maxMessages = 20;
const maxHistoryMessages = 10;
const maxUserMessageLength = 500;
const maxAssistantHistoryLength = 2_000;

export function AssistantPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
  const [messages, setMessages] = useState<Message[]>([]);
  const [history, setHistory] = useState<HistoryMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [messagePending, setMessagePending] = useState(false);
  const [failedTurn, setFailedTurn] = useState<FailedTurn | null>(null);
  const [error, setError] = useState('');
  const { session, setSession } = useOperatorSession();
  const [showLogin, setShowLogin] = useState(false);
  const [telegramOpen, setTelegramOpen] = useState(false);
  const [proposal, setProposal] = useState<AssistantPowerProposal | null>(null);
  const [controlPending, setControlPending] = useState(false);
  const nextMessageId = useRef(0);
  const log = useRef<HTMLDivElement>(null);
  const loginRequired = showLogin || (telegramOpen && !session);
  const sessionToken = session?.token;
  const visibleMessages = entriesForSession(messages, sessionToken);
  const availableHistory = entriesForSession(history, sessionToken);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, mobile, telegramOpen, messages, messagePending, error]);

  useEffect(() => {
    if (!session) setProposal(null);
  }, [session]);

  useEffect(() => {
    if (visibleMessages !== messages) setMessages((current) => entriesForSession(current, sessionToken));
    if (availableHistory !== history) setHistory((current) => entriesForSession(current, sessionToken));
    if (failedTurn?.memorySession && failedTurn.memorySession !== sessionToken) {
      setFailedTurn((current) => current?.memorySession && current.memorySession !== sessionToken ? null : current);
    }
  }, [visibleMessages, messages, availableHistory, history, failedTurn, sessionToken]);

  const expireTelegramSession = useCallback(() => {
    setSession((current) => current === session ? null : current);
    setProposal(null);
    setShowLogin(true);
  }, [session, setSession]);

  function toggleTelegram() {
    setTelegramOpen(!telegramOpen);
    setShowLogin(!telegramOpen && !session);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || messagePending || controlPending) return;
    const question: Message = { id: nextMessageId.current++, role: 'user', text };
    setMessages((current) => current.concat(question).slice(-maxMessages));
    setDraft('');
    void send(question.id, { message: text, history: availableHistory });
  }

  function retry() {
    if (!failedTurn || messagePending || controlPending || loginRequired) return;
    if (failedTurn.memorySession && failedTurn.memorySession !== sessionToken) return;
    const { messageId, request } = failedTurn;
    log.current?.focus({ preventScroll: true });
    setMessages((current) => current.map((message) => message.id === messageId
      ? { ...message, failure: undefined }
      : message));
    void send(messageId, request);
  }

  async function send(messageId: number, request: ConversationRequest) {
    const prior = entriesForSession(request.history ?? [], sessionToken);
    const payload: AssistantMessage = { message: request.message };
    if (prior.length) payload.history = prior.map(({ role, content }) => ({ role, content }));
    const historySession = prior.some(({ memorySession }) => memorySession !== undefined) ? sessionToken : undefined;
    if (historySession) scopeQuestion(messageId, historySession);

    setMessagePending(true);
    setFailedTurn(null);
    setError('');
    try {
      const reply = await sendAssistantMessage(payload, sessionToken);
      const memorySession = !reply.requiresOperator && (reply.excludeFromHistory || reply.usedSavedPreferences || historySession)
        ? sessionToken : undefined;
      if (memorySession && !historySession) scopeQuestion(messageId, memorySession);
      appendReply(reply.reply, memorySession);
      if (reply.proposal) setProposal(reply.proposal);
      if (reply.requiresOperator) {
        setSession((current) => current === session ? null : current);
        setProposal(null);
        setShowLogin(true);
        if (!historySession) setDraft((current) => current || request.message);
      } else if (!reply.excludeFromHistory) {
        appendHistory(
          { role: 'user', content: request.message, memorySession },
          { role: 'assistant', content: reply.reply.trim().slice(0, maxAssistantHistoryLength), memorySession },
        );
      }
    } catch (error) {
      const failure = getAssistantMessageError(error);
      setMessages((current) => current.map((message) => message.id === messageId ? { ...message, failure } : message));
      setFailedTurn({ messageId, request: { message: request.message, history: prior }, memorySession: historySession });
    } finally {
      setMessagePending(false);
    }
  }

  async function decide(decision: AssistantDecision) {
    if (!session || !proposal || controlPending || messagePending) return;
    setControlPending(true);
    setError('');
    try {
      const outcome = await decideAssistantAction(proposal.id, decision, session.token);
      setProposal(null);
      if (outcome === 'session-expired') {
        setSession((current) => current === session ? null : current);
        setShowLogin(true);
        appendReply('Сессия оператора истекла. Войди и отправь команду снова.');
      } else if (outcome === 'confirmation-unavailable') {
        appendReply('Подтверждение недоступно. Отправь команду снова.');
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
    if (!session || controlPending || messagePending) return;
    setControlPending(true);
    setError('');
    try {
      await logoutOperator(session.token);
      setSession((current) => current === session ? null : current);
      setProposal(null);
      appendReply('Сессия оператора завершена.');
    } catch {
      setError('Не удалось завершить сессию. Попробуйте ещё раз.');
    } finally {
      setControlPending(false);
    }
  }

  function appendReply(text: string, memorySession?: string) {
    const answer: Message = { id: nextMessageId.current++, role: 'assistant', text, memorySession };
    setMessages((current) => current.concat(answer).slice(-maxMessages));
  }

  function scopeQuestion(messageId: number, memorySession: string) {
    setMessages((current) => current.map((message) => message.id === messageId ? { ...message, memorySession } : message));
  }

  function appendHistory(...entries: HistoryMessage[]) {
    setHistory((current) => current.concat(entries).slice(-maxHistoryMessages));
  }

  if (!open) return null;

  const heading = (
    <div className={styles.heading}>
      <Typography id="assistant-title" component="h2" variant="h6">Папсель</Typography>
      <div className={styles.actions}>
        {session && !telegramOpen && (
          <Button
            size="small"
            title={`Сессия оператора до ${new Date(session.expiresAt).toLocaleTimeString('ru-RU')}`}
            onClick={() => void logout()}
            disabled={controlPending || messagePending}
          >
            Выйти
          </Button>
        )}
        {(!telegramOpen || session) && (
          <Button size="small" onClick={toggleTelegram} disabled={controlPending || messagePending}>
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
            Спроси «Какая температура?» или «Лампа включена?».
          </Typography>
        )}
        {visibleMessages.map(({ id, role, text, failure }) => (
          <div key={id} data-role={role} className={styles.message}>
            <Typography color="text.secondary" variant="caption">{role === 'user' ? 'Ты' : 'Папсель'}</Typography>
            <Typography className={styles.messageText} variant="body2">{text}</Typography>
            {failure && (
              <div className={styles.retry}>
                <Typography role={failedTurn?.messageId === id ? 'alert' : undefined} color="error" variant="body2">
                  {failure}
                </Typography>
                {failedTurn?.messageId === id && (
                  <Button size="small" onClick={retry} disabled={controlPending || loginRequired}>Повторить</Button>
                )}
              </div>
            )}
          </div>
        ))}
        {messagePending && <Typography role="status" color="text.secondary" variant="body2">Папсель печатает...</Typography>}
      </div>
      {error && (
        <Typography role="alert" color="error" variant="body2" className={styles.error}>
          {error}
        </Typography>
      )}
      {proposal && session && (
        <section aria-label="Подтверждение команды" className={styles.controls}>
          <Typography variant="body2" fontWeight={650}>{powerActionLabels[proposal.value]} {proposal.device}</Typography>
          <Typography variant="caption" color="text.secondary">
            Действует до {new Date(proposal.expiresAt).toLocaleTimeString('ru-RU')}.
          </Typography>
          <div className={styles.actions}>
            <Button variant="contained" size="small" onClick={() => void decide('confirm')}
              disabled={controlPending || messagePending}>
              Подтвердить
            </Button>
            <Button size="small" onClick={() => void decide('cancel')} disabled={controlPending || messagePending}>
              Отменить
            </Button>
          </div>
        </section>
      )}
      {loginRequired ? (
        <div className={styles.controls}>
          <OperatorLoginForm
            onLogin={() => setShowLogin(false)}
            onCancel={() => { setShowLogin(false); setTelegramOpen(false); }}
            cancelLabel="К чату"
          />
        </div>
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
          <Button type="submit" variant="contained" disabled={controlPending || messagePending || !draft.trim()}>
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

function entriesForSession<Entry extends SessionScoped>(entries: Entry[], sessionToken?: string): Entry[] {
  const belongsToSession = ({ memorySession }: SessionScoped) => !memorySession || memorySession === sessionToken;
  return entries.every(belongsToSession) ? entries : entries.filter(belongsToSession);
}
