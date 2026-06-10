import { invoke } from '@tauri-apps/api/core';
import { Account, AccountColor } from '@/types';

// The 10 colours assigned in order as accounts are added.
// First account gets 'blue', second gets 'green', etc.
const COLOR_SEQUENCE: AccountColor[] = [
  'blue', 'green', 'purple', 'orange', 'pink',
  'teal', 'red', 'yellow', 'indigo', 'cyan'
];

// Maps the raw Tauri payload (snake_case) to the TypeScript Account shape (camelCase).
// Assigns colour based on index in the accounts array.
function mapPayloadToAccount(payload: Record<string, unknown>, index: number): Account {
  return {
    id: payload.id as string,
    email: payload.email as string,
    displayName: payload.display_name as string,
    avatarUrl: payload.avatar_url as string | undefined,
    color: (payload.color as AccountColor) || COLOR_SEQUENCE[index % COLOR_SEQUENCE.length],
    isPrimary: payload.is_primary as boolean,
    addedAt: payload.added_at as number,
    healthStatus: payload.health_status as Account['healthStatus'],
  };
}

// Calls the Tauri add_account command, which opens the browser OAuth flow.
// Returns the newly authenticated Account on success.
// Throws on failure — callers should catch and show an error state.
export async function addAccount(): Promise<Account> {
  const accounts = await listAccounts();
  const payload = await invoke<Record<string, unknown>>('add_account');
  const newIndex = accounts.length;
  return mapPayloadToAccount(payload, newIndex);
}

// Returns all currently stored accounts in the order they were added.
export async function listAccounts(): Promise<Account[]> {
  const payloads = await invoke<Record<string, unknown>[]>('list_accounts');
  return payloads.map((p, i) => mapPayloadToAccount(p, i));
}

// Removes an account by ID. Deletes its token from the keychain.
export async function removeAccount(accountId: string): Promise<void> {
  await invoke('remove_account', { accountId });
}

// Fetches a valid (non-expired) access token for the given account.
// Tauri handles refresh transparently — this always returns a usable token.
export async function getValidToken(accountId: string): Promise<string> {
  return invoke<string>('get_valid_token', { accountId });
}

export async function updateAccountColor(
  accountId: string,
  color: AccountColor
): Promise<void> {
  await invoke('update_account_color', { accountId, color });
}

export async function cancelOAuth(): Promise<void> {
  await invoke('cancel_oauth_flow');
}
