// gmail.ts
// Frontend Gmail helper. Calls Tauri commands, returns typed objects.

import { invoke } from '@tauri-apps/api/core';
import { Email, EmailCategory } from '../types';

function mapPayloadToEmail(p: Record<string, unknown>): Email {
  return {
    id: p.id as string,
    threadId: p.thread_id as string,
    accountId: p.account_id as string,
    from: {
      name: p.from_name as string | undefined,
      email: p.from_email as string,
    },
    to: [],
    subject: p.subject as string,
    snippet: p.snippet as string,
    bodyHtml: p.body_html as string | undefined,
    bodyText: p.body_text as string | undefined,
    isRead: Boolean(p.is_read),
    isStarred: Boolean(p.is_starred),
    labels: JSON.parse((p.labels as string) || '[]'),
    category: p.category as EmailCategory,
    receivedAt: p.received_at as number,
    snoozedUntil: p.snoozed_until as number | undefined,
  };
}

export async function fetchEmails(
  accountId: string | null,
  category: EmailCategory | null,
  limit = 50,
  offset = 0
): Promise<Email[]> {
  const payloads = await invoke<Record<string, unknown>[]>('fetch_emails', {
    accountId,
    category,
    limit,
    offset,
  });
  return payloads.map(mapPayloadToEmail);
}

export async function fetchEmailBody(emailId: string, accountId: string): Promise<Email> {
  const payload = await invoke<Record<string, unknown>>('fetch_email_body', {
    emailId,
    accountId,
  });
  return mapPayloadToEmail(payload);
}

export async function markEmailRead(emailId: string, accountId: string): Promise<void> {
  await invoke('mark_email_read', { emailId, accountId });
}

export async function getUnreadCounts(): Promise<Record<string, number>> {
  const payloads = await invoke<{ account_id: string; count: number }[]>('get_unread_counts');
  return Object.fromEntries(payloads.map((p) => [p.account_id, p.count]));
}

export async function toggleStarred(emailId: string, accountId: string, starred: boolean): Promise<void> {
  await invoke('toggle_starred', { emailId, accountId, starred });
}

export async function sendEmail(params: {
  accountId: string;
  to: string[];
  cc: string[];
  subject: string;
  bodyHtml: string;
  inReplyTo?: string;
  references?: string;
}): Promise<string> {
  return invoke<string>('send_email', {
    accountId: params.accountId,
    to: params.to,
    cc: params.cc,
    subject: params.subject,
    bodyHtml: params.bodyHtml,
    inReplyTo: params.inReplyTo ?? null,
    references: params.references ?? null,
  });
}

export async function snoozeEmail(
  emailId: string,
  accountId: string,
  snoozeUntil: number // Unix timestamp in seconds
): Promise<void> {
  await invoke('snooze_email_cmd', { emailId, accountId, snoozeUntil });
}

export async function unsnoozeEmail(emailId: string, accountId: string): Promise<void> {
  await invoke('unsnooze_email', { emailId, accountId });
}
