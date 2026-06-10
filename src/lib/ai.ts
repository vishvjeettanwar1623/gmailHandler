import { invoke } from '@tauri-apps/api/core';
import { AiSettings } from '@/types';

export async function saveOpenRouterKey(apiKey: string): Promise<void> {
  await invoke('save_openrouter_key', { apiKey });
}

export async function getOpenRouterKey(): Promise<string | null> {
  return invoke<string | null>('get_openrouter_key');
}

export async function deleteOpenRouterKey(): Promise<void> {
  await invoke('delete_openrouter_key');
}

export async function getAiSettings(accountId: string): Promise<AiSettings> {
  const p = await invoke<Record<string, unknown>>('get_ai_settings_cmd', { accountId });
  return {
    accountId: p.account_id as string,
    aiFilterEnabled: Boolean(p.ai_filter_enabled),
    aiDraftEnabled: Boolean(p.ai_draft_enabled),
    model: p.model as string,
  };
}

export async function saveAiSettings(settings: AiSettings): Promise<void> {
  await invoke('save_ai_settings_cmd', {
    settings: {
      account_id: settings.accountId,
      ai_filter_enabled: settings.aiFilterEnabled,
      ai_draft_enabled: settings.aiDraftEnabled,
      model: settings.model,
    },
  });
}
