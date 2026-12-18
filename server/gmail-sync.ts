import { localIso } from './agenda-intent.ts';
import type { agenda } from './agenda.ts';
import { detectMail, GmailApiError } from './gmail.ts';
import type { GmailSyncProblem } from '../shared/gmail.ts';
import type { GmailClient } from './gmail.ts';
import { GoogleError } from './google.ts';
import type { Store } from './store.ts';

export function gmailSync(store: Store, client: GmailClient, connected: () => boolean, schedule: ReturnType<typeof agenda>,
  zone: string, activity: () => void, statusChanged: () => void) {
  let running: Promise<void> | undefined;
  let problem: GmailSyncProblem | null = null;
  let generation = 0;

  async function poll() {
    if (!connected()) return;
    const attempt = generation;
    const current = () => generation === attempt && connected();
    const now = Date.now();
    const profile = await client.profile();
    if (!current()) return;
    const previous = store.gmail.cursor();
    if (!previous || previous.account !== profile.account) {
      if (previous) store.gmail.clearRules();
      store.gmail.saveCursor({ account: profile.account, cursor: profile.cursor, page: null, recovery: null, lastSync: now });
      return;
    }
    let state = previous;
    let batch: { ids: string[]; next: string | null; cursor?: string } | undefined;
    if (!state.recovery) {
      try {
        batch = await client.changes(state.cursor, state.page);
      } catch (error) {
        if (!(error instanceof GoogleError) || (error.status !== 404 && !(error.status === 400 && state.page))) throw error;
        state = { ...state, page: null, recovery: profile.cursor };
        if (!current()) return;
        store.gmail.saveCursor(state);
      }
    }
    if (!batch) {
      try {
        batch = await client.recent(state.lastSync, state.page);
      } catch (error) {
        if (current() && state.page && error instanceof GoogleError && [400, 404].includes(error.status)) {
          store.gmail.saveCursor({ ...state, page: null, recovery: profile.cursor });
        }
        throw error;
      }
    }
    for (const id of batch.ids) {
      if (!current()) return;
      if (store.gmail.handled(profile.account, id)) continue;
      const mail = await client.message(id);
      if (!current()) return;
      const detected = mail && detectMail(mail, zone);
      if (!detected) {
        store.gmail.ignore(profile.account, id);
        continue;
      }
      const capture = { ...detected, account: profile.account };
      const turnId = store.gmail.create(profile.account, id, capture, Date.now());
      if (!turnId) continue;
      const guard = () => current() && store.gmail.allows(capture) && !store.hasPending();
      const start = capture.date && capture.hour && localIso(capture.date, capture.hour, zone);
      const eligible = Boolean(start && Date.parse(start) > Date.now() && capture.minutes);
      if (!store.hasProcessingOperation()) await schedule.fromGmail(store.find(turnId)!, capture.title, capture, eligible ? guard : undefined);
      activity();
    }
    if (!current()) return;
    store.gmail.saveCursor(batch.next ? { ...state, page: batch.next }
      : { ...state, cursor: state.recovery ?? batch.cursor!, recovery: null, page: null, lastSync: now });
  }

  return {
    tick() {
      if (!running && connected()) {
        const attempt = generation;
        running = poll().then(() => {
          if (attempt === generation) problem = null;
        }, (error: unknown) => {
          if (attempt !== generation) return;
          problem = error instanceof GmailApiError ? error.problem : connected() ? 'unavailable' : 'credentials';
        }).finally(() => { running = undefined; statusChanged(); });
        statusChanged();
      }
      return running;
    },
    status: () => ({ error: problem, syncing: Boolean(running) }),
    invalidate() { generation++; problem = null; },
    async drain() { await running; },
  };
}
