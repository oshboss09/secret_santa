import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { ArrowRight, Lock, ShieldCheck } from 'lucide-react';
import { apiFetch, ApiError, setCsrfToken } from '../lib/api.ts';
import type { AuthConfig, SessionUser } from '../types.ts';

interface AuthScreenProps {
  config: AuthConfig;
  inviteToken: string | null;
  ssoError: string | null;
  onAuthenticated: (user: SessionUser) => void;
  onClearInviteToken: () => void;
}

interface InvitePreview {
  valid: boolean;
  name: string;
  email: string;
  department: string;
  eventName: string;
}

const SNOWFLAKES = [
  { left: '6%', size: 4, duration: '14s', delay: '0s', drift: '22px' },
  { left: '14%', size: 3, duration: '18s', delay: '-4s', drift: '-18px' },
  { left: '23%', size: 5, duration: '16s', delay: '-9s', drift: '26px' },
  { left: '34%', size: 3, duration: '21s', delay: '-2s', drift: '-14px' },
  { left: '46%', size: 4, duration: '15s', delay: '-7s', drift: '20px' },
  { left: '57%', size: 3, duration: '19s', delay: '-11s', drift: '-22px' },
  { left: '66%', size: 5, duration: '17s', delay: '-5s', drift: '16px' },
  { left: '75%', size: 3, duration: '20s', delay: '-13s', drift: '-16px' },
  { left: '84%', size: 4, duration: '16s', delay: '-3s', drift: '24px' },
  { left: '92%', size: 3, duration: '22s', delay: '-8s', drift: '-20px' },
  { left: '19%', size: 2.5, duration: '23s', delay: '-15s', drift: '14px' },
  { left: '52%', size: 2.5, duration: '20s', delay: '-6s', drift: '18px' },
  { left: '79%', size: 2.5, duration: '24s', delay: '-10s', drift: '-12px' },
  { left: '39%', size: 3.5, duration: '17s', delay: '-12s', drift: '20px' },
];

