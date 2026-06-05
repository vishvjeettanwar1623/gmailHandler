import { invoke } from '@tauri-apps/api/core';
import { NotificationRule, EmailCategory } from '../types';

function mapPayload(p: Record<string, unknown>): NotificationRule {
  return {
    accountId: p.account_id as string,
    enabled: Boolean(p.enabled),
    vipOnly: Boolean(p.vip_only),
    vipSenders: (p.vip_senders as string[]) || [],
    quietHoursEnabled: Boolean(p.quiet_hours_enabled),
    quietHoursStart: p.quiet_hours_start as string,
    quietHoursEnd: p.quiet_hours_end as string,
    allowedCategories: (p.allowed_categories as EmailCategory[]) || [],
  };
}

export async function getNotificationRule(accountId: string): Promise<NotificationRule> {
  const payload = await invoke<Record<string, unknown>>('get_notification_rule_cmd', {
    accountId,
  });
  return mapPayload(payload);
}

export async function saveNotificationRule(rule: NotificationRule): Promise<void> {
  await invoke('save_notification_rule', {
    rule: {
      account_id: rule.accountId,
      enabled: rule.enabled,
      vip_only: rule.vipOnly,
      vip_senders: rule.vipSenders,
      quiet_hours_enabled: rule.quietHoursEnabled,
      quiet_hours_start: rule.quietHoursStart,
      quiet_hours_end: rule.quietHoursEnd,
      allowed_categories: rule.allowedCategories,
    },
  });
}
