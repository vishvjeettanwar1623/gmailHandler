import { create } from 'zustand';
import { Account, SyncStatus } from '@/types';
import { listAccounts, removeAccount as removeAccountFromKeychain } from '@/lib/accounts';

interface AccountState {
  accounts: Account[];
  syncStatuses: Record<string, SyncStatus>;
  unreadCounts: Record<string, number>;
  isLoading: boolean;

  // Load all accounts from Tauri on app startup
  loadAccounts: () => Promise<void>;

  // Called after a successful addAccount() to append the new account
  addAccount: (account: Account) => void;

  // Removes account from state and keychain
  removeAccount: (accountId: string) => Promise<void>;

  // Called by poller when sync starts/ends
  updateSyncStatus: (status: SyncStatus) => void;

  // Called by poller when new unread count is known
  setUnreadCount: (accountId: string, count: number) => void;

  // Called by token refresh failure handler
  setHealthStatus: (
    accountId: string,
    status: Account['healthStatus'],
    message?: string
  ) => void;

  setAccountColor: (accountId: string, color: Account['color']) => void;
}

export const useAccountStore = create<AccountState>((set) => ({
  accounts: [],
  syncStatuses: {},
  unreadCounts: {},
  isLoading: false,

  loadAccounts: async () => {
    set({ isLoading: true });
    try {
      const accounts = await listAccounts();
      set({ accounts, isLoading: false });
    } catch (err) {
      console.error('Failed to load accounts:', err);
      set({ isLoading: false });
    }
  },

  addAccount: (account) => {
    set((state) => ({ accounts: [...state.accounts, account] }));
  },

  removeAccount: async (accountId) => {
    await removeAccountFromKeychain(accountId);
    set((state) => ({
      accounts: state.accounts.filter((a) => a.id !== accountId),
      syncStatuses: Object.fromEntries(
        Object.entries(state.syncStatuses).filter(([k]) => k !== accountId)
      ),
      unreadCounts: Object.fromEntries(
        Object.entries(state.unreadCounts).filter(([k]) => k !== accountId)
      ),
    }));
  },

  updateSyncStatus: (status) => {
    set((state) => ({
      syncStatuses: { ...state.syncStatuses, [status.accountId]: status },
    }));
  },

  setUnreadCount: (accountId, count) => {
    set((state) => ({
      unreadCounts: { ...state.unreadCounts, [accountId]: count },
    }));
  },

  setHealthStatus: (accountId, status, message) => {
    set((state) => ({
      accounts: state.accounts.map((a) =>
        a.id === accountId
          ? { ...a, healthStatus: status, healthMessage: message }
          : a
      ),
    }));
  },

  setAccountColor: (accountId, color) => {
    set((state) => ({
      accounts: state.accounts.map((a) =>
        a.id === accountId ? { ...a, color } : a
      ),
    }));
  },
}));