export function AuthScreen({
  config,
  inviteToken,
  ssoError,
  onAuthenticated,
  onClearInviteToken,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'setup'>(
    inviteToken ? 'login' : config.adminSetupRequired ? 'setup' : 'login'
  );
  const [email, setEmail] = useState(
    config.adminSetupRequired ? config.seedAdminEmail : ''
  );
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(ssoError);
  const [submitting, setSubmitting] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);

  const [inviteLoading, setInviteLoading] = useState(Boolean(inviteToken));
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  useEffect(() => {
    if (!inviteToken) {
      setInvitePreview(null);
      setInviteError(null);
      setInviteLoading(false);
      return;
    }

    let active = true;
    setInviteLoading(true);
    setInviteError(null);
    apiFetch<InvitePreview>(
      `/api/auth/invite/verify?token=${encodeURIComponent(inviteToken)}`
    )
      .then((res) => {
        if (active) setInvitePreview(res);
      })
      .catch((err) => {
        if (active) {
          setInviteError(
            err instanceof ApiError
              ? err.message
              : 'This invite link could not be verified.'
          );
        }
      })
      .finally(() => {
        if (active) setInviteLoading(false);
      });

    return () => {
      active = false;
    };
  }, [inviteToken]);

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: SessionUser; csrfToken: string }>(
        '/api/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        }
      );
      setCsrfToken(res.csrfToken);
      onAuthenticated(res.user);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to sign in. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSetupAdminSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: SessionUser; csrfToken: string }>(
        '/api/auth/setup-admin',
        {
          method: 'POST',
          body: JSON.stringify({ password }),
        }
      );
      setCsrfToken(res.csrfToken);
      onAuthenticated(res.user);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Could not complete setup.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAcceptInviteSubmit(e: FormEvent) {
    e.preventDefault();
    if (!inviteToken) return;
    setError(null);
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: SessionUser; csrfToken: string }>(
        '/api/auth/invite/accept',
        {
          method: 'POST',
          body: JSON.stringify({ token: inviteToken, password }),
        }
      );
      setCsrfToken(res.csrfToken);
      onClearInviteToken();
      onAuthenticated(res.user);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Could not accept invitation.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF8F2] text-[#221D14] flex flex-col lg:grid lg:grid-cols-12">
      {/* Left editorial panel with subtle snowfall */}
      <div className="relative hidden lg:flex lg:col-span-5 flex-col justify-between overflow-hidden bg-[#2A2214] min-h-screen">
        {!imageFailed ? (
          <img
            src="/src/assets/images/auth_gift_boxes_1797697394277.jpg"
            alt="Minimalist linen and charcoal gift boxes tied with dark pine ribbon"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#8F6B14] via-[#4A3810] to-[#221D14]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#1F180B]/88 via-[#2E2411]/35 to-[#2E2411]/30" />

        {/* Tasteful subtle snowfall overlay */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
          {SNOWFLAKES.map((flake, idx) => (
            <span
              key={idx}
              className="snowflake"
              style={
                {
                  left: flake.left,
                  width: `${flake.size}px`,
                  height: `${flake.size}px`,
                  animationDuration: flake.duration,
                  animationDelay: flake.delay,
                  '--drift': flake.drift,
                } as CSSProperties
              }
            />
          ))}
        </div>

        <div className="relative z-10 p-10">
          <span className="font-[var(--font-display)] text-lg font-semibold tracking-tight text-[#F5DE9B]">
            IT LODHA Secret Santa
          </span>
        </div>

        <div className="relative z-10 p-10 space-y-4">
          <h1 className="text-3xl font-semibold leading-tight text-white max-w-sm">
            Season&apos;s greetings from IT LODHA.
          </h1>
          <p className="text-sm leading-relaxed text-[#F2EADA] max-w-sm">
            Share your holiday wishes, unwrap your Secret Santa match, and keep
            every pairing a cheerful surprise—strictly sealed on the server and
            hidden from Admin.
          </p>
        </div>
      </div>

      {/* Right auth surface */}
      <div className="flex flex-1 flex-col justify-between px-6 py-8 sm:px-10 lg:col-span-7 lg:px-16 lg:py-12">
        <div className="flex items-center justify-between">
          <span className="font-[var(--font-display)] text-lg font-semibold tracking-tight text-[#8F6B14] lg:invisible">
            IT LODHA Secret Santa
          </span>
          <span className="text-xs text-[#72674F]">IT LODHA · Invite-only</span>
        </div>

        <div className="mx-auto my-auto w-full max-w-md py-8">
          {inviteToken ? (
            <div className="rounded-lg border border-[#E5DEC9] bg-white p-8">
              <h2 className="text-2xl font-semibold text-[#8F6B14]">
                Welcome to the holiday exchange
              </h2>

              {inviteLoading ? (
                <p className="mt-4 text-sm text-[#5B523F]">
                  Verifying your one-time invite link…
                </p>
              ) : inviteError ? (
                <div className="mt-4 space-y-5">
                  <div className="rounded-md border border-[#E9CACA] bg-[#FBF1F1] p-3.5 text-sm text-[#9B2C2C]">
                    {inviteError}
                  </div>
                  <button
                    type="button"
                    onClick={onClearInviteToken}
                    className="w-full rounded-md border border-[#E5DEC9] bg-white px-4 py-2.5 text-sm font-medium text-[#221D14] hover:bg-[#FAF8F2]"
                  >
                    Return to sign in
                  </button>
                </div>
              ) : invitePreview ? (
                <form onSubmit={handleAcceptInviteSubmit} className="mt-5 space-y-4">
                  <p className="text-sm text-[#5B523F]">
                    Happy holidays,{' '}
                    <strong className="font-medium text-[#221D14]">{invitePreview.name}</strong>!
                    Set your password to join{' '}
                    <span className="text-[#8F6B14] font-medium">{invitePreview.eventName}</span>.
                  </p>
                  <div className="rounded-md bg-[#F7EFD8]/70 px-3.5 py-2.5 text-xs text-[#5B523F] flex items-center gap-2">
                    <span className="font-mono">{invitePreview.email}</span>
                    {invitePreview.department && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{invitePreview.department}</span>
                      </>
                    )}
                  </div>

                  {error && (
                    <div className="rounded-md border border-[#E9CACA] bg-[#FBF1F1] p-3 text-sm text-[#9B2C2C]">
                      {error}
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="invite-password"
                      className="block text-sm font-medium text-[#221D14]"
                    >
                      Create password
                    </label>
                    <input
                      id="invite-password"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2.5 text-sm text-[#221D14] placeholder:text-[#968A70] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="invite-confirm"
                      className="block text-sm font-medium text-[#221D14]"
                    >
                      Confirm password
                    </label>
                    <input
                      id="invite-confirm"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2.5 text-sm text-[#221D14] placeholder:text-[#968A70] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#8F6B14] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#74550E] disabled:opacity-50"
                  >
                    <span>{submitting ? 'Setting up account…' : 'Set password and join'}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </form>
              ) : null}
            </div>
          ) : (
            <div className="rounded-lg border border-[#E5DEC9] bg-white p-8">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-semibold text-[#8F6B14]">
                  {mode === 'setup'
                    ? 'Set up Admin account'
                    : 'IT LODHA Secret Santa'}
                </h2>
                <p className="text-sm text-[#5B523F]">
                  {mode === 'setup'
                    ? 'Choose a password for the Admin account once to invite colleagues and run the draw.'
                    : 'Sign in with your invited IT LODHA work email to share your wishlist and reveal your match.'}
                </p>
              </div>

              {config.adminSetupRequired && (
                <div className="mt-5 flex items-center gap-1 rounded-md bg-[#F3EFE4] p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('setup');
                      setError(null);
                      setPassword('');
                      setConfirmPassword('');
                    }}
                    className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      mode === 'setup'
                        ? 'bg-white text-[#74550E] shadow-sm'
                        : 'text-[#5B523F] hover:text-[#221D14]'
                    }`}
                  >
                    First-time setup
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      setPassword('');
                    }}
                    className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      mode === 'login'
                        ? 'bg-white text-[#74550E] shadow-sm'
                        : 'text-[#5B523F] hover:text-[#221D14]'
                    }`}
                  >
                    Sign in
                  </button>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="mt-5 rounded-md border border-[#E9CACA] bg-[#FBF1F1] p-3 text-sm text-[#9B2C2C]"
                >
                  {error}
                </div>
              )}

              {mode === 'setup' ? (
                <form onSubmit={handleSetupAdminSubmit} className="mt-6 space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-[#221D14]">
                      Admin email
                    </label>
                    <input
                      type="email"
                      value={config.seedAdminEmail}
                      disabled
                      className="mt-1.5 block w-full rounded-md border border-[#E5DEC9] bg-[#FAF8F2] px-3.5 py-2.5 font-mono text-sm text-[#5B523F]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="setup-password"
                      className="block text-sm font-medium text-[#221D14]"
                    >
                      Choose Admin password
                    </label>
                    <input
                      id="setup-password"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 8 characters"
                      className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2.5 text-sm text-[#221D14] placeholder:text-[#968A70] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="setup-confirm"
                      className="block text-sm font-medium text-[#221D14]"
                    >
                      Confirm password
                    </label>
                    <input
                      id="setup-confirm"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2.5 text-sm text-[#221D14] placeholder:text-[#968A70] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#8F6B14] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#74550E] disabled:opacity-50"
                  >
                    <Lock className="h-4 w-4" />
                    <span>{submitting ? 'Setting up…' : 'Create Admin password'}</span>
                  </button>
                </form>
              ) : (
                <>
                  <form onSubmit={handleLoginSubmit} className="mt-6 space-y-4">
                    <div>
                      <label
                        htmlFor="login-email"
                        className="block text-sm font-medium text-[#221D14]"
                      >
                        Work email
                      </label>
                      <input
                        id="login-email"
                        type="email"
                        autoComplete="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@itlodha.example"
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2.5 text-sm text-[#221D14] placeholder:text-[#968A70] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="login-password"
                        className="block text-sm font-medium text-[#221D14]"
                      >
                        Password
                      </label>
                      <input
                        id="login-password"
                        type="password"
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2.5 text-sm text-[#221D14] placeholder:text-[#968A70] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#8F6B14] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#74550E] disabled:opacity-50"
                    >
                      <span>{submitting ? 'Signing in…' : 'Sign in'}</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </form>

                  {(config.googleSsoEnabled || config.microsoftSsoEnabled) && (
                    <div className="mt-6">
                      <div className="relative flex items-center py-1">
                        <div className="flex-grow border-t border-[#E5DEC9]" />
                        <span className="mx-3 text-xs text-[#72674F]">
                          or continue with SSO
                        </span>
                        <div className="flex-grow border-t border-[#E5DEC9]" />
                      </div>
                      <div className="mt-4 space-y-2.5">
                        {config.googleSsoEnabled && (
                          <a
                            href="/api/auth/sso/google"
                            className="flex w-full items-center justify-center rounded-md border border-[#DDD4BC] bg-white px-4 py-2.5 text-sm font-medium text-[#221D14] transition-colors hover:bg-[#FAF8F2]"
                          >
                            Continue with Google Workspace
                          </a>
                        )}
                        {config.microsoftSsoEnabled && (
                          <a
                            href="/api/auth/sso/microsoft"
                            className="flex w-full items-center justify-center rounded-md border border-[#DDD4BC] bg-white px-4 py-2.5 text-sm font-medium text-[#221D14] transition-colors hover:bg-[#FAF8F2]"
                          >
                            Continue with Microsoft Entra ID
                          </a>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}

              <div className="mt-6 flex items-start gap-2.5 border-t border-[#F3EFE4] pt-5 text-xs leading-relaxed text-[#72674F]">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#8F6B14]" />
                <span>
                  Public sign-up is disabled. If you haven&apos;t received an invite
                  link, please reach out to Admin.
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="text-center text-xs text-[#72674F]">
          IT LODHA Secret Santa · Happy holidays!
        </div>
      </div>
    </div>
  );
}
