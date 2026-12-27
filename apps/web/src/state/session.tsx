import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppError, type InterRideApi } from '@/api/client';
import type { Me, Session } from '@/api/contract';
import { DemoBackend } from '@/api/demo';
import { HttpApi, type SavedSession, type TokenStore } from '@/api/http';
import { connectRealtime } from './realtime';

const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '');

export const makeClient = () => new QueryClient({
  defaultOptions: {
    queries: { staleTime: 2000, retry: (count, e) => count < 2 && e instanceof AppError && e.code === 'NETWORK' },
    mutations: { networkMode: 'always' },
  },
});

const TOKEN = 'ride2geda.session';
/** Storage can be switched off in a browser. Then the sign-in simply lasts until the page closes. */
const memory = new Map<string, string>();
const load = (key: string) => { try { return localStorage.getItem(key); } catch { return memory.get(key) ?? null; } };
const save = (key: string, value: string | null) => {
  if (value === null) memory.delete(key); else memory.set(key, value);
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* kept in memory */ }
};
const tokens: TokenStore = {
  get: async () => JSON.parse(load(TOKEN) ?? 'null') as SavedSession | null,
  set: async (s) => save(TOKEN, s && JSON.stringify(s)),
  // A refresh token works once, and using it twice ends the sign-in. So tabs take turns.
  exclusive: (work) => (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('ride2geda.refresh', work) as ReturnType<typeof work> : work()),
};

let signedOut: () => void = () => {};
const http = BASE ? new HttpApi(BASE, tokens, () => signedOut()) : null;
/** Set only when the site was built without a server address. */
export const demo = http ? null : new DemoBackend({ load: async () => load('ride2geda.demo'), save: async (json) => save('ride2geda.demo', json), latencyMs: 180 });
export const api: InterRideApi = http ?? demo!;

type Status = 'loading' | 'signed-out' | 'signed-in';
interface SessionValue { status: Status; signIn(session: Session): void; signOut(): Promise<void> }
const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ client, children }: { client: QueryClient; children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const leave = useCallback(() => { client.clear(); setStatus('signed-out'); }, [client]);

  useEffect(() => {
    signedOut = leave;
    let retry: ReturnType<typeof setTimeout>;
    const start = () => (http ?? demo!).restore().then((ok) => setStatus(ok ? 'signed-in' : 'signed-out'))
      // No connection: browsing shows its own errors, and the saved sign-in is tried again.
      .catch(() => { retry = setTimeout(start, 5000); });
    void start();
    // Signing out in one tab signs out the others.
    const onStorage = (e: StorageEvent) => { if (e.key === TOKEN && !e.newValue) leave(); };
    window.addEventListener('storage', onStorage);
    return () => { clearTimeout(retry); window.removeEventListener('storage', onStorage); };
  }, [leave]);

  useEffect(() => (status === 'signed-in' && http && BASE ? connectRealtime(new URL(BASE).origin, http, client) : undefined), [status, client]);

  const value = useMemo<SessionValue>(() => ({
    status,
    signIn: (s) => { client.clear(); client.setQueryData(['me'], s.user); setStatus('signed-in'); },
    signOut: async () => { await api.logout(); leave(); },
  }), [status, client, leave]);

  return <QueryClientProvider client={client}><Ctx value={value}>{children}</Ctx></QueryClientProvider>;
}

export function useSession() {
  const value = use(Ctx);
  if (!value) throw new Error('useSession needs SessionProvider');
  return value;
}
export const useMe = () => {
  const { status } = useSession();
  return useQuery<Me>({ queryKey: ['me'], queryFn: api.me, enabled: status === 'signed-in' });
};
export const useConfig = () => useQuery({ queryKey: ['config'], queryFn: api.config, staleTime: 10 * 60000 });

/** Keeps a record fresh while it is on screen, in case a live event is missed. */
export const live = (ms = 15000) => ({ refetchInterval: demo ? 1500 : ms });
