import { AsyncLocalStorage } from 'node:async_hooks';

/** Who is behind the current request, for the change log. The sign-in check fills it in; jobs leave it empty. */
export interface RequestActor {
  type?: 'admin' | 'user';
  id?: string;
}
export const requestActor = new AsyncLocalStorage<RequestActor>();
