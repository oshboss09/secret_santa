import { formatBudget, formatShortDate, formatTimestamp } from './api.ts';

export interface MessageEventInfo {
  name: string;
  budgetMin: number;
  budgetMax: number;
  currency: string;
  exchangeDate: string;
  wishlistDeadline: string;
  drawCompletedAt: string | null;
}

export function buildPersonalInviteMessage(params: {
  name: string;
  eventName: string;
  inviteUrl: string;
  expiresAt?: string | null;
}): string {
  const expiryClause = params.expiresAt
    ? ` (single-use link, expires ${formatShortDate(params.expiresAt)})`
    : ' (single-use link)';
  return `Hi ${params.name}, you're invited to ${params.eventName}! Set up your account and add your wishlist here: ${params.inviteUrl}${expiryClause}`;
}

export function buildAllInvitesMessage(params: {
  eventName: string;
  appUrl: string;
  items: Array<{ name: string; inviteUrl: string }>;
}): string {
  const lines = params.items.map((item) => `• ${item.name}: ${item.inviteUrl}`);
  return [
    `Season's greetings, IT LODHA! You're invited to ${params.eventName}.`,
    `Please use your own personal single-use link below to set up your account and share your wishlist:`,
    '',
    ...lines,
    '',
    `Each link works once and expires in 14 days. Once joined, sign in anytime at ${params.appUrl}`,
  ].join('\n');
}

export function buildWishlistReminderMessage(event: MessageEventInfo, appUrl: string): string {
  const budget = formatBudget(event.budgetMin, event.budgetMax, event.currency);
  const deadline = formatShortDate(event.wishlistDeadline);
  return [
    `Friendly holiday nudge for ${event.name}!`,
    `Please add your gift wishes by ${deadline} so your Secret Santa has great ideas to pick from.`,
    `Budget: ${budget}`,
    `Sign in here: ${appUrl}`,
    `— Admin · IT LODHA`,
  ].join('\n');
}

export function buildExchangeReminderMessage(event: MessageEventInfo, appUrl: string): string {
  const budget = formatBudget(event.budgetMin, event.budgetMax, event.currency);
  const exchangeDate = formatShortDate(event.exchangeDate);
  return [
    `It's almost gift time for ${event.name}!`,
    `Our gift exchange is on ${exchangeDate}. Remember to wrap your gift, label it with only your recipient's name, and keep it within ${budget}.`,
    `Check your match & wishlist anytime: ${appUrl}`,
    `— Admin · IT LODHA`,
  ].join('\n');
}

export function buildDrawAnnouncementMessage(event: MessageEventInfo, appUrl: string): string {
  const budget = formatBudget(event.budgetMin, event.budgetMax, event.currency);
  const exchangeDate = formatShortDate(event.exchangeDate);
  const completedLine = event.drawCompletedAt
    ? `Draw completed on ${formatTimestamp(event.drawCompletedAt)}.`
    : `The Secret Santa draw is officially complete!`;
  return [
    `The IT LODHA Secret Santa draw is complete!`,
    `${completedLine}`,
    `Sign in to unwrap your secret match and browse their wishlist (keep it a surprise!): ${appUrl}`,
    `Budget: ${budget} · Gift exchange: ${exchangeDate}`,
    `— Admin · IT LODHA`,
  ].join('\n');
}
