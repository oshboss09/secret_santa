import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ExternalLink,
  Gift,
  ListChecks,
  LogOut,
  Menu,
  MessageSquare,
  Pencil,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiFetch,
  ApiError,
  formatBudget,
  formatShortDate,
  formatTimestamp,
  safeHref,
} from '../lib/api.ts';
import type {
  EventDetails,
  ParticipantMatch,
  ParticipantMessagesPayload,
  SessionUser,
  WishlistItem,
  WishlistPriority,
} from '../types.ts';
import { ConfirmModal } from './ConfirmModal.tsx';
import { ExchangeCountdown } from './ExchangeCountdown.tsx';
import { MatchReveal } from './MatchReveal.tsx';

type ParticipantTab = 'overview' | 'wishlist' | 'messages' | 'privacy';

interface ParticipantPortalProps {
  user: SessionUser;
  event: EventDetails;
  onSignOut: () => void;
}

const PRIORITY_LABEL: Record<WishlistPriority, string> = {
  high: 'High priority',
  medium: 'Medium priority',
  low: 'Low priority',
};

export function ParticipantPortal({
  user,
  event,
  onSignOut,
}: ParticipantPortalProps) {
  const [tab, setTab] = useState<ParticipantTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [match, setMatch] = useState<ParticipantMatch | null>(null);
  const [matchRevealed, setMatchRevealed] = useState(false);
  const [wishlist, setWishlist] = useState<WishlistItem[]>([]);
  const [avoidNotes, setAvoidNotes] = useState(user.avoidNotes || '');
  const [savingAvoid, setSavingAvoid] = useState(false);
  const [messages, setMessages] = useState<ParticipantMessagesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [itemTitle, setItemTitle] = useState('');
  const [itemUrl, setItemUrl] = useState('');
  const [itemNotes, setItemNotes] = useState('');
  const [itemPriority, setItemPriority] = useState<WishlistPriority>('medium');
  const [savingItem, setSavingItem] = useState(false);

  const [questionDraft, setQuestionDraft] = useState('');
  const [replyDraft, setReplyDraft] = useState('');
  const [sendingQuestion, setSendingQuestion] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletingData, setDeletingData] = useState(false);

  const notify = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const loadAll = useCallback(async () => {
    try {
      const [matchRes, wishRes, msgRes] = await Promise.all([
        apiFetch<ParticipantMatch>('/api/participant/match'),
        apiFetch<{ avoidNotes: string; items: WishlistItem[] }>('/api/participant/wishlist'),
        apiFetch<ParticipantMessagesPayload>('/api/participant/messages'),
      ]);
      setMatch(matchRes);
      setWishlist(wishRes.items);
      setAvoidNotes(wishRes.avoidNotes);
      setMessages(msgRes);
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not load your exchange details.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  function resetItemForm() {
    setEditingId(null);
    setItemTitle('');
    setItemUrl('');
    setItemNotes('');
    setItemPriority('medium');
  }

  function startEditItem(item: WishlistItem) {
    setEditingId(item.id);
    setItemTitle(item.title);
    setItemUrl(item.url || '');
    setItemNotes(item.notes);
    setItemPriority(item.priority);
  }

  async function handleSaveItem(e: FormEvent) {
    e.preventDefault();
    setSavingItem(true);
    try {
      const payload = {
        title: itemTitle,
        url: itemUrl.trim() ? itemUrl.trim() : null,
        notes: itemNotes,
        priority: itemPriority,
      };
      if (editingId) {
        await apiFetch(`/api/participant/wishlist/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        notify('ok', 'Wishlist item updated.');
      } else {
        await apiFetch('/api/participant/wishlist', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        notify('ok', 'Added to your wishlist.');
      }
      resetItemForm();
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not save wishlist item.');
    } finally {
      setSavingItem(false);
    }
  }

  async function handleDeleteItem(id: string) {
    try {
      await apiFetch(`/api/participant/wishlist/${id}`, { method: 'DELETE' });
      if (editingId === id) resetItemForm();
      notify('ok', 'Item removed from your wishlist.');
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not remove item.');
    }
  }

  async function handleSaveAvoidNotes(e: FormEvent) {
    e.preventDefault();
    setSavingAvoid(true);
    try {
      await apiFetch('/api/participant/avoid-notes', {
        method: 'PUT',
        body: JSON.stringify({ avoidNotes }),
      });
      notify('ok', 'Preferences saved.');
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not save preferences.');
    } finally {
      setSavingAvoid(false);
    }
  }

  async function handleSendQuestion(e: FormEvent) {
    e.preventDefault();
    if (!questionDraft.trim()) return;
    setSendingQuestion(true);
    try {
      await apiFetch('/api/participant/messages/to-recipient', {
        method: 'POST',
        body: JSON.stringify({ body: questionDraft }),
      });
      setQuestionDraft('');
      notify('ok', 'Anonymous question sent.');
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not send message.');
    } finally {
      setSendingQuestion(false);
    }
  }

  async function handleSendReply(e: FormEvent) {
    e.preventDefault();
    if (!replyDraft.trim()) return;
    setSendingReply(true);
    try {
      await apiFetch('/api/participant/messages/reply', {
        method: 'POST',
        body: JSON.stringify({ body: replyDraft }),
      });
      setReplyDraft('');
      notify('ok', 'Reply sent to your Secret Santa.');
      await loadAll();
    } catch (err) {
      notify('err', err instanceof ApiError ? err.message : 'Could not send reply.');
    } finally {
      setSendingReply(false);
    }
  }

  async function handleDeleteMyData() {
    setDeletingData(true);
    try {
      await apiFetch('/api/participant/me', { method: 'DELETE' });
      setDeleteModalOpen(false);
      onSignOut();
    } catch (err) {
      setDeleteModalOpen(false);
      notify('err', err instanceof ApiError ? err.message : 'Could not delete your data.');
    } finally {
      setDeletingData(false);
    }
  }

  const navItems: Array<{ id: ParticipantTab; label: string; icon: typeof Gift }> = [
    { id: 'overview', label: 'My match', icon: Gift },
    { id: 'wishlist', label: 'My wishlist', icon: ListChecks },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    { id: 'privacy', label: 'Privacy & data', icon: ShieldCheck },
  ];

  const tabTitle: Record<ParticipantTab, string> = {
    overview: 'Your exchange',
    wishlist: 'My wishlist',
    messages: 'Anonymous messages',
    privacy: 'Privacy & data',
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

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Participant navigation">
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
            <div className="truncate text-sm font-medium text-[#221D14]">{user.name}</div>
            <div className="truncate text-xs text-[#72674F]">
              {user.department ? `${user.department} · ` : ''}IT LODHA
            </div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full flex items-center justify-center gap-2 rounded-md border border-[#E5DEC9] bg-white px-3 py-2 text-xs font-medium text-[#221D14] transition-colors hover:bg-[#FAF8F2]"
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
                    className={`w-full flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium ${
                      active
                        ? 'bg-[#F7EFD8] text-[#74550E]'
                        : 'text-[#5B523F] hover:bg-[#FAF8F2]'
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
                <div className="font-medium text-[#221D14]">{user.name}</div>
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

      {/* Main area */}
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
                {tabTitle[tab]}
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setTab('wishlist')}
            className="rounded-md bg-[#8F6B14] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#74550E] whitespace-nowrap shrink-0"
          >
            Edit my wishlist
          </button>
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

        <main className="flex-1 p-4 sm:p-8 max-w-5xl w-full mx-auto space-y-6">
          {loading ? (
            <div className="h-48 rounded-lg border border-[#E5DEC9] bg-white animate-pulse" />
          ) : tab === 'overview' ? (
            <>
              <ExchangeCountdown exchangeDate={event.exchangeDate} />

              {/* Event summary strip */}
              <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-lg border border-[#E5DEC9] bg-white p-5">
                  <div className="text-xs font-medium text-[#72674F]">Budget range</div>
                  <div className="mt-1.5 font-mono text-lg font-medium text-[#221D14] tabular-nums">
                    {formatBudget(event.budgetMin, event.budgetMax, event.currency)}
                  </div>
                </div>
                <div className="rounded-lg border border-[#E5DEC9] bg-white p-5">
                  <div className="text-xs font-medium text-[#72674F]">Wishlist deadline</div>
                  <div className="mt-1.5 font-mono text-lg font-medium text-[#221D14] tabular-nums">
                    {formatShortDate(event.wishlistDeadline)}
                  </div>
                </div>
                <div className="rounded-lg border border-[#E5DEC9] bg-white p-5">
                  <div className="text-xs font-medium text-[#72674F]">Gift exchange date</div>
                  <div className="mt-1.5 font-mono text-lg font-medium text-[#221D14] tabular-nums">
                    {formatShortDate(event.exchangeDate)}
                  </div>
                </div>
              </section>

              {/* Match card with gift-box unwrap animation */}
              <section className="rounded-lg border border-[#E5DEC9] bg-white p-6 sm:p-8 space-y-6">
                {!match?.hasDrawRun || !match.recipient ? (
                  <div className="space-y-2 py-4">
                    <h2 className="text-xl font-semibold text-[#8F6B14]">
                      The draw hasn&apos;t happened yet.
                    </h2>
                    <p className="text-sm leading-relaxed text-[#5B523F] max-w-xl">
                      Hang tight, {user.name.split(' ')[0]}! Once Admin kicks off the
                      IT LODHA Secret Santa draw, you&apos;ll be able to unwrap your match
                      right here. In the meantime, add a few festive ideas to your wishlist
                      before{' '}
                      <span className="font-mono tabular-nums">
                        {formatShortDate(event.wishlistDeadline)}
                      </span>
                      .
                    </p>
                  </div>
                ) : !matchRevealed ? (
                  <MatchReveal onRevealed={() => setMatchRevealed(true)} />
                ) : (
                  <div className="space-y-6 animate-match-reveal">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-[#F3EFE4] pb-5">
                      <div>
                        <div className="text-xs font-medium text-[#72674F]">
                          Your Secret Santa match
                        </div>
                        <h2 className="mt-1 text-2xl font-semibold text-[#8F6B14]">
                          {match.recipient.name}
                        </h2>
                        <div className="mt-1 text-xs text-[#5B523F]">
                          {match.recipient.department || 'IT LODHA colleague'} · Budget reminder:{' '}
                          <span className="font-mono tabular-nums">
                            {formatBudget(event.budgetMin, event.budgetMax, event.currency)}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab('messages')}
                        className="inline-flex items-center gap-1.5 rounded-md border border-[#E5DEC9] bg-white px-3.5 py-2 text-xs font-medium text-[#221D14] hover:bg-[#FAF8F2] whitespace-nowrap self-start sm:self-auto"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        <span>Ask an anonymous question</span>
                      </button>
                    </div>

                    {match.recipient.avoidNotes && (
                      <div className="rounded-md bg-[#FDF6E8] border border-[#F0DFBE] p-4 space-y-1">
                        <div className="text-xs font-semibold text-[#8A5308]">
                          Things they&apos;d rather not receive
                        </div>
                        <p className="text-sm text-[#5C3A0B]">{match.recipient.avoidNotes}</p>
                      </div>
                    )}

                    <div className="space-y-3">
                      <h3 className="text-sm font-semibold text-[#221D14]">
                        Their wishlist ({match.recipient.wishlist.length})
                      </h3>
                      {match.recipient.wishlist.length === 0 ? (
                        <p className="text-sm text-[#72674F] py-3">
                          {match.recipient.name} hasn&apos;t added any wishlist items yet. Feel
                          free to send them a cheerful anonymous question from the Messages tab!
                        </p>
                      ) : (
                        <div className="divide-y divide-[#F3EFE4] border-t border-[#F3EFE4]">
                          {match.recipient.wishlist.map((item) => {
                            const href = safeHref(item.url);
                            return (
                              <div key={item.id} className="py-4 flex flex-col gap-1.5">
                                <div className="flex flex-wrap items-baseline justify-between gap-2">
                                  <div className="font-medium text-[#221D14]">{item.title}</div>
                                  <span
                                    className={`text-xs font-medium ${
                                      item.priority === 'high'
                                        ? 'text-[#8F6B14]'
                                        : 'text-[#72674F]'
                                    }`}
                                  >
                                    {PRIORITY_LABEL[item.priority]}
                                  </span>
                                </div>
                                {item.notes && (
                                  <p className="text-sm text-[#5B523F]">{item.notes}</p>
                                )}
                                {href && (
                                  <a
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-xs font-medium text-[#8F6B14] hover:underline w-fit mt-0.5"
                                  >
                                    <span>View link</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </section>

              {event.rules && (
                <section className="rounded-lg border border-[#E5DEC9] bg-white p-6 space-y-2">
                  <h2 className="text-sm font-semibold text-[#8F6B14]">Event guidelines</h2>
                  <p className="text-sm leading-relaxed text-[#5B523F] whitespace-pre-line max-w-3xl">
                    {event.rules}
                  </p>
                </section>
              )}
            </>
          ) : tab === 'wishlist' ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 space-y-6">
                <form
                  onSubmit={handleSaveItem}
                  className="rounded-lg border border-[#E5DEC9] bg-white p-6 space-y-4"
                >
                  <div className="flex items-center justify-between border-b border-[#F3EFE4] pb-3">
                    <h2 className="text-base font-semibold text-[#8F6B14]">
                      {editingId ? 'Edit wishlist item' : 'Add wishlist item'}
                    </h2>
                    {editingId && (
                      <button
                        type="button"
                        onClick={resetItemForm}
                        className="text-xs font-medium text-[#72674F] hover:text-[#221D14]"
                      >
                        Cancel edit
                      </button>
                    )}
                  </div>

                  <div>
                    <label htmlFor="wl-title" className="block text-sm font-medium text-[#221D14]">
                      Item title
                    </label>
                    <input
                      id="wl-title"
                      type="text"
                      required
                      value={itemTitle}
                      onChange={(e) => setItemTitle(e.target.value)}
                      placeholder="e.g. Ceramic pour-over coffee dripper"
                      className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3 py-2 text-sm focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="wl-url" className="block text-sm font-medium text-[#221D14]">
                        Optional link
                      </label>
                      <input
                        id="wl-url"
                        type="url"
                        value={itemUrl}
                        onChange={(e) => setItemUrl(e.target.value)}
                        placeholder="https://…"
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3 py-2 text-sm focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="wl-priority" className="block text-sm font-medium text-[#221D14]">
                        Priority
                      </label>
                      <select
                        id="wl-priority"
                        value={itemPriority}
                        onChange={(e) => setItemPriority(e.target.value as WishlistPriority)}
                        className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3 py-2 text-sm focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                      >
                        <option value="high">High priority</option>
                        <option value="medium">Medium priority</option>
                        <option value="low">Low priority</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="wl-notes" className="block text-sm font-medium text-[#221D14]">
                      Notes (size, colour, preference)
                    </label>
                    <textarea
                      id="wl-notes"
                      rows={3}
                      value={itemNotes}
                      onChange={(e) => setItemNotes(e.target.value)}
                      placeholder="Size M, warm gold or neutral tones preferred…"
                      className="mt-1.5 block w-full rounded-md border border-[#DDD4BC] bg-white px-3 py-2 text-sm focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingItem}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#8F6B14] px-4 py-2 text-sm font-medium text-white hover:bg-[#74550E] disabled:opacity-50"
                    >
                      <Plus className="h-4 w-4" />
                      <span>{savingItem ? 'Saving…' : editingId ? 'Save changes' : 'Add item'}</span>
                    </button>
                  </div>
                </form>

                <section className="rounded-lg border border-[#E5DEC9] bg-white overflow-hidden">
                  <div className="border-b border-[#F3EFE4] px-5 py-4">
                    <h2 className="text-base font-semibold text-[#8F6B14]">
                      Saved items ({wishlist.length})
                    </h2>
                  </div>
                  <div className="divide-y divide-[#F3EFE4]">
                    {wishlist.length === 0 ? (
                      <div className="px-5 py-10 text-center text-sm text-[#72674F]">
                        No items added yet. Share a couple of ideas within{' '}
                        {formatBudget(event.budgetMin, event.budgetMax, event.currency)}.
                      </div>
                    ) : (
                      wishlist.map((item) => {
                        const href = safeHref(item.url);
                        return (
                          <div key={item.id} className="px-5 py-4 space-y-1.5">
                            <div className="flex items-start justify-between gap-4">
                              <div>
                                <div className="font-medium text-[#221D14]">{item.title}</div>
                                <div className="mt-0.5 text-xs text-[#72674F]">
                                  {PRIORITY_LABEL[item.priority]}
                                </div>
                              </div>
                              <div className="inline-flex items-center gap-3 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => startEditItem(item)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#8F6B14] hover:underline"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteItem(item.id)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#9B2C2C] hover:underline"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </div>
                            {item.notes && <p className="text-sm text-[#5B523F]">{item.notes}</p>}
                            {href && (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#8F6B14] hover:underline"
                              >
                                <span>Open link</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </section>
              </div>

              <form
                onSubmit={handleSaveAvoidNotes}
                className="lg:col-span-5 rounded-lg border border-[#E5DEC9] bg-white p-6 space-y-4"
              >
                <div className="border-b border-[#F3EFE4] pb-3">
                  <h2 className="text-base font-semibold text-[#8F6B14]">
                    Things I&apos;d rather not receive
                  </h2>
                  <p className="mt-0.5 text-xs text-[#72674F]">
                    Allergies, dietary restrictions, scents, or items you already own.
                  </p>
                </div>
                <textarea
                  rows={5}
                  value={avoidNotes}
                  onChange={(e) => setAvoidNotes(e.target.value)}
                  placeholder="For example: No tree nuts, no strongly scented candles, no coffee mugs."
                  className="block w-full rounded-md border border-[#DDD4BC] bg-white px-3 py-2 text-sm focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                />
                <button
                  type="submit"
                  disabled={savingAvoid}
                  className="w-full rounded-md border border-[#8F6B14] bg-white px-4 py-2 text-sm font-medium text-[#8F6B14] hover:bg-[#F7EFD8] disabled:opacity-50"
                >
                  {savingAvoid ? 'Saving…' : 'Save preferences'}
                </button>
              </form>
            </div>
          ) : tab === 'messages' ? (
            !messages?.hasDrawRun ? (
              <section className="rounded-lg border border-[#E5DEC9] bg-white p-8 space-y-2">
                <h2 className="text-lg font-semibold text-[#8F6B14]">
                  Anonymous messaging opens after the draw
                </h2>
                <p className="text-sm text-[#5B523F]">
                  Once IT LODHA assignments are sealed, you can send anonymous questions
                  to your recipient and reply to questions from your own Secret Santa here.
                </p>
              </section>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                <section className="rounded-lg border border-[#E5DEC9] bg-white flex flex-col">
                  <div className="border-b border-[#F3EFE4] p-5">
                    <h2 className="text-base font-semibold text-[#8F6B14]">
                      Ask {messages.recipientName || 'your recipient'}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#72674F]">
                      Your identity is hidden. They will only see &ldquo;Your Secret Santa&rdquo;.
                    </p>
                  </div>
                  <div className="p-5 space-y-3 min-h-[200px] max-h-96 overflow-y-auto">
                    {messages.toRecipient.length === 0 ? (
                      <p className="text-sm text-[#72674F]">
                        No messages yet. Ask about sizing, allergies, or holiday favorites!
                      </p>
                    ) : (
                      messages.toRecipient.map((m) => (
                        <div
                          key={m.id}
                          className={`rounded-md p-3 text-sm ${
                            m.senderRole === 'giver'
                              ? 'bg-[#F7EFD8] text-[#221D14] ml-6'
                              : 'bg-[#FAF8F2] text-[#221D14] mr-6'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs text-[#72674F] mb-1">
                            <span className="font-medium text-[#221D14]">
                              {m.senderRole === 'giver'
                                ? 'You (anonymous)'
                                : messages.recipientName || 'Recipient'}
                            </span>
                            <span className="font-mono tabular-nums">
                              {formatTimestamp(m.createdAt)}
                            </span>
                          </div>
                          <p className="whitespace-pre-line">{m.body}</p>
                        </div>
                      ))
                    )}
                  </div>
                  <form
                    onSubmit={handleSendQuestion}
                    className="border-t border-[#F3EFE4] p-4 flex gap-2"
                  >
                    <input
                      type="text"
                      value={questionDraft}
                      onChange={(e) => setQuestionDraft(e.target.value)}
                      placeholder="e.g. What's your favorite treat?"
                      className="flex-1 rounded-md border border-[#DDD4BC] bg-white px-3 py-2 text-sm focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                    />
                    <button
                      type="submit"
                      disabled={sendingQuestion || !questionDraft.trim()}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#8F6B14] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#74550E] disabled:opacity-40 whitespace-nowrap shrink-0"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Send</span>
                    </button>
                  </form>
                </section>

                <section className="rounded-lg border border-[#E5DEC9] bg-white flex flex-col">
                  <div className="border-b border-[#F3EFE4] p-5">
                    <h2 className="text-base font-semibold text-[#8F6B14]">
                      From your Secret Santa
                    </h2>
                    <p className="mt-0.5 text-xs text-[#72674F]">
                      Reply here without ever learning who asked the question.
                    </p>
                  </div>
                  <div className="p-5 space-y-3 min-h-[200px] max-h-96 overflow-y-auto">
                    {messages.fromMySanta.length === 0 ? (
                      <p className="text-sm text-[#72674F]">
                        No questions from your Secret Santa yet.
                      </p>
                    ) : (
                      messages.fromMySanta.map((m) => (
                        <div
                          key={m.id}
                          className={`rounded-md p-3 text-sm ${
                            m.senderRole === 'recipient'
                              ? 'bg-[#F7EFD8] text-[#221D14] ml-6'
                              : 'bg-[#FAF8F2] text-[#221D14] mr-6'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs text-[#72674F] mb-1">
                            <span className="font-medium text-[#221D14]">
                              {m.senderRole === 'recipient' ? 'You' : 'Your Secret Santa'}
                            </span>
                            <span className="font-mono tabular-nums">
                              {formatTimestamp(m.createdAt)}
                            </span>
                          </div>
                          <p className="whitespace-pre-line">{m.body}</p>
                        </div>
                      ))
                    )}
                  </div>
                  <form
                    onSubmit={handleSendReply}
                    className="border-t border-[#F3EFE4] p-4 flex gap-2"
                  >
                    <input
                      type="text"
                      value={replyDraft}
                      onChange={(e) => setReplyDraft(e.target.value)}
                      disabled={messages.fromMySanta.length === 0}
                      placeholder={
                        messages.fromMySanta.length === 0
                          ? 'Replies unlock when a question arrives'
                          : 'Write your reply…'
                      }
                      className="flex-1 rounded-md border border-[#DDD4BC] bg-white px-3 py-2 text-sm disabled:bg-[#FAF8F2] focus:border-[#8F6B14] focus:outline-none focus:ring-2 focus:ring-[#8F6B14]/20"
                    />
                    <button
                      type="submit"
                      disabled={
                        sendingReply ||
                        messages.fromMySanta.length === 0 ||
                        !replyDraft.trim()
                      }
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#8F6B14] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#74550E] disabled:opacity-40 whitespace-nowrap shrink-0"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Reply</span>
                    </button>
                  </form>
                </section>
              </div>
            )
          ) : (
            <section className="rounded-lg border border-[#E5DEC9] bg-white p-6 sm:p-8 max-w-2xl space-y-6">
              <div className="space-y-2 border-b border-[#F3EFE4] pb-5">
                <h2 className="text-lg font-semibold text-[#8F6B14]">Privacy notice</h2>
                <p className="text-sm leading-relaxed text-[#5B523F]">
                  IT LODHA Secret Santa collects only your name, work email, optional
                  department, and wishlist preferences so you can join the holiday exchange.
                </p>
                <p className="text-sm leading-relaxed text-[#5B523F]">
                  Pairings are computed exclusively on the server and stored in an isolated
                  table. Admin cannot view who is assigned to whom, and you can only see your
                  assigned recipient&apos;s wishlist—never who drew you. Anonymous questions
                  hide your identity in both directions.
                </p>
              </div>

              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-[#221D14]">Delete my data</h3>
                <p className="text-sm text-[#5B523F]">
                  After the gift exchange concludes, you may permanently remove your account,
                  wishlist items, preference notes, and message contents. Your email address
                  is replaced with an anonymized placeholder.
                </p>
                <button
                  type="button"
                  onClick={() => setDeleteModalOpen(true)}
                  className="inline-flex items-center gap-2 rounded-md border border-[#9B2C2C] bg-white px-4 py-2 text-sm font-medium text-[#9B2C2C] hover:bg-[#FBF1F1]"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>Delete my data</span>
                </button>
              </div>
            </section>
          )}
        </main>
      </div>

      <ConfirmModal
        open={deleteModalOpen}
        title="Permanently delete your data?"
        description="This removes your name, email, department, password, wishlist items, and message text, and signs you out immediately. This action cannot be undone."
        confirmLabel="Delete my data"
        variant="danger"
        busy={deletingData}
        onConfirm={handleDeleteMyData}
        onCancel={() => setDeleteModalOpen(false)}
      />
    </div>
  );
}
