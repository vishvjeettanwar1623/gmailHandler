export type AccountColor =
  | 'blue' | 'green' | 'purple' | 'orange'
  | 'pink' | 'teal' | 'red' | 'yellow' | 'indigo' | 'cyan';

export interface Account {
  id: string;                    // Unique ID generated on add
  email: string;                 // Gmail address
  displayName: string;           // Name from Google profile
  avatarUrl?: string;            // Profile picture URL
  color: AccountColor;           // Assigned accent color
  isPrimary: boolean;            // True for the first account added
  addedAt: number;               // Unix timestamp
  lastSyncedAt?: number;         // Unix timestamp of last successful sync
  healthStatus: 'ok' | 'warning' | 'error';
  healthMessage?: string;        // Human-readable error if healthStatus !== 'ok'
}

export interface Email {
  id: string;                    // Gmail message ID
  threadId: string;
  accountId: string;             // Which Account this belongs to
  from: EmailAddress;
  to: EmailAddress[];
  cc?: EmailAddress[];
  subject: string;
  snippet: string;               // Short preview text
  bodyHtml?: string;             // Full body, loaded on demand
  bodyText?: string;
  isRead: boolean;
  isStarred: boolean;
  labels: string[];              // Gmail label IDs
  category: EmailCategory;
  receivedAt: number;            // Unix timestamp
  snoozedUntil?: number;         // Unix timestamp if snoozed
}

export interface EmailAddress {
  name?: string;
  email: string;
}

export type EmailCategory = 'primary' | 'promotions' | 'updates' | 'social' | 'other';

export interface NotificationRule {
  accountId: string;
  enabled: boolean;              // Master toggle for this account
  vipOnly: boolean;              // Only notify for VIP senders if true
  vipSenders: string[];          // List of email addresses marked as VIP
  quietHoursEnabled: boolean;
  quietHoursStart: string;       // "HH:MM" format e.g. "22:00"
  quietHoursEnd: string;         // "HH:MM" format e.g. "08:00"
  allowedCategories: EmailCategory[];  // Which categories can trigger notifications
}

export interface SnoozedEmail {
  emailId: string;
  accountId: string;
  snoozedUntil: number;          // Unix timestamp
  snoozedAt: number;
}

export interface SyncStatus {
  accountId: string;
  isSyncing: boolean;
  lastAttemptAt?: number;
  lastSuccessAt?: number;
  error?: string;
}

export interface AppSettings {
  theme: 'dark' | 'light';
  defaultAccount?: string;       // accountId of default sending account
  composeShortcut: string;       // e.g. "CmdOrCtrl+N"
  pollIntervalSeconds: number;   // Default poll interval
}

export interface AiSettings {
  accountId: string;
  aiFilterEnabled: boolean;
  aiDraftEnabled: boolean;
  model: string;
}

export interface ScheduledEmail {
  id: string;
  accountId: string;
  toAddresses: string[];
  ccAddresses: string[];
  subject: string;
  bodyHtml: string;
  sendAt: number;
  createdAt: number;
  status: 'pending' | 'sent' | 'failed';
}

