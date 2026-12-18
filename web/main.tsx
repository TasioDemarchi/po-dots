import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, FormEvent, RefObject, SetStateAction } from 'react';
import { createRoot } from 'react-dom/client';
import { MAX_MESSAGE } from '../shared/chat.ts';
import type { History, Turn } from '../shared/chat.ts';
import { ApiError, connectGoogle, decideCommitment, decideMemory, errorText, getHistory, retry, send, signIn, signOut, turnError } from './api.ts';
import type { ChatPage } from './api.ts';
import { currentSubscription, registerWorker, subscribeToReconnect, subscribeToReminders, supportsPush } from './platform.ts';
import { CommitmentCard } from './commitment.tsx';
import { MemoryCard, MemoryPanel } from './memory.tsx';
import { RemindersPanel } from './reminders.tsx';
import { ReminderBell } from './reminder-inbox.tsx';
import { GmailCard, GmailPanel } from './gmail.tsx';
import type { CommitmentDecision } from '../shared/commitments.ts';
import './styles.css';

const layoutSize = (element: HTMLElement) =>
  [element.clientWidth, element.clientHeight, element.scrollHeight].join(':');

function Icon({ name }: { name: 'settings' | 'send' }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === 'send'
        ? <path d="M12 19V5m-6 6 6-6 6 6" />
        : <><path d="M4 7h16M4 12h16M4 17h16" /><path d="M8 5v4m8 1v4m-5 1v4" strokeWidth="3" /></>}
    </svg>
  );
}

