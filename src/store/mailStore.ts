import { create } from 'zustand';
import { Email, EmailCategory } from '../types';

interface MailState {
  emails: Email[];
  selectedEmailId: string | null;
  activeAccountId: string | null;
  activeCategory: EmailCategory;
  isLoading: boolean;
  setEmails: (emails: Email[]) => void;
  selectEmail: (id: string | null) => void;
  setActiveAccount: (accountId: string | null) => void;
  setActiveCategory: (category: EmailCategory) => void;
  markAsRead: (emailId: string) => void;
}

export const useMailStore = create<MailState>((set) => ({
  emails: [],
  selectedEmailId: null,
  activeAccountId: null,
  activeCategory: 'primary',
  isLoading: false,

  setEmails: (emails) => {
    set({ emails });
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
}));
