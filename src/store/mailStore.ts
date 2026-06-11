import { create } from 'zustand';
import { Email, EmailCategory } from '../types';

interface MailState {
  emails: Email[];
  selectedEmailId: string | null;
  activeAccountId: string | null;
  activeCategory: EmailCategory;
  isLoading: boolean;
  searchQuery: string;
  searchResults: Email[];
  isSearching: boolean;
  isSearchActive: boolean;
  setEmails: (emails: Email[] | ((prev: Email[]) => Email[])) => void;
  selectEmail: (id: string | null) => void;
  setActiveAccount: (accountId: string | null) => void;
  setActiveCategory: (category: EmailCategory) => void;
  markAsRead: (emailId: string) => void;
  setSearchQuery: (query: string) => void;
  setSearchResults: (results: Email[]) => void;
  setIsSearching: (val: boolean) => void;
  clearSearch: () => void;
}

export const useMailStore = create<MailState>((set) => ({
  emails: [],
  selectedEmailId: null,
  activeAccountId: null,
  activeCategory: 'primary',
  isLoading: false,
  searchQuery: '',
  searchResults: [],
  isSearching: false,
  isSearchActive: false,

  setEmails: (emails) => {
    set((state) => ({
      emails: typeof emails === 'function' ? emails(state.emails) : emails,
    }));
  },

  selectEmail: (id) => {
    set({ selectedEmailId: id });
  },

  setActiveAccount: (accountId) => {
    set({ activeAccountId: accountId });
  },

  setActiveCategory: (category) => {
    set({ activeCategory: category });
  },

  markAsRead: (emailId) => {
    set((state) => ({
      emails: state.emails.map((e) =>
        e.id === emailId ? { ...e, isRead: true } : e
      ),
    }));
  },

  setSearchQuery: (query) => set({ searchQuery: query }),
  setSearchResults: (results) => set({ searchResults: results }),
  setIsSearching: (val) => set({ isSearching: val }),
  clearSearch: () => set({ searchQuery: '', searchResults: [], isSearchActive: false, isSearching: false }),
}));