function SignIn({ onSignIn }: { onSignIn: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const accessKey = String(new FormData(event.currentTarget).get('accessKey') ?? '').trim();
    if (!accessKey || busy) return;
    setBusy(true);
    setError('');
    try {
      await signIn(accessKey);
      await onSignIn();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="centered">
      <form className="login" onSubmit={(event) => void submit(event)}>
        <h1>Ingresá a po-dots</h1>
        <label htmlFor="access-key">Clave de acceso</label>
        <input id="access-key" name="accessKey" type="password" autoComplete="current-password" required maxLength={256} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={busy}>{busy ? 'Ingresando…' : 'Ingresar'}</button>
      </form>
    </main>
  );
}

function mergeTurns(current: Turn[], incoming: Turn[]) {
  const byId = new Map(current.map((turn) => [turn.id, turn]));
  for (const turn of incoming) {
    const previous = byId.get(turn.id);
    if (previous?.status !== 'answered' || (turn.answeredAt !== null && turn.answeredAt >= (previous.answeredAt ?? 0))) {
      byId.set(turn.id, turn);
    }
  }
  return [...byId.values()].sort((first, second) => first.id - second.id);
}

function sameTurn(before: Turn | undefined, after: Turn) {
  return before?.id === after.id && before.status === after.status &&
    before.answer === after.answer && before.error === after.error && before.commitment?.state === after.commitment?.state &&
    before.memory?.state === after.memory?.state && before.gmail?.ruleId === after.gmail?.ruleId &&
    before.gmail?.attempted === after.gmail?.attempted;
}

interface ChatProps {
  initial: ChatPage;
  onExpired: () => void;
  onReminderActivity: () => void;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  request: RefObject<{ id: string; text: string } | null>;
}

function Chat({ initial, onExpired, onReminderActivity, draft, setDraft, request }: ChatProps) {
  const [history, setHistory] = useState<History>(initial);
  const [mode, setMode] = useState(initial.mode);
  const [sending, setSending] = useState(false);
  const [optimistic, setOptimistic] = useState('');
  const [retrying, setRetrying] = useState<number | null>(null);
  const [acting, setActing] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [newMessages, setNewMessages] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const pinned = useRef(true);
  const viewportSize = useRef('');
  const readingSnapshot = useRef<{ height: number; top: number } | null>(null);
  const pending = history.turns.some((turn) => turn.status === 'pending' || turn.commitment?.state === 'processing');
  const zone = initial.zone;
  const date = new Intl.DateTimeFormat('es-AR', { dateStyle: 'long', timeZone: zone });
  const time = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: zone, hourCycle: 'h23' });

  const handleError = useCallback((failure: unknown, report: (message: string) => void) => {
    if (failure instanceof ApiError && failure.status === 401) onExpired();
    else report(errorText(failure));
  }, [onExpired]);

  const refresh = useCallback(async () => {
    try {
      const page = await getHistory();
      setMode(page.mode);
      setHistory((current) => {
        const turns = mergeTurns(current.turns, page.turns);
        if (turns.length === current.turns.length && turns.every((turn, i) => sameTurn(current.turns[i], turn))) return current;
        return {
          turns,
          hasOlder: current.turns[0] && page.turns[0] && current.turns[0].id < page.turns[0].id
            ? current.hasOlder : page.hasOlder,
        };
      });
      setHistoryError('');
      return page.turns.some((turn) => turn.status === 'pending' || turn.commitment?.state === 'processing');
    } catch (failure) {
      handleError(failure, setHistoryError);
      return true;
    }
  }, [handleError]);

  useEffect(() => subscribeToReconnect(() => { onReminderActivity(); void refresh(); }), [refresh, onReminderActivity]);
  useEffect(() => subscribeToReminders((event) => {
    onReminderActivity();
    if (event !== 'inbox' && event !== 'gmail-status') void refresh();
  }), [refresh, onReminderActivity]);

  useEffect(() => {
    const field = composer.current;
    if (!field) return;
    let allowLineBreak = false;

    function keyDown(event: KeyboardEvent) {
      const enter = event.key === 'Enter' || event.code === 'Enter' || event.code === 'NumpadEnter';
      allowLineBreak = event.shiftKey || event.altKey || event.isComposing || event.keyCode === 229;
      if (!enter || allowLineBreak || event.defaultPrevented) return;
      event.preventDefault();
      if (!event.repeat) field?.form?.requestSubmit();
    }

    function keyUp() { allowLineBreak = false; }

    function beforeInput(event: InputEvent) {
      if (allowLineBreak || event.isComposing || !event.cancelable || event.defaultPrevented ||
        (event.inputType !== 'insertLineBreak' && event.inputType !== 'insertParagraph')) return;
      event.preventDefault();
      field?.form?.requestSubmit();
    }

    field.addEventListener('keydown', keyDown);
    field.addEventListener('keyup', keyUp);
    field.addEventListener('blur', keyUp);
    field.addEventListener('beforeinput', beforeInput);
    return () => {
      field.removeEventListener('keydown', keyDown);
      field.removeEventListener('keyup', keyUp);
      field.removeEventListener('blur', keyUp);
      field.removeEventListener('beforeinput', beforeInput);
    };
  }, []);

  useEffect(() => {
    if (!pending) return;
    let active = true;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (await refresh() && active && ++attempts < 20) timer = setTimeout(() => void poll(), 1500);
    };
    timer = setTimeout(() => void poll(), 1500);
    return () => { active = false; clearTimeout(timer); };
  }, [pending, refresh]);

  const goToEnd = useCallback(() => {
    const element = viewport.current;
    if (element) {
      viewportSize.current = layoutSize(element);
      element.scrollTop = element.scrollHeight;
    }
    pinned.current = true;
    setNewMessages(false);
  }, []);

  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const element = viewport.current;
      if (!element) return;
      viewportSize.current = layoutSize(element);
      if (pinned.current) goToEnd();
    });
    if (viewport.current) observer.observe(viewport.current);
    if (transcript.current) observer.observe(transcript.current);
    return () => observer.disconnect();
  }, [goToEnd]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const snapshot = readingSnapshot.current;
    readingSnapshot.current = null;
    if (snapshot) element.scrollTop = snapshot.top + element.scrollHeight - snapshot.height;
    else if (pinned.current) goToEnd();
    else if (history.turns.length > 0) setNewMessages(true);
  }, [goToEnd, history.turns, optimistic, sending]);

  function onScroll() {
    const element = viewport.current;
    if (!element || layoutSize(element) !== viewportSize.current) return;
    pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 64;
    if (pinned.current) setNewMessages(false);
  }

  async function loadOlder() {
    if (loadingOlder || !history.hasOlder || !history.turns[0]) return;
    setLoadingOlder(true);
    setHistoryError('');
    try {
      const older = await getHistory(history.turns[0].id);
      if (viewport.current) readingSnapshot.current = { height: viewport.current.scrollHeight, top: viewport.current.scrollTop };
      setHistory((current) => ({ turns: mergeTurns(current.turns, older.turns), hasOlder: older.hasOlder }));
    } catch (failure) {
      handleError(failure, setHistoryError);
    } finally {
      setLoadingOlder(false);
    }
  }

  const warm = sending || retrying !== null || pending;
  function replaceTurn(turn: Turn) {
    setHistory((current) => ({ ...current, turns: mergeTurns(current.turns, [turn]) }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || warm) return;
    if (request.current?.text !== text) request.current = { id: crypto.randomUUID(), text };
    pinned.current = true;
    setOptimistic(text);
    setSubmitError('');
    setSending(true);
    composer.current?.focus({ preventScroll: true });
    try {
      replaceTurn(await send(request.current.id, text));
      request.current = null;
      setDraft((current) => current.trim() === text ? '' : current);
    } catch (failure) {
      handleError(failure, setSubmitError);
    } finally {
      setOptimistic('');
      setSending(false);
    }
  }

  async function retryAnswer(id: number) {
    if (warm) return;
    setRetrying(id);
    setSubmitError('');
    try {
      replaceTurn(await retry(id));
    } catch (failure) {
      handleError(failure, setSubmitError);
    } finally {
      setRetrying(null);
    }
  }

  async function commitmentDecision(id: number, decision: CommitmentDecision) {
    if (acting !== null) return;
    setActing(id);
    setSubmitError('');
    try {
      replaceTurn(await decideCommitment(id, decision));
    } catch (failure) {
      handleError(failure, setSubmitError);
      void refresh();
    } finally {
      setActing(null);
    }
  }

  async function memoryDecision(id: number, confirm: boolean) {
    if (acting !== null) return;
    setActing(id);
    setSubmitError('');
    try {
      replaceTurn(await decideMemory(id, confirm));
    } catch (failure) {
      handleError(failure, setSubmitError);
    } finally {
      setActing(null);
    }
  }

  return (
    <main className="chat">
      <div className="viewport" ref={viewport} onScroll={onScroll} tabIndex={0} aria-label="Conversación">
        <div className="column transcript" ref={transcript}>
          {history.hasOlder && <button className="older secondary" type="button" onClick={() => void loadOlder()}
            disabled={loadingOlder}>{loadingOlder ? 'Cargando…' : 'Ver mensajes anteriores'}</button>}
          {historyError && <div className="inline-error" role="alert">
            <p>{historyError}</p><button type="button" className="secondary" onClick={() => void refresh()}>Volver a intentar</button>
          </div>}
          {history.turns.length === 0 && !optimistic && <p className="empty">Escribí un mensaje para empezar.</p>}
          {history.turns.map((turn, i) => {
            const day = date.format(turn.createdAt);
            const previous = history.turns[i - 1];
            return <section className="turn" key={turn.id} aria-label={`Mensaje de las ${time.format(turn.createdAt)}`}>
              {(!previous || date.format(previous.createdAt) !== day) && <p className="day">{day}</p>}
              {turn.prompt && <div className="user-message">
                <p>{turn.prompt}</p><time dateTime={new Date(turn.createdAt).toISOString()}>{time.format(turn.createdAt)}</time>
              </div>}
              <div className="assistant-message">
                <img src="/icon.svg" width="24" height="24" alt="" />
                <div className="answer">
                  {turn.gmail ? <GmailCard turn={turn} zone={zone} acting={acting === turn.id} onUpdate={replaceTurn}
                    onDecision={(decision) => void commitmentDecision(turn.id, decision)} onRefresh={() => void refresh()} />
                    : turn.commitment ? <CommitmentCard result={turn.commitment} zone={zone} acting={acting === turn.id}
                    onDecision={(decision) => void commitmentDecision(turn.id, decision)} />
                    : turn.memory ? <MemoryCard result={turn.memory} acting={acting === turn.id}
                      onDecision={(confirm) => void memoryDecision(turn.id, confirm)} />
                      : turn.status === 'answered' && <><p>{turn.answer}</p>{!turn.prompt &&
                        <time className="muted" dateTime={new Date(turn.createdAt).toISOString()}>{time.format(turn.createdAt)}</time>}</>}
                  {(turn.status === 'pending' || retrying === turn.id) && <p className="muted" role="status">Preparando una respuesta…</p>}
                  {turn.status === 'failed' && retrying !== turn.id && <div className="inline-error" role="status">
                    <p>{turnError(turn.error)}</p>
                    {(turn.error !== 'disabled' || mode !== 'disabled') && <button className="secondary" type="button"
                      disabled={warm} onClick={() => void retryAnswer(turn.id)}>Reintentar respuesta</button>}
                  </div>}
                </div>
              </div>
            </section>;
          })}
          {optimistic && <section className="turn">
            <div className="user-message"><p>{optimistic}</p></div>
            <div className="assistant-message">
              <img src="/icon.svg" width="24" height="24" alt="" />
              <p className="muted" role="status">Preparando una respuesta…</p>
            </div>
          </section>}
        </div>
      </div>
      <div className="composer-area">
        <div className="column">
          {newMessages && <button className="new-messages secondary" type="button" onClick={goToEnd}>Ir a mensajes nuevos</button>}
          {mode !== 'live' && <p className="composer-status">{mode === 'mock' ? 'Modo de prueba' : 'Proveedor de respuestas desconectado'}</p>}
          {submitError && <p className="error compose-error" role="alert">{submitError}</p>}
          <form className="composer" onSubmit={(event) => void submit(event)}>
            <label className="visually-hidden" htmlFor="draft">Mensaje</label>
            <div className="draft" data-value={draft}>
              <textarea id="draft" ref={composer} value={draft} rows={1} maxLength={MAX_MESSAGE} enterKeyHint="send"
                placeholder="Escribí un mensaje…" onChange={(event) => setDraft(event.target.value)} />
            </div>
            <button type="submit" className="primary icon-button" aria-label="Enviar mensaje" disabled={warm || !draft.trim()}>
              <Icon name="send" />
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}

function App() {
  const [state, setState] = useState<ChatPage | 'loading' | 'login' | 'error'>('loading');
  const [settingsError, setSettingsError] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [reminderRevision, setReminderRevision] = useState(0);
  const [connectionNotice, setConnectionNotice] = useState(() => new URLSearchParams(location.search).get('google') === 'error');
  const [gmailNotice] = useState(() => new URLSearchParams(location.search).get('gmail') === 'error');
  const request = useRef<{ id: string; text: string } | null>(null);
  const settings = useRef<HTMLDialogElement>(null);
  const onExpired = useCallback(() => { settings.current?.close(); setState('login'); }, []);
  const onReminderActivity = useCallback(() => setReminderRevision((previous) => previous + 1), []);

  const connect = useCallback(async () => {
    try {
      setState(await getHistory());
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) onExpired();
      else setState('error');
    }
  }, [onExpired]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.has('google') || params.has('gmail')) window.history.replaceState(null, '', '/');
    void connect();
  }, [connect]);
  const signedIn = typeof state === 'object';

  async function leave() {
    setSettingsError('');
    try {
      const local = supportsPush() ? await currentSubscription().catch(() => null) : null;
      await signOut(local?.endpoint);
      request.current = null;
      setDraft('');
      onExpired();
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) onExpired();
      else setSettingsError(errorText(failure));
    }
  }

  async function authorizeGoogle() {
    if (connecting) return;
    setConnectionNotice(false);
    setSettingsError('');
    setConnecting(true);
    try {
      const { url } = await connectGoogle();
      window.location.assign(url);
    } catch (failure) {
      setSettingsError(errorText(failure));
      setConnecting(false);
    }
  }

  return <>
    <header className="top">
      <div className="column header-content">
        <div className="brand">
          <img src="/icon.svg" width="28" height="28" alt="" />
          <span>po-dots</span>
        </div>
        {signedIn && <div className="header-tools">
          <span className="integration-status">{state.google.connected ? 'Calendar y Tasks conectados' : 'Google desconectado'}</span>
          <ReminderBell zone={state.zone} revision={reminderRevision} onExpired={onExpired} />
          <button className="icon-button secondary settings-button" aria-label="Ajustes"
            type="button" onClick={() => { setSettingsError(''); setSettingsOpen(true); settings.current?.showModal(); }}><Icon name="settings" /></button>
        </div>}
      </div>
    </header>
    {connectionNotice && <p className="column error" role="alert">Google no confirmó la conexión. Podés volver a intentarlo en Ajustes.</p>}
    {state === 'loading' && <main className="centered"><p role="status">Cargando la conversación…</p></main>}
    {state === 'login' && <SignIn onSignIn={connect} />}
    {state === 'error' && <main className="centered"><div className="inline-error">
      <p role="alert">No se pudo conectar con po-dots.</p>
      <button className="secondary" type="button" onClick={() => void connect()}>Volver a intentar</button>
    </div></main>}
    {signedIn && <Chat initial={state} onExpired={onExpired} onReminderActivity={onReminderActivity}
      draft={draft} setDraft={setDraft} request={request} />}
    <dialog ref={settings} aria-labelledby="settings-title" onClose={() => setSettingsOpen(false)}>
      <div className="dialog-title">
        <h1 id="settings-title">Ajustes</h1>
        <form method="dialog"><button className="secondary" type="submit">Cerrar</button></form>
      </div>
      <p className="muted">{signedIn && state.google.connected ? 'Calendar y Tasks conectados.' : 'Calendar y Tasks desconectados.'}</p>
      {signedIn && state.google.configured && <button className="secondary sign-out" type="button"
        onClick={() => void authorizeGoogle()} disabled={connecting}>
        {state.google.connected ? 'Reconectar Google' : 'Conectar Google'}
      </button>}
      {settingsError && <p className="error" role="alert">{settingsError}</p>}
      {signedIn && <GmailPanel open={settingsOpen} zone={state.zone} oauthFailed={gmailNotice} revision={reminderRevision} />}
      {signedIn && <RemindersPanel open={settingsOpen} />}
      {signedIn && <MemoryPanel open={settingsOpen} />}
      <button className="secondary sign-out" type="button" onClick={() => void leave()}>Cerrar sesión</button>
    </dialog>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
if (import.meta.env.PROD) registerWorker();
