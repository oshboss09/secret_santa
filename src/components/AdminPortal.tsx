import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquareText,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Shuffle,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import {
  apiFetch,
  ApiError,
  formatBudget,
  formatShortDate,
  formatTimestamp,
} from '../lib/api.ts';
import {
  buildAllInvitesMessage,
  buildDrawAnnouncementMessage,
  buildExchangeReminderMessage,
  buildPersonalInviteMessage,
  buildWishlistReminderMessage,
} from '../lib/messages.ts';
import type {
  AdminDashboardStats,
  AdminInviteItem,
  AdminParticipant,
  AuditLogEntry,
  DrawFeasibility,
  EventDetails,
  SessionUser,
} from '../types.ts';
import { ConfirmModal } from './ConfirmModal.tsx';
import { ExchangeCountdown } from './ExchangeCountdown.tsx';

type AdminTab = 'overview' | 'participants' | 'draw' | 'audit' | 'messages';

interface AdminPortalProps {
  user: SessionUser;
  onSignOut: () => void;
}

const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'SGD', 'INR', 'JPY'];

export function AdminPortal({ user, onSignOut }: AdminPortalProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [event, setEvent] = useState<EventDetails | null>(null);
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [participants, setParticipants] = useState<AdminParticipant[]>([]);
  const [drawStatus, setDrawStatus] = useState<DrawFeasibility | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [invites, setInvites] = useState<AdminInviteItem[]>([]);
  const [appBaseUrl, setAppBaseUrl] = useState(() => window.location.origin);

  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [eventDraft, setEventDraft] = useState({
    name: '',
    budgetMin: 30,
    budgetMax: 50,
    currency: 'USD',
    exchangeDate: '',
    wishlistDeadline: '',
    rules: '',
  });
  const [savingEvent, setSavingEvent] = useState(false);
  const [eventSaveFeedback, setEventSaveFeedback] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);

  const [inviteFilter, setInviteFilter] = useState<'pending' | 'all'>('pending');
  const [regeneratingUserId, setRegeneratingUserId] = useState<string | null>(null);
  const [generatingAll, setGeneratingAll] = useState(false);
  const [wishlistReminderText, setWishlistReminderText] = useState('');
  const [exchangeReminderText, setExchangeReminderText] = useState('');
  const [drawAnnouncementText, setDrawAnnouncementText] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'joined' | 'invited' | 'wishlist'>('all');
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newParticipant, setNewParticipant] = useState({ name: '', email: '', department: '' });
  const [addingParticipant, setAddingParticipant] = useState(false);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);
  const [csvResult, setCsvResult] = useState<{ added: number; skipped: number; errors: string[] } | null>(null);
  const [removeTarget, setRemoveTarget] = useState<AdminParticipant | null>(null);
  const [removingParticipant, setRemovingParticipant] = useState(false);

  const [drawModalOpen, setDrawModalOpen] = useState(false);
  const [runningDraw, setRunningDraw] = useState(false);
  const [lockModalOpen, setLockModalOpen] = useState(false);
  const [togglingLock, setTogglingLock] = useState(false);
  const [fixedPairA, setFixedPairA] = useState('');
  const [fixedPairB, setFixedPairB] = useState('');
  const [savingFixedPair, setSavingFixedPair] = useState(false);

  const [copiedId, setCopiedId] = useState<string | null>(null);

  const notify = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [dash, parts, draw, logs, inv] = await Promise.all([
        apiFetch<{ event: EventDetails; stats: AdminDashboardStats }>('/api/admin/dashboard'),
        apiFetch<{ participants: AdminParticipant[] }>('/api/admin/participants'),
        apiFetch<DrawFeasibility>('/api/admin/draw/status'),
        apiFetch<{ logs: AuditLogEntry[] }>('/api/admin/audit-logs'),
        apiFetch<{ invites: AdminInviteItem[]; appBaseUrl: string }>('/api/admin/invites'),
      ]);
      const baseUrl = inv.appBaseUrl || window.location.origin;
      setEvent(dash.event);
      setStats(dash.stats);
      setEventDraft({
        name: dash.event.name,
        budgetMin: dash.event.budgetMin,
        budgetMax: dash.event.budgetMax,
        currency: dash.event.currency,
        exchangeDate: dash.event.exchangeDate,
        wishlistDeadline: dash.event.wishlistDeadline,
        rules: dash.event.rules,
      });
      setParticipants(parts.participants);
      setDrawStatus(draw);
      setFixedPairA(draw.fixedPair?.aId ?? '');
      setFixedPairB(draw.fixedPair?.bId ?? '');
      setAuditLogs(logs.logs);
      setInvites(inv.invites);
      setAppBaseUrl(baseUrl);
      setWishlistReminderText(buildWishlistReminderMessage(dash.event, baseUrl));
      setExchangeReminderText(buildExchangeReminderMessage(dash.event, baseUrl));
      setDrawAnnouncementText(buildDrawAnnouncementMessage(dash.event, baseUrl));
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Failed to load workspace data.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filteredParticipants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return participants.filter((p) => {
      if (statusFilter === 'joined' && p.status !== 'joined') return false;
      if (statusFilter === 'invited' && p.status !== 'invited') return false;
      if (statusFilter === 'wishlist' && !p.hasWishlist) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.email.toLowerCase().includes(q) ||
        p.department.toLowerCase().includes(q)
      );
    });
  }, [participants, searchQuery, statusFilter]);

  async function handleSaveEvent(e: FormEvent) {
    e.preventDefault();
    setSavingEvent(true);
    setEventSaveFeedback(null);
    try {
      const res = await apiFetch<{ event: EventDetails }>('/api/admin/event', {
        method: 'PUT',
        body: JSON.stringify(eventDraft),
      });
      setEvent(res.event);
      setEventDraft({
        name: res.event.name,
        budgetMin: res.event.budgetMin,
        budgetMax: res.event.budgetMax,
        currency: res.event.currency,
        exchangeDate: res.event.exchangeDate,
        wishlistDeadline: res.event.wishlistDeadline,
        rules: res.event.rules,
      });
      setWishlistReminderText(buildWishlistReminderMessage(res.event, appBaseUrl));
      setExchangeReminderText(buildExchangeReminderMessage(res.event, appBaseUrl));
      setDrawAnnouncementText(buildDrawAnnouncementMessage(res.event, appBaseUrl));
      const msg = 'Event details saved to the database.';
      setEventSaveFeedback({ kind: 'ok', text: msg });
      notify('ok', msg);
      await loadAll();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not save event details.';
      setEventSaveFeedback({ kind: 'err', text: msg });
      notify('err', msg);
    } finally {
      setSavingEvent(false);
    }
  }

  async function handleToggleEventLock() {
    if (!event) return;
    setTogglingLock(true);
    try {
      await apiFetch('/api/admin/event', {
        method: 'PUT',
        body: JSON.stringify({
          name: event.name,
          budgetMin: event.budgetMin,
          budgetMax: event.budgetMax,
          currency: event.currency,
          exchangeDate: event.exchangeDate,
          wishlistDeadline: event.wishlistDeadline,
          rules: event.rules,
          isLocked: !event.isLocked,
        }),
      });
      setLockModalOpen(false);
      notify('ok', !event.isLocked ? 'Event locked.' : 'Event unlocked.');
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not change lock status.');
    } finally {
      setTogglingLock(false);
    }
  }

  const invitesByUserId = useMemo(() => {
    return new Map(invites.map((item) => [item.userId, item]));
  }, [invites]);

  const visibleInvites = useMemo(() => {
    return inviteFilter === 'pending'
      ? invites.filter((item) => item.status === 'invited')
      : invites;
  }, [invites, inviteFilter]);

  const pendingMissingLinksCount = useMemo(() => {
    return invites.filter((item) => item.status === 'invited' && !item.inviteUrl).length;
  }, [invites]);

  const copyableVisibleInvites = useMemo(() => {
    return visibleInvites.filter(
      (item): item is AdminInviteItem & { inviteUrl: string } => Boolean(item.inviteUrl)
    );
  }, [visibleInvites]);

  async function copyText(key: string, text: string, successToast?: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 2000);
      if (successToast) {
        notify('ok', successToast);
      }
    } catch {
      notify('err', 'Clipboard access was blocked. Select and copy the text manually.');
    }
  }

  async function handleAddParticipant(e: FormEvent) {
    e.preventDefault();
    setAddingParticipant(true);
    try {
      const res = await apiFetch<{ participant: AdminParticipant; invite: AdminInviteItem }>(
        '/api/admin/participants',
        {
          method: 'POST',
          body: JSON.stringify(newParticipant),
        }
      );
      setNewParticipant({ name: '', email: '', department: '' });
      setAddModalOpen(false);
      notify(
        'ok',
        `${res.participant.name} added! Their copyable invite link is ready in the Messages tab.`
      );
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not add participant.');
    } finally {
      setAddingParticipant(false);
    }
  }

  async function handleCsvImport(e: FormEvent) {
    e.preventDefault();
    setImportingCsv(true);
    setCsvResult(null);
    try {
      const res = await apiFetch<{ added: number; skipped: number; errors: string[] }>(
        '/api/admin/participants/import-csv',
        {
          method: 'POST',
          body: JSON.stringify({ csv: csvText }),
        }
      );
      setCsvResult(res);
      notify('ok', `Imported ${res.added} participant(s). Invite links are ready in Messages.`);
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'CSV import failed.');
    } finally {
      setImportingCsv(false);
    }
  }

  async function handleCsvFileChange(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    setCsvText(text);
    setCsvResult(null);
  }

  async function handleRegenerateInvite(userId: string, name: string) {
    setRegeneratingUserId(userId);
    try {
      const res = await apiFetch<{ invite: AdminInviteItem }>(
        `/api/admin/participants/${userId}/regenerate-invite`,
        { method: 'POST' }
      );
      setInvites((prev) => {
        const exists = prev.some((i) => i.userId === userId);
        return exists ? prev.map((i) => (i.userId === userId ? res.invite : i)) : [...prev, res.invite];
      });
      notify('ok', `Fresh single-use invite link generated for ${name}. Any previous link is now disabled.`);
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not regenerate invite link.');
    } finally {
      setRegeneratingUserId(null);
    }
  }

  async function handleGenerateMissingInvites() {
    setGeneratingAll(true);
    try {
      const res = await apiFetch<{ generatedCount: number; invites: AdminInviteItem[]; appBaseUrl: string }>(
        '/api/admin/invites/generate-all',
        {
          method: 'POST',
          body: JSON.stringify({ force: false }),
        }
      );
      setInvites(res.invites);
      setAppBaseUrl(res.appBaseUrl);
      notify(
        'ok',
        res.generatedCount > 0
          ? `Generated ${res.generatedCount} fresh single-use invite link(s).`
          : 'All pending participants already have active invite links.'
      );
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not generate invite links.');
    } finally {
      setGeneratingAll(false);
    }
  }

  async function handleCopyParticipantInvite(p: AdminParticipant) {
    if (!event) return;
    const inv = invitesByUserId.get(p.id);
    if (!inv?.inviteUrl) {
      notify('err', `No active invite link for ${p.name}. Click "New link" to generate one.`);
      return;
    }
    const text = buildPersonalInviteMessage({
      name: p.name,
      eventName: event.name,
      inviteUrl: inv.inviteUrl,
      expiresAt: inv.expiresAt,
    });
    await copyText(`p-inv-${p.id}`, text, `Copied invite message for ${p.name}.`);
  }

  async function handleCopyAllInvites() {
    if (!event || copyableVisibleInvites.length === 0) return;
    const message = buildAllInvitesMessage({
      eventName: event.name,
      appUrl: appBaseUrl,
      items: copyableVisibleInvites.map((item) => ({
        name: item.name,
        inviteUrl: item.inviteUrl,
      })),
    });
    await copyText(
      'copy-all-invites',
      message,
      `Copied invite list for ${copyableVisibleInvites.length} participant(s).`
    );
  }

  async function handleConfirmRemoveParticipant() {
    if (!removeTarget) return;
    setRemovingParticipant(true);
    try {
      const res = await apiFetch<{ drawCleared: boolean }>(
        `/api/admin/participants/${removeTarget.id}`,
        { method: 'DELETE' }
      );
      notify(
        'ok',
        res.drawCleared
          ? `${removeTarget.name} removed. The previous draw was cleared because the roster changed.`
          : `${removeTarget.name} removed.`
      );
      setRemoveTarget(null);
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not remove participant.');
    } finally {
      setRemovingParticipant(false);
    }
  }

  async function handleSaveFixedPair() {
    if (!fixedPairA || !fixedPairB) {
      notify('err', 'Please select two different participants for the fixed pair.');
      return;
    }
    if (fixedPairA === fixedPairB) {
      notify('err', 'Please choose two different participants.');
      return;
    }
    setSavingFixedPair(true);
    try {
      await apiFetch('/api/admin/draw/fixed-pair', {
        method: 'PUT',
        body: JSON.stringify({ aId: fixedPairA, bId: fixedPairB }),
      });
      notify('ok', 'Fixed pair saved. Run or redo the draw to apply it.');
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not save fixed pair.');
    } finally {
      setSavingFixedPair(false);
    }
  }

  async function handleClearFixedPair() {
    setSavingFixedPair(true);
    try {
      await apiFetch('/api/admin/draw/fixed-pair', {
        method: 'PUT',
        body: JSON.stringify({ aId: null, bId: null }),
      });
      setFixedPairA('');
      setFixedPairB('');
      notify('ok', 'Fixed pair cleared. The draw will shuffle everyone in a single loop with no mutual pairs.');
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not clear fixed pair.');
    } finally {
      setSavingFixedPair(false);
    }
  }

  async function handleRunDraw() {
    setRunningDraw(true);
    try {
      await apiFetch<{ completed: boolean; drawCompletedAt: string }>('/api/admin/draw/run', {
        method: 'POST',
      });
      setDrawModalOpen(false);
      notify('ok', 'Draw completed. Assignments are sealed on the server.');
      await loadAll();
    } catch (err) {
      setDrawModalOpen(false);
      notify('err', err instanceof ApiError ? err.message : 'Draw could not be completed.');
    } finally {
      setRunningDraw(false);
    }
  }

  const navItems: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'participants', label: 'Participants', icon: Users },
    { id: 'draw', label: 'Draw', icon: Shuffle },
    { id: 'audit', label: 'Audit log', icon: History },
    { id: 'messages', label: 'Messages', icon: MessageSquareText },
  ];

  const tabHeading: Record<AdminTab, string> = {
    overview: 'Event overview',
    participants: 'Participants',
    draw: 'Draw settings',
    audit: 'Audit log',
    messages: 'Shareable messages',
  };

  return (
    <div className="min-h-screen bg-[#FAF8F2] text-[#221D14] flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:shrink-0 border-r border-[#E5DEC9] bg-white">
        <div className="px-6 py-5 border-b border-[#F3EFE4]">
          <span className="font-[var(--font-display)] text-base font-semibold tracking-tight text-[#8F6B14] whitespace-nowrap">
            IT LODHA Secret Santa
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Admin navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#F7EFD8] text-[#74550E]'
                    : 'text-[#5B523F] hover:bg-[#FAF8F2] hover:text-[#221D14]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-[#F3EFE4] p-4 space-y-3">
          <div className="px-1">
            <div className="truncate text-sm font-medium text-[#221D14]">Admin</div>
            <div className="truncate text-xs text-[#72674F]">IT LODHA · {user.email}</div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full flex items-center justify-center gap-2 rounded-md border border-[#E5DEC9] bg-white px-3 py-2 text-xs font-medium text-[#221D14] transition-colors hover:bg-[#FAF8F2] whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      {/* Mobile drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden bg-[#221D14]/45"
          onClick={() => setMobileNavOpen(false)}
        >
          <aside
            className="flex w-64 flex-col bg-white border-r border-[#E5DEC9] h-full"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#F3EFE4]">
              <span className="font-[var(--font-display)] text-sm font-semibold text-[#8F6B14]">
                IT LODHA Secret Santa
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation"
                className="rounded-md p-1.5 text-[#5B523F] hover:bg-[#F3EFE4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors ${
                      active
                        ? 'bg-[#F7EFD8] text-[#74550E]'
                        : 'text-[#5B523F] hover:bg-[#FAF8F2] hover:text-[#221D14]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-[#F3EFE4] p-4 space-y-3">
              <div className="text-xs text-[#72674F]">
                <div className="font-medium text-[#221D14]">Admin</div>
                <div className="truncate">{user.email}</div>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="w-full flex items-center justify-center gap-2 rounded-md border border-[#E5DEC9] px-3 py-2 text-xs font-medium text-[#221D14]"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-[#E5DEC9] bg-white px-4 sm:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open menu"
              className="lg:hidden rounded-md p-2 text-[#5B523F] hover:bg-[#F3EFE4]"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="hidden sm:inline text-[#72674F] truncate">IT LODHA</span>
              <span className="hidden sm:inline text-[#CFC5AA]" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-[#8F6B14] whitespace-nowrap">
                {tabHeading[tab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {tab === 'participants' ? (
              <button
                type="button"
                onClick={() => setAddModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#8F6B14] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#74550E] whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add participant</span>
              </button>
            ) : event ? (
              <button
                type="button"
                onClick={() => setLockModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#E5DEC9] bg-white px-3.5 py-2 text-xs font-medium text-[#221D14] transition-colors hover:bg-[#FAF8F2] whitespace-nowrap shrink-0"
              >
                {event.isLocked ? (
                  <>
                    <Unlock className="h-3.5 w-3.5" />
                    <span>Unlock event</span>
                  </>
                ) : (
                  <>
                    <Lock className="h-3.5 w-3.5" />
                    <span>Lock event</span>
                  </>
                )}
              </button>
            ) : null}
          </div>
        </header>

        {toast && (
          <div className="px-4 sm:px-8 pt-4">
            <div
              role="status"
              className={`rounded-md border px-4 py-2.5 text-sm flex items-center justify-between gap-4 ${
                toast.kind === 'ok'
                  ? 'border-[#DFC98A] bg-[#F7EFD8] text-[#74550E]'
                  : 'border-[#E9CACA] bg-[#FBF1F1] text-[#9B2C2C]'
              }`}
            >
              <span>{toast.text}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Dismiss notification"
                className="text-current opacity-70 hover:opacity-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-8 max-w-6xl w-full mx-auto space-y-6">
          {loading ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="h-24 rounded-lg border border-[#E5DEC9] bg-white animate-pulse"
                />
              ))}
            </div>
          ) : tab === 'overview' && event && stats ? (
            <>
              <ExchangeCountdown exchangeDate={event.exchangeDate} />

              {/* 4-column summary strip */}
              <section
                aria-label="Exchange counts"
                className="grid grid-cols-2 lg:grid-cols-4 gap-4"
              >
                <div className="rounded-lg border border-[#E5DEC9] bg-white p-5">
                  <div className="text-xs font-medium text-[#72674F]">Invited</div>
                  <div className="mt-2 font-mono text-2xl font-medium text-[#221D14] tabular-nums">
                    {stats.invitedCount}
                  </div>
                </div>
                <div className="rounded-lg border border-[#E5DEC9] bg-white p-5">
                  <div className="text-xs font-medium text-[#72674F]">Joined</div>
                  <div className="mt-2 font-mono text-2xl font-medium text-[#221D14] tabular-nums">
                    {stats.joinedCount}
                    <span className="ml-1.5 text-sm text-[#72674F]">
                      / {stats.invitedCount}
                    </span>
                  </div>
                </div>
                <div className="rounded-lg border border-[#E5DEC9] bg-white p-5">
                  <div className="text-xs font-medium text-[#72674F]">Wishlists submitted</div>
                  <div className="mt-2 font-mono text-2xl font-medium text-[#221D14] tabular-nums">
                    {stats.wishlistSubmittedCount}
                    <span className="ml-1.5 text-sm text-[#72674F]">
                      / {stats.invitedCount}
                    </span>
                  </div>
                </div>
                <div className="rounded-lg border border-[#E5DEC9] bg-white p-5">
                  <div className="text-xs font-medium text-[#72674F]">Draw status</div>
                  <div className="mt-2 text-base font-semibold text-[#8F6B14]">
                    {event.drawCompletedAt ? 'Draw completed' : 'Pending'}
                  </div>
                  <div className="mt-0.5 text-xs text-[#72674F] tabular-nums">
                    {event.drawCompletedAt
                      ? formatTimestamp(event.drawCompletedAt)
                      : 'Not run yet'}
                  </div>
                </div>
              </section>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Event settings form */}
                <form
                  onSubmit={handleSaveEvent}
                  className="lg:col-span-8 rounded-lg border border-[#E5DEC9] bg-white p-6 space-y-5"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#F3EFE4] pb-4">
                    <div>
                      <h2 className="text-base font-semibold text-[#8F6B14]">
                        Event details
                      </h2>
                      <p className="mt-0.5 text-xs text-[#72674F]">
                        {formatBudget(event.budgetMin, event.budgetMax, event.currency)} · Exchange{' '}
                        {formatShortDate(event.exchangeDate)} ·{' '}
                        {event.isLocked ? 'Event locked' : 'Editable'}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="sm:col-span-2">
                      <label htmlFor="ev-name" className="block text-sm font-medium text-[#221D14]">
                        Event name
                      </label>
                      <input
                        id="ev-name"
                        type="text"
                        required
                        value={eventDraft.name}
                        onChange={(e) => setEventDraft({ ...eventDraft, name: e.target.value })}
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2 text-sm text-[#221D14] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      />
                    </div>

                    <div>
                      <label htmlFor="ev-min" className="block text-sm font-medium text-[#221D14]">
                        Budget minimum
                      </label>
                      <input
                        id="ev-min"
                        type="number"
                        min={0}
                        required
                        value={eventDraft.budgetMin}
                        onChange={(e) =>
                          setEventDraft({ ...eventDraft, budgetMin: Number(e.target.value) })
                        }
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2 font-mono text-sm text-[#221D14] tabular-nums focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      />
                    </div>

                    <div>
                      <label htmlFor="ev-max" className="block text-sm font-medium text-[#221D14]">
                        Budget maximum
                      </label>
                      <input
                        id="ev-max"
                        type="number"
                        min={0}
                        required
                        value={eventDraft.budgetMax}
                        onChange={(e) =>
                          setEventDraft({ ...eventDraft, budgetMax: Number(e.target.value) })
                        }
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2 font-mono text-sm text-[#221D14] tabular-nums focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      />
                    </div>

                    <div>
                      <label htmlFor="ev-currency" className="block text-sm font-medium text-[#221D14]">
                        Currency
                      </label>
                      <select
                        id="ev-currency"
                        value={eventDraft.currency}
                        onChange={(e) =>
                          setEventDraft({ ...eventDraft, currency: e.target.value })
                        }
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2 text-sm text-[#221D14] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      >
                        {CURRENCIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="ev-deadline" className="block text-sm font-medium text-[#221D14]">
                        Wishlist deadline
                      </label>
                      <input
                        id="ev-deadline"
                        type="date"
                        required
                        value={eventDraft.wishlistDeadline}
                        onChange={(e) =>
                          setEventDraft({ ...eventDraft, wishlistDeadline: e.target.value })
                        }
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2 font-mono text-sm text-[#221D14] tabular-nums focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor="ev-date" className="block text-sm font-medium text-[#221D14]">
                        Gift exchange date
                      </label>
                      <input
                        id="ev-date"
                        type="date"
                        required
                        value={eventDraft.exchangeDate}
                        onChange={(e) =>
                          setEventDraft({ ...eventDraft, exchangeDate: e.target.value })
                        }
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2 font-mono text-sm text-[#221D14] tabular-nums focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor="ev-rules" className="block text-sm font-medium text-[#221D14]">
                        Participant guidelines
                      </label>
                      <textarea
                        id="ev-rules"
                        rows={4}
                        value={eventDraft.rules}
                        onChange={(e) => setEventDraft({ ...eventDraft, rules: e.target.value })}
                        placeholder="Drop-off location, wrapping instructions, receipt notes…"
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3.5 py-2 text-sm text-[#221D14] placeholder:text-[#968A70] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#F3EFE4] pt-4">
                    <div aria-live="polite" className="text-xs font-medium">
                      {eventSaveFeedback && (
                        <span
                          className={
                            eventSaveFeedback.kind === 'ok'
                              ? 'text-[#2B5240]'
                              : 'text-[#9B2C2C]'
                          }
                        >
                          {eventSaveFeedback.text}
                        </span>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={savingEvent}
                      className="rounded-md bg-[#8F6B14] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#74550E] disabled:opacity-50 whitespace-nowrap"
                    >
                      {savingEvent ? 'Saving…' : 'Save event details'}
                    </button>
                  </div>
                </form>

                {/* Quick copy shareable group chat messages */}
                <section className="lg:col-span-4 rounded-lg border border-[#E5DEC9] bg-white p-6 space-y-4">
                  <div className="border-b border-[#F3EFE4] pb-4">
                    <h2 className="text-base font-semibold text-[#8F6B14]">
                      Share in group chat
                    </h2>
                    <p className="mt-0.5 text-xs text-[#72674F]">
                      Copy ready-to-paste festive messages for WhatsApp, Teams, or Slack.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <button
                      type="button"
                      onClick={() => copyText('quick-wishlist', wishlistReminderText, 'Wishlist reminder copied.')}
                      className="w-full flex items-center justify-between gap-2 rounded-md border border-[#E5DEC9] bg-[#FCFBF7] px-3.5 py-2.5 text-sm font-medium text-[#221D14] transition-colors hover:border-[#DFC98A] hover:bg-[#F7EFD8]"
                    >
                      <span>Wishlist reminder</span>
                      {copiedId === 'quick-wishlist' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#2B5240]">
                          <Check className="h-3.5 w-3.5" />
                          Copied!
                        </span>
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-[#8F6B14]" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => copyText('quick-exchange', exchangeReminderText, 'Gift exchange reminder copied.')}
                      className="w-full flex items-center justify-between gap-2 rounded-md border border-[#E5DEC9] bg-[#FCFBF7] px-3.5 py-2.5 text-sm font-medium text-[#221D14] transition-colors hover:border-[#DFC98A] hover:bg-[#F7EFD8]"
                    >
                      <span>Gift exchange reminder</span>
                      {copiedId === 'quick-exchange' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#2B5240]">
                          <Check className="h-3.5 w-3.5" />
                          Copied!
                        </span>
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-[#8F6B14]" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => copyText('quick-draw', drawAnnouncementText, 'Draw announcement copied.')}
                      className="w-full flex items-center justify-between gap-2 rounded-md border border-[#E5DEC9] bg-[#FCFBF7] px-3.5 py-2.5 text-sm font-medium text-[#221D14] transition-colors hover:border-[#DFC98A] hover:bg-[#F7EFD8]"
                    >
                      <span>Draw announcement</span>
                      {copiedId === 'quick-draw' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#2B5240]">
                          <Check className="h-3.5 w-3.5" />
                          Copied!
                        </span>
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-[#8F6B14]" />
                      )}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setTab('messages')}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#8F6B14] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#74550E] whitespace-nowrap"
                  >
                    <MessageSquareText className="h-4 w-4" />
                    <span>Open invite links &amp; messages</span>
                  </button>

                  <p className="text-xs leading-relaxed text-[#72674F]">
                    Personal single-use invite links are ready to copy individually or all at once in the Messages tab.
                  </p>
                </section>
              </div>
            </>
          ) : tab === 'participants' ? (
            <section className="rounded-lg border border-[#E5DEC9] bg-white">
              <div className="flex flex-col gap-4 border-b border-[#F3EFE4] p-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-semibold text-[#8F6B14]">
                    Invited roster
                  </h2>
                  <p className="mt-0.5 text-xs text-[#72674F]">
                    {participants.length} total participants · Match assignments stay hidden from Admin
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setCsvResult(null);
                      setCsvModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#E5DEC9] bg-white px-3 py-2 text-xs font-medium text-[#221D14] transition-colors hover:bg-[#FAF8F2] whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    <span>Import CSV</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-3 border-b border-[#F3EFE4] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative w-full sm:max-w-xs">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#72674F]" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search name, email, department…"
                    className="w-full rounded-md border border-[#DDD4BC] bg-white pl-9 pr-3 py-1.5 text-sm text-[#221D14] placeholder:text-[#968A70] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                  />
                </div>

                <div className="flex items-center gap-1 rounded-md bg-[#F3EFE4] p-1 overflow-x-auto">
                  {(
                    [
                      ['all', 'All'],
                      ['joined', 'Joined'],
                      ['invited', 'Pending'],
                      ['wishlist', 'Wishlist ready'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setStatusFilter(val)}
                      className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        statusFilter === val
                          ? 'bg-white text-[#74550E] shadow-sm'
                          : 'text-[#5B523F] hover:text-[#221D14]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5DEC9] bg-[#FCFBF7] text-xs font-medium text-[#5B523F]">
                      <th className="px-5 py-3">Name</th>
                      <th className="px-4 py-3">Department</th>
                      <th className="px-4 py-3">Account</th>
                      <th className="px-4 py-3">Wishlist</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F3EFE4] text-sm">
                    {filteredParticipants.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-5 py-10 text-center text-sm text-[#72674F]">
                          No participants match your current filter.
                        </td>
                      </tr>
                    ) : (
                      filteredParticipants.map((p) => (
                        <tr key={p.id} className="hover:bg-[#FCFBF7] transition-colors">
                          <td className="px-5 py-3.5">
                            <div className="font-medium text-[#221D14]">{p.name}</div>
                            <div className="font-mono text-xs text-[#72674F]">{p.email}</div>
                          </td>
                          <td className="px-4 py-3.5 text-[#5B523F]">
                            {p.department || '—'}
                          </td>
                          <td className="px-4 py-3.5 text-xs font-medium">
                            {p.status === 'joined' ? (
                              <span className="text-[#2B5240]">Joined</span>
                            ) : (
                              <span className="text-[#8F6B14]">Invite pending</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-xs tabular-nums">
                            {p.hasWishlist ? (
                              <span className="text-[#221D14]">
                                Submitted · {p.wishlistCount} item{p.wishlistCount === 1 ? '' : 's'}
                              </span>
                            ) : (
                              <span className="text-[#72674F]">Not submitted</span>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-right">
                            <div className="inline-flex items-center gap-3">
                              {invitesByUserId.get(p.id)?.inviteUrl && (
                                <button
                                  type="button"
                                  onClick={() => handleCopyParticipantInvite(p)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#8F6B14] hover:underline whitespace-nowrap"
                                >
                                  {copiedId === `p-inv-${p.id}` ? (
                                    <>
                                      <Check className="h-3 w-3 text-[#2B5240]" />
                                      <span className="text-[#2B5240]">Copied!</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3 w-3" />
                                      <span>Copy invite</span>
                                    </>
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={regeneratingUserId === p.id}
                                onClick={() => handleRegenerateInvite(p.id, p.name)}
                                className="text-xs font-medium text-[#5B523F] hover:text-[#8F6B14] hover:underline disabled:opacity-40 whitespace-nowrap"
                              >
                                {regeneratingUserId === p.id ? 'Generating…' : 'New link'}
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(event?.isLocked)}
                                onClick={() => setRemoveTarget(p)}
                                className="text-xs font-medium text-[#9B2C2C] hover:underline disabled:opacity-40 whitespace-nowrap"
                              >
                                Remove
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          ) : tab === 'draw' && event && drawStatus ? (
            <div className="space-y-6 max-w-3xl">
              <section className="rounded-lg border border-[#E5DEC9] bg-white p-6 space-y-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between border-b border-[#F3EFE4] pb-5">
                  <div>
                    <h2 className="text-lg font-semibold text-[#8F6B14]">
                      {event.drawCompletedAt ? 'Draw completed' : 'Ready for the holiday draw'}
                    </h2>
                    <p className="mt-1 text-sm text-[#5B523F] tabular-nums">
                      {event.drawCompletedAt
                        ? `Completed on ${formatTimestamp(event.drawCompletedAt)}. Individual pairings are sealed inside the database and are never visible to Admin.`
                        : drawStatus.fixedPair
                          ? `${drawStatus.participantCount} participants total · Fixed pair locked · ${drawStatus.remainingCount} in the shuffled loop.`
                          : `${drawStatus.participantCount} participants ready · No fixed pair set (single loop, no mutual pairs).`}
                    </p>
                  </div>
                  <div className="shrink-0">
                    {event.drawCompletedAt ? (
                      <button
                        type="button"
                        disabled={event.isLocked || !drawStatus.feasible}
                        onClick={() => setDrawModalOpen(true)}
                        className="inline-flex items-center gap-2 rounded-md border border-[#9B2C2C] bg-white px-4 py-2 text-sm font-medium text-[#9B2C2C] transition-colors hover:bg-[#FBF1F1] disabled:opacity-40 whitespace-nowrap"
                      >
                        <RefreshCw className="h-4 w-4" />
                        <span>Redo draw</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={event.isLocked || !drawStatus.feasible}
                        onClick={() => setDrawModalOpen(true)}
                        className="inline-flex items-center gap-2 rounded-md bg-[#8F6B14] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#74550E] disabled:opacity-40 whitespace-nowrap"
                      >
                        <Shuffle className="h-4 w-4" />
                        <span>Run draw</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Fixed pair setting */}
                <div className="space-y-4 border-b border-[#F3EFE4] pb-5">
                  <div>
                    <div className="text-sm font-semibold text-[#221D14]">
                      Fixed pair
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#72674F]">
                      Optionally lock two different participants to each other (A gives to B
                      and B gives to A). Everyone else is shuffled randomly among themselves
                      in a single loop with no other mutual pairs. Clear both to shuffle
                      everyone in one loop with zero mutual pairs.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="fp-a" className="block text-xs font-medium text-[#5B523F]">
                        Participant A
                      </label>
                      <select
                        id="fp-a"
                        disabled={event.isLocked || savingFixedPair}
                        value={fixedPairA}
                        onChange={(e) => setFixedPairA(e.target.value)}
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3 py-2 text-sm text-[#221D14] disabled:bg-[#FAF8F2] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      >
                        <option value="">None selected</option>
                        {participants.map((p) => (
                          <option key={p.id} value={p.id} disabled={p.id === fixedPairB}>
                            {p.name}{p.department ? ` (${p.department})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="fp-b" className="block text-xs font-medium text-[#5B523F]">
                        Participant B
                      </label>
                      <select
                        id="fp-b"
                        disabled={event.isLocked || savingFixedPair}
                        value={fixedPairB}
                        onChange={(e) => setFixedPairB(e.target.value)}
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3 py-2 text-sm text-[#221D14] disabled:bg-[#FAF8F2] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      >
                        <option value="">None selected</option>
                        {participants.map((p) => (
                          <option key={p.id} value={p.id} disabled={p.id === fixedPairA}>
                            {p.name}{p.department ? ` (${p.department})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={
                        event.isLocked ||
                        savingFixedPair ||
                        !fixedPairA ||
                        !fixedPairB ||
                        fixedPairA === fixedPairB
                      }
                      onClick={handleSaveFixedPair}
                      className="rounded-md bg-[#8F6B14] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#74550E] disabled:opacity-40 whitespace-nowrap"
                    >
                      {savingFixedPair ? 'Saving…' : drawStatus.fixedPair ? 'Update fixed pair' : 'Save fixed pair'}
                    </button>
                    {(drawStatus.fixedPair || fixedPairA || fixedPairB) && (
                      <button
                        type="button"
                        disabled={event.isLocked || savingFixedPair}
                        onClick={handleClearFixedPair}
                        className="rounded-md border border-[#E5DEC9] bg-white px-3.5 py-2 text-xs font-medium text-[#221D14] transition-colors hover:bg-[#FAF8F2] disabled:opacity-40 whitespace-nowrap"
                      >
                        Clear fixed pair
                      </button>
                    )}
                    {drawStatus.fixedPair &&
                      (fixedPairA !== drawStatus.fixedPair.aId ||
                        fixedPairB !== drawStatus.fixedPair.bId) && (
                        <span className="text-xs text-[#8A5308]">
                          Unsaved changes — click &ldquo;Update fixed pair&rdquo; to save.
                        </span>
                      )}
                  </div>
                </div>

                {/* Draw rules summary */}
                <div className="space-y-2 text-sm text-[#5B523F]">
                  <div className="font-semibold text-[#221D14]">How IT LODHA matching works</div>
                  <ul className="list-disc pl-5 space-y-1.5 leading-relaxed">
                    <li>Nobody is ever assigned to themselves.</li>
                    <li>
                      If a <strong>Fixed pair</strong> is saved, A gives to B and B gives to A.
                      All remaining participants (at least 3) are shuffled into a single
                      one-directional loop with no cross-assignments and no other mutual pairs.
                    </li>
                    <li>
                      If no fixed pair is set, everyone (at least 3) is shuffled into one
                      single loop with zero mutual pairs.
                    </li>
                    <li>
                      Every draw re-randomizes using a cryptographically secure random source on the server.
                    </li>
                  </ul>
                </div>

                {/* Feasibility banner */}
                {!drawStatus.feasible ? (
                  <div
                    role="alert"
                    className="rounded-md border border-[#E9CACA] bg-[#FBF1F1] p-4 text-sm text-[#9B2C2C]"
                  >
                    <div className="font-semibold">Cannot run draw yet</div>
                    <p className="mt-1">{drawStatus.reason}</p>
                  </div>
                ) : (
                  <div className="rounded-md border border-[#DFC98A] bg-[#F7EFD8] p-4 text-sm text-[#74550E]">
                    {drawStatus.fixedPair ? (
                      <>
                        Pre-flight check passed: fixed pair locked and{' '}
                        <span className="font-mono tabular-nums">{drawStatus.remainingCount}</span>{' '}
                        remaining participant(s) ready for the shuffled loop.
                      </>
                    ) : (
                      <>
                        Pre-flight check passed:{' '}
                        <span className="font-mono tabular-nums">{drawStatus.participantCount}</span>{' '}
                        participants ready for a single one-directional loop (no mutual pairs).
                      </>
                    )}
                  </div>
                )}

                {event.isLocked && (
                  <div className="rounded-md border border-[#E5DEC9] bg-[#FAF8F2] p-3.5 text-sm text-[#5B523F] flex items-center gap-2.5">
                    <Lock className="h-4 w-4 shrink-0 text-[#5B523F]" />
                    <span>
                      The event is currently locked. Redoing the draw and changing settings
                      are disabled until you unlock it.
                    </span>
                  </div>
                )}

                <div className="flex items-start gap-2.5 border-t border-[#F3EFE4] pt-4 text-xs leading-relaxed text-[#72674F]">
                  <Shield className="mt-0.5 h-4 w-4 shrink-0 text-[#8F6B14]" />
                  <span>
                    Pairings are computed exclusively on the server and stored in an isolated
                    database table. Neither the Admin API nor the audit log ever exposes who
                    drew whom.
                  </span>
                </div>
              </section>
            </div>
          ) : tab === 'audit' ? (
            <section className="rounded-lg border border-[#E5DEC9] bg-white overflow-hidden">
              <div className="border-b border-[#F3EFE4] px-5 py-4">
                <h2 className="text-base font-semibold text-[#8F6B14]">
                  Activity &amp; audit log
                </h2>
                <p className="mt-0.5 text-xs text-[#72674F]">
                  Records Admin actions and participation events without revealing match assignments.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5DEC9] bg-[#FCFBF7] text-xs font-medium text-[#5B523F]">
                      <th className="px-5 py-3">Timestamp</th>
                      <th className="px-4 py-3">Actor</th>
                      <th className="px-4 py-3">Event</th>
                      <th className="px-5 py-3">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F3EFE4] text-sm">
                    {auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#FCFBF7]">
                        <td className="px-5 py-3 font-mono text-xs text-[#72674F] whitespace-nowrap tabular-nums">
                          {formatTimestamp(log.createdAt)}
                        </td>
                        <td className="px-4 py-3 font-medium text-[#221D14] whitespace-nowrap">
                          {log.actorName}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-[#5B523F] whitespace-nowrap">
                          {log.action.replace(/_/g, ' ')}
                        </td>
                        <td className="px-5 py-3 text-[#5B523F]">{log.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : tab === 'messages' && event ? (
            <div className="space-y-6">
              {/* Personal invite messages */}
              <section className="rounded-lg border border-[#E5DEC9] bg-white overflow-hidden">
                <div className="flex flex-col gap-4 border-b border-[#F3EFE4] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-base font-semibold text-[#8F6B14]">
                      Invite messages
                    </h2>
                    <p className="mt-0.5 text-xs text-[#72674F]">
                      Ready-to-paste invites for WhatsApp, Teams, or Slack. Each link is single-use and expires after 14 days.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {pendingMissingLinksCount > 0 && (
                      <button
                        type="button"
                        disabled={generatingAll}
                        onClick={handleGenerateMissingInvites}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#DFC98A] bg-[#FCFBF7] px-3 py-2 text-xs font-medium text-[#74550E] transition-colors hover:bg-[#F7EFD8] disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${generatingAll ? 'animate-spin' : ''}`} />
                        <span>
                          {generatingAll
                            ? 'Generating…'
                            : `Generate missing (${pendingMissingLinksCount})`}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={copyableVisibleInvites.length === 0}
                      onClick={handleCopyAllInvites}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#8F6B14] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#74550E] disabled:opacity-40 whitespace-nowrap"
                    >
                      {copiedId === 'copy-all-invites' ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy all ({copyableVisibleInvites.length})</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F3EFE4] bg-[#FCFBF7] px-5 py-3">
                  <div className="flex items-center gap-1 rounded-md bg-[#F3EFE4] p-1">
                    {(
                      [
                        ['pending', 'Pending invites'],
                        ['all', 'All participants'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setInviteFilter(val)}
                        className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                          inviteFilter === val
                            ? 'bg-white text-[#74550E] shadow-sm'
                            : 'text-[#5B523F] hover:text-[#221D14]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <span className="text-xs text-[#72674F]">
                    Tip: Paste individual messages in direct chats or use Copy all for one group message.
                  </span>
                </div>

                <div className="divide-y divide-[#F3EFE4]">
                  {visibleInvites.length === 0 ? (
                    <div className="px-5 py-10 text-center text-sm text-[#72674F]">
                      {inviteFilter === 'pending'
                        ? 'Everyone has already joined! Switch to "All participants" if you need to generate a fresh sign-in link for someone.'
                        : 'No participants yet. Add colleagues in the Participants tab.'}
                    </div>
                  ) : (
                    visibleInvites.map((item) => {
                      const msg = item.inviteUrl
                        ? buildPersonalInviteMessage({
                            name: item.name,
                            eventName: event.name,
                            inviteUrl: item.inviteUrl,
                            expiresAt: item.expiresAt,
                          })
                        : null;
                      const isCopied = copiedId === `inv-${item.userId}`;
                      const isRegenerating = regeneratingUserId === item.userId;

                      return (
                        <div
                          key={item.userId}
                          className="px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#72674F]">
                              <span className="text-sm font-medium text-[#221D14]">{item.name}</span>
                              {item.department && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{item.department}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              {item.status === 'joined' && !item.inviteUrl ? (
                                <span className="font-medium text-[#2B5240]">Joined</span>
                              ) : item.isExpired ? (
                                <span className="font-medium text-[#9B2C2C]">Link expired</span>
                              ) : item.inviteUrl ? (
                                <span className="font-medium text-[#8F6B14]">
                                  Active · expires {formatShortDate(item.expiresAt)}
                                </span>
                              ) : (
                                <span className="text-[#72674F]">No active link</span>
                              )}
                            </div>

                            {msg ? (
                              <div className="rounded-md border border-[#E5DEC9] bg-[#FAF8F2] px-3 py-2 text-xs leading-relaxed text-[#3A311F] break-all select-all">
                                {msg}
                              </div>
                            ) : (
                              <p className="text-xs text-[#72674F]">
                                {item.status === 'joined'
                                  ? 'Already set up. Regenerate a link only if they need a fresh one-time sign-in link.'
                                  : item.isExpired
                                    ? 'This single-use link has expired. Regenerate a fresh link below.'
                                    : 'No active invite link yet. Click Regenerate link to create one.'}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0 self-start">
                            {msg && (
                              <button
                                type="button"
                                onClick={() => copyText(`inv-${item.userId}`, msg)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-[#DFC98A] bg-[#F7EFD8] px-3 py-1.5 text-xs font-medium text-[#74550E] transition-colors hover:bg-[#EFE2BC] whitespace-nowrap"
                              >
                                {isCopied ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 text-[#2B5240]" />
                                    <span className="text-[#2B5240]">Copied!</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" />
                                    <span>Copy</span>
                                  </>
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isRegenerating}
                              onClick={() => handleRegenerateInvite(item.userId, item.name)}
                              className="inline-flex items-center gap-1.5 rounded-md border border-[#E5DEC9] bg-white px-3 py-1.5 text-xs font-medium text-[#221D14] transition-colors hover:bg-[#FAF8F2] disabled:opacity-50 whitespace-nowrap"
                            >
                              <RefreshCw className={`h-3.5 w-3.5 ${isRegenerating ? 'animate-spin' : ''}`} />
                              <span>{isRegenerating ? 'Generating…' : 'Regenerate'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>

              {/* Editable reminder messages */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <section className="rounded-lg border border-[#E5DEC9] bg-white p-6 space-y-4">
                  <div className="border-b border-[#F3EFE4] pb-3">
                    <h2 className="text-base font-semibold text-[#8F6B14]">
                      Wishlist reminder
                    </h2>
                    <p className="mt-0.5 text-xs text-[#72674F]">
                      Pre-filled with your event name, wishlist deadline, and budget. Edit before copying.
                    </p>
                  </div>

                  <textarea
                    rows={6}
                    aria-label="Wishlist reminder message"
                    value={wishlistReminderText}
                    onChange={(e) => setWishlistReminderText(e.target.value)}
                    className="block w-full rounded-md border border-[#DDD4BC] bg-[#FCFBF7] px-3.5 py-2.5 text-sm leading-relaxed text-[#221D14] focus:border-[#8F6B14] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setWishlistReminderText(buildWishlistReminderMessage(event, appBaseUrl))
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#E5DEC9] bg-white px-3 py-2 text-xs font-medium text-[#5B523F] hover:bg-[#FAF8F2] whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Reset</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText('msg-wishlist', wishlistReminderText)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#8F6B14] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#74550E] whitespace-nowrap"
                    >
                      {copiedId === 'msg-wishlist' ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy to clipboard</span>
                        </>
                      )}
                    </button>
                  </div>
                </section>

                <section className="rounded-lg border border-[#E5DEC9] bg-white p-6 space-y-4">
                  <div className="border-b border-[#F3EFE4] pb-3">
                    <h2 className="text-base font-semibold text-[#8F6B14]">
                      Gift exchange reminder
                    </h2>
                    <p className="mt-0.5 text-xs text-[#72674F]">
                      Pre-filled with your event name, exchange date, and budget. Edit before copying.
                    </p>
                  </div>

                  <textarea
                    rows={6}
                    aria-label="Gift exchange reminder message"
                    value={exchangeReminderText}
                    onChange={(e) => setExchangeReminderText(e.target.value)}
                    className="block w-full rounded-md border border-[#DDD4BC] bg-[#FCFBF7] px-3.5 py-2.5 text-sm leading-relaxed text-[#221D14] focus:border-[#8F6B14] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExchangeReminderText(buildExchangeReminderMessage(event, appBaseUrl))
                      }
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#E5DEC9] bg-white px-3 py-2 text-xs font-medium text-[#5B523F] hover:bg-[#FAF8F2] whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Reset</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText('msg-exchange', exchangeReminderText)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#8F6B14] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#74550E] whitespace-nowrap"
                    >
                      {copiedId === 'msg-exchange' ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy to clipboard</span>
                        </>
                      )}
                    </button>
                  </div>
                </section>
              </div>

              {/* Draw announcement */}
              <section className="rounded-lg border border-[#E5DEC9] bg-white p-6 space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#F3EFE4] pb-3">
                  <div>
                    <h2 className="text-base font-semibold text-[#8F6B14]">
                      Draw announcement
                    </h2>
                    <p className="mt-0.5 text-xs text-[#72674F]">
                      Share this &ldquo;Draw completed&rdquo; note with the whole group. It never reveals who got whom.
                    </p>
                  </div>
                  <span className="text-xs font-medium text-[#72674F]">
                    {event.drawCompletedAt
                      ? `Draw completed ${formatTimestamp(event.drawCompletedAt)}`
                      : 'Draft ready for after the draw'}
                  </span>
                </div>

                <textarea
                  rows={5}
                  aria-label="Draw completed announcement message"
                  value={drawAnnouncementText}
                  onChange={(e) => setDrawAnnouncementText(e.target.value)}
                  className="block w-full rounded-md border border-[#DDD4BC] bg-[#FCFBF7] px-3.5 py-2.5 text-sm leading-relaxed text-[#221D14] focus:border-[#8F6B14] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                />

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setDrawAnnouncementText(buildDrawAnnouncementMessage(event, appBaseUrl))
                    }
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#E5DEC9] bg-white px-3 py-2 text-xs font-medium text-[#5B523F] hover:bg-[#FAF8F2] whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText('msg-draw', drawAnnouncementText)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#8F6B14] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#74550E] whitespace-nowrap"
                  >
                    {copiedId === 'msg-draw' ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        <span>Copied!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy to clipboard</span>
                      </>
                    )}
                  </button>
                </div>
              </section>
            </div>
          ) : null}
        </main>
      </div>

      {/* Add participant modal */}
      {addModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#221D14]/45 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setAddModalOpen(false)}
        >
          <form
            onSubmit={handleAddParticipant}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-lg border border-[#E5DEC9] bg-white p-6 space-y-4 shadow-lg"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-[#8F6B14]">Add participant</h2>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                aria-label="Close"
                className="rounded p-1 text-[#72674F] hover:bg-[#F3EFE4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label htmlFor="np-name" className="block text-sm font-medium text-[#221D14]">
                Full name
              </label>
              <input
                id="np-name"
                type="text"
                required
                value={newParticipant.name}
                onChange={(e) => setNewParticipant({ ...newParticipant, name: e.target.value })}
                className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] px-3 py-2 text-sm focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
              />
            </div>
            <div>
              <label htmlFor="np-email" className="block text-sm font-medium text-[#221D14]">
                Work email
              </label>
              <input
                id="np-email"
                type="email"
                required
                value={newParticipant.email}
                onChange={(e) => setNewParticipant({ ...newParticipant, email: e.target.value })}
                className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] px-3 py-2 text-sm focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
              />
            </div>
            <div>
              <label htmlFor="np-dept" className="block text-sm font-medium text-[#221D14]">
                Department (optional)
              </label>
              <input
                id="np-dept"
                type="text"
                value={newParticipant.department}
                onChange={(e) =>
                  setNewParticipant({ ...newParticipant, department: e.target.value })
                }
                placeholder="e.g. Engineering"
                className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] px-3 py-2 text-sm focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
              />
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="rounded-md border border-[#E5DEC9] px-4 py-2 text-sm font-medium text-[#221D14] hover:bg-[#FAF8F2]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={addingParticipant}
                className="rounded-md bg-[#8F6B14] px-4 py-2 text-sm font-medium text-white hover:bg-[#74550E] disabled:opacity-50"
              >
                {addingParticipant ? 'Adding…' : 'Add & create link'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CSV Import Modal */}
      {csvModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#221D14]/45 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setCsvModalOpen(false)}
        >
          <form
            onSubmit={handleCsvImport}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-lg border border-[#E5DEC9] bg-white p-6 space-y-4 shadow-lg"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-[#8F6B14]">Import participants CSV</h2>
              <button
                type="button"
                onClick={() => setCsvModalOpen(false)}
                aria-label="Close"
                className="rounded p-1 text-[#72674F] hover:bg-[#F3EFE4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-[#5B523F]">
              Include columns <span className="font-mono">name,email,department</span> (department is optional).
              Duplicate emails already on the roster are skipped safely.
            </p>
            <div>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => handleCsvFileChange(e.target.files?.[0])}
                className="block w-full text-xs text-[#5B523F] file:mr-3 file:rounded-md file:border file:border-[#E5DEC9] file:bg-[#FAF8F2] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-[#221D14] hover:file:bg-[#F3EFE4]"
              />
            </div>
            <textarea
              rows={6}
              required
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={`name,email,department\nElena Rostova,elena@itlodha.example,Operations\nNoah Patel,noah@itlodha.example,Design`}
              className="block w-full rounded-md border border-[#DDD4BC] bg-white px-3 py-2 font-mono text-xs text-[#221D14] placeholder:text-[#968A70] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
            />
            {csvResult && (
              <div className="rounded-md border border-[#DFC98A] bg-[#F7EFD8] p-3 text-xs text-[#74550E] space-y-1">
                <div>
                  Added <strong>{csvResult.added}</strong> participant(s) · Skipped{' '}
                  <strong>{csvResult.skipped}</strong> duplicate(s).
                </div>
                {csvResult.errors.length > 0 && (
                  <ul className="list-disc pl-4 text-[#9B2C2C]">
                    {csvResult.errors.slice(0, 5).map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <div className="flex justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setCsvModalOpen(false)}
                className="rounded-md border border-[#E5DEC9] px-4 py-2 text-sm font-medium text-[#221D14] hover:bg-[#FAF8F2]"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={importingCsv}
                className="rounded-md bg-[#8F6B14] px-4 py-2 text-sm font-medium text-white hover:bg-[#74550E] disabled:opacity-50"
              >
                {importingCsv ? 'Importing…' : 'Import & create links'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Draw confirmation / Redo warning */}
      <ConfirmModal
        open={drawModalOpen}
        title={event?.drawCompletedAt ? 'Redo IT LODHA Secret Santa draw?' : 'Run IT LODHA Secret Santa draw?'}
        description={
          event?.drawCompletedAt
            ? 'Warning: Redoing the draw will permanently replace all existing match assignments and remove any prior anonymous Q&A messages. Only proceed if you want to regenerate every pairing from scratch.'
            : drawStatus?.fixedPair
              ? `Assignments will be generated privately on the server for ${drawStatus.participantCount} participants: the fixed pair will be locked to each other and the remaining ${drawStatus.remainingCount} participants will be shuffled in a single loop with no other mutual pairs. Admin will only see the completion timestamp—never who got whom.`
              : `Assignments will be generated privately on the server for ${drawStatus?.participantCount ?? 0} participants in one random loop with no mutual pairs. Admin will only see the completion timestamp—never who got whom.`
        }
        confirmLabel={event?.drawCompletedAt ? 'Yes, redo draw' : 'Run draw now'}
        variant={event?.drawCompletedAt ? 'danger' : 'default'}
        busy={runningDraw}
        onConfirm={handleRunDraw}
        onCancel={() => setDrawModalOpen(false)}
      />

      {/* Lock/unlock event modal */}
      <ConfirmModal
        open={lockModalOpen}
        title={event?.isLocked ? 'Unlock event?' : 'Lock event?'}
        description={
          event?.isLocked
            ? 'Unlocking allows removing participants, editing settings, and redoing the draw again.'
            : 'Locking prevents anyone from redoing the draw or removing participants until the event is unlocked.'
        }
        confirmLabel={event?.isLocked ? 'Unlock event' : 'Lock event'}
        busy={togglingLock}
        onConfirm={handleToggleEventLock}
        onCancel={() => setLockModalOpen(false)}
      />

      {/* Remove participant modal */}
      <ConfirmModal
        open={Boolean(removeTarget)}
        title={`Remove ${removeTarget?.name ?? 'participant'}?`}
        description={
          event?.drawCompletedAt
            ? 'Removing a participant after a draw clears the current draw assignments so nobody is left without a valid match. You will need to run the draw again.'
            : 'This will remove their account and wishlist items from the exchange.'
        }
        confirmLabel="Remove participant"
        variant="danger"
        busy={removingParticipant}
        onConfirm={handleConfirmRemoveParticipant}
        onCancel={() => setRemoveTarget(null)}
      />
    </div>
  );
}
