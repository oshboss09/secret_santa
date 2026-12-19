export type UserRole = 'admin' | 'participant';
export type UserStatus = 'invited' | 'joined' | 'deleted';
export type WishlistPriority = 'high' | 'medium' | 'low';

export interface AuthConfig {
  adminSetupRequired: boolean;
  seedAdminEmail: string;
  googleSsoEnabled: boolean;
  microsoftSsoEnabled: boolean;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  department: string;
  role: UserRole;
  status: UserStatus;
  avoidNotes: string;
}

export interface EventDetails {
  id: string;
  name: string;
  budgetMin: number;
  budgetMax: number;
  currency: string;
  exchangeDate: string;
  wishlistDeadline: string;
  rules: string;
  isLocked: boolean;
  drawCompletedAt: string | null;
  updatedAt: string;
}

export interface AdminDashboardStats {
  invitedCount: number;
  joinedCount: number;
  wishlistSubmittedCount: number;
}

export interface AdminParticipant {
  id: string;
  email: string;
  name: string;
  department: string;
  role: UserRole;
  status: UserStatus;
  invitedAt: string;
  joinedAt: string | null;
  wishlistCount: number;
  hasWishlist: boolean;
}

export interface DrawFeasibility {
  feasible: boolean;
  code?: string;
  reason?: string;
  participantCount: number;
  remainingCount: number;
  fixedPair: { aId: string; bId: string } | null;
  isLocked: boolean;
  drawCompletedAt: string | null;
}

export interface AuditLogEntry {
  id: string;
  actorName: string;
  action: string;
  summary: string;
  createdAt: string;
}

export interface AdminInviteItem {
  userId: string;
  name: string;
  email: string;
  department: string;
  status: UserStatus;
  inviteLinkPath: string | null;
  inviteUrl: string | null;
  expiresAt: string | null;
  isExpired: boolean;
}

export interface WishlistItem {
  id: string;
  title: string;
  url: string | null;
  notes: string;
  priority: WishlistPriority;
  createdAt: string;
  updatedAt: string;
}

export interface ParticipantMatch {
  hasDrawRun: boolean;
  recipient?: {
    name: string;
    department: string;
    avoidNotes: string;
    wishlist: WishlistItem[];
    status: UserStatus;
  };
}

export interface AnonymousMessage {
  id: string;
  senderRole: 'giver' | 'recipient';
  body: string;
  createdAt: string;
}

export interface ParticipantMessagesPayload {
  hasDrawRun: boolean;
  recipientName: string | null;
  toRecipient: AnonymousMessage[];
  hasIncomingSanta: boolean;
  fromMySanta: AnonymousMessage[];
}
