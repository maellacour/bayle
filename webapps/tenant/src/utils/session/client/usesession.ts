'use client';

import type { Session, SessionStatus } from '@/types';
import { useEffect, useRef, useState } from 'react';
import getEnv from '@/utils/env/client';
import mockedSession from '@/mocks/session';
import useApiFetcher from '@/utils/fetch/client';

export default function useSession(): {
  status: SessionStatus;
  session: Session | null;
} {
  const apiFetcher = useApiFetcher();
  const hasBeenFetched = useRef(false);
  // the server reads the same value: both render the demo session
  const demoMode = getEnv('DEMO_MODE') === 'true';
  const [status, setStatus] = useState<SessionStatus>(
    demoMode ? mockedSession.status : 'loading'
  );
  const [session, setSession] = useState<Session | null>(
    demoMode ? mockedSession : null
  );

  useEffect(() => {
    async function fetch() {
      let currentSession = null;
      try {
        setStatus('loading');
        hasBeenFetched.current = true;
        const {
          data: { email }
        } = await apiFetcher.get('/api/v2/authenticator/tenant/session');
        currentSession = { email };
      } catch (e) {
        console.error(e);
      } finally {
        setSession(currentSession);
        setStatus(currentSession?.email ? 'authenticated' : 'unauthenticated');
      }
    }

    if (!demoMode && !hasBeenFetched.current) {
      fetch();
    }
  }, [apiFetcher, demoMode]);

  return { status, session };
}
