import { useCallback, useEffect, useState } from 'react';
import { apiFetch, setCsrfToken } from './lib/api.ts';
import type { AuthConfig, EventDetails, SessionUser } from './types.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { AdminPortal } from './components/AdminPortal.tsx';
import { ParticipantPortal } from './components/ParticipantPortal.tsx';

function getInitialInviteToken(): string | null {
  const params = new URLSearchParams(window.location.search);
  const token = params.get('token');
  if (token && (window.location.pathname === '/invite' || token.length > 10)) {
    return token;
  }
  return null;
}

function getInitialSsoError(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get('ssoError');
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [event, setEvent] = useState<EventDetails | null>(null);
  const [inviteToken, setInviteToken] = useState<string | null>(getInitialInviteToken);
  const [ssoError, setSsoError] = useState<string | null>(getInitialSsoError);

  const loadSessionAndConfig = useCallback(async () => {
    try {
      const cfg = await apiFetch<AuthConfig>('/api/auth/config');
      setConfig(cfg);

      if (getInitialInviteToken()) {
        setUser(null);
        setEvent(null);
        return;
      }

      try {
        const me = await apiFetch<{
          user: SessionUser;
          csrfToken: string;
          event: EventDetails;
        }>('/api/auth/me');
        setCsrfToken(me.csrfToken);
        setUser(me.user);
        setEvent(me.event);
      } catch {
        setCsrfToken(null);
        setUser(null);
        setEvent(null);
      }
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    loadSessionAndConfig();
    if (getInitialSsoError()) {
      const url = new URL(window.location.href);
      url.searchParams.delete('ssoError');
      window.history.replaceState({}, '', url.pathname + (url.search ? url.search : ''));
    }
  }, [loadSessionAndConfig]);

  async function handleAuthenticated(nextUser: SessionUser) {
    setUser(nextUser);
    setSsoError(null);
    try {
      const [me, cfg] = await Promise.all([
        apiFetch<{ user: SessionUser; csrfToken: string; event: EventDetails }>('/api/auth/me'),
        apiFetch<AuthConfig>('/api/auth/config'),
      ]);
      setCsrfToken(me.csrfToken);
      setUser(me.user);
      setEvent(me.event);
      setConfig(cfg);
    } catch {
      await loadSessionAndConfig();
    }
  }

  async function handleSignOut() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Always clear local state on sign out
    }
    setCsrfToken(null);
    setUser(null);
    setEvent(null);
    const cfg = await apiFetch<AuthConfig>('/api/auth/config').catch(() => config);
    if (cfg) setConfig(cfg);
  }

  function handleClearInviteToken() {
    setInviteToken(null);
    if (window.location.pathname === '/invite' || window.location.search.includes('token=')) {
      window.history.replaceState({}, '', '/');
    }
  }

  if (booting || !config) {
    return (
      <div className="min-h-screen bg-[#FAF8F2] flex items-center justify-center">
        <div className="text-sm text-[#74550E]">Loading IT LODHA Secret Santa…</div>
      </div>
    );
  }

  if (!user || !event || inviteToken) {
    return (
      <AuthScreen
        config={config}
        inviteToken={inviteToken}
        ssoError={ssoError}
        onAuthenticated={handleAuthenticated}
        onClearInviteToken={handleClearInviteToken}
      />
    );
  }

  if (user.role === 'admin') {
    return <AdminPortal user={user} onSignOut={handleSignOut} />;
  }

  return (
    <ParticipantPortal user={user} event={event} onSignOut={handleSignOut} />
  );
}
