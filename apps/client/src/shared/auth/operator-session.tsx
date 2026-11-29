import { createContext, useContext, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import type { AssistantOperatorSession } from '@smart-home/shared';
import { readOperatorSession } from './operator-api';

const storageKey = 'smart-home.operator-session';
const OperatorSessionContext = createContext<{
  session: AssistantOperatorSession | null;
  setSession: Dispatch<SetStateAction<AssistantOperatorSession | null>>;
} | null>(null);

export function OperatorSessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState(() => {
    try {
      const stored = sessionStorage.getItem(storageKey);
      return stored ? readOperatorSession(JSON.parse(stored)) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      if (session) sessionStorage.setItem(storageKey, JSON.stringify(session));
      else sessionStorage.removeItem(storageKey);
    } catch {
      // The session still works in memory if access to browser storage is restricted.
    }
    if (!session) return;
    const timeout = setTimeout(
      () => setSession((current) => current === session ? null : current),
      Math.min(Date.parse(session.expiresAt) - Date.now(), 2_147_483_647),
    );
    return () => clearTimeout(timeout);
  }, [session]);

  return <OperatorSessionContext.Provider value={{ session, setSession }}>{children}</OperatorSessionContext.Provider>;
}

export function useOperatorSession() {
  const context = useContext(OperatorSessionContext);
  if (!context) throw new Error('Missing operator session provider');
  return context;
}
