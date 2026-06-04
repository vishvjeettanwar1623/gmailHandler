// MailList.tsx
'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { listen } from '@tauri-apps/api/event';
import { useMailStore } from '@/store/mailStore';
import { useAccountStore } from '@/store/accountStore';
import { fetchEmails, markEmailRead } from '@/lib/gmail';
import { Email } from '@/types';
import CategoryTabs from './CategoryTabs';

const COLOR_MAP: Record<string, string> = {
  blue: '#1A56DB',
  green: '#059669',
  purple: '#7C3AED',
  orange: '#D97706',
  pink: '#DB2777',
  teal: '#0D9488',
  red: '#DC2626',
  yellow: '#CA8A04',
  indigo: '#4F46E5',
  cyan: '#0891B2',
};

function getRelativeTime(timestamp: number): string {
  const now = Math.floor(Date.now() / 1000);
  const diff = now - timestamp;
  if (diff < 60) return 'now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

export default function MailList() {
  const { activeAccountId, activeCategory, selectedEmailId, selectEmail } = useMailStore();
  const { accounts, unreadCounts, setUnreadCount } = useAccountStore();
  
  const [emails, setEmails] = useState<Email[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    const checkCompact = () => {
      const stored = localStorage.getItem('axiom_compact_rows');
      setCompact(stored === 'true');
    };
    checkCompact();
    window.addEventListener('axiom:compact_rows_changed', checkCompact);
    return () => window.removeEventListener('axiom:compact_rows_changed', checkCompact);
  }, []);

  const loadEmailsList = useCallback(async (showSkeleton = true) => {
    if (showSkeleton) setIsLoading(true);
    try {
      const fetched = await fetchEmails(activeAccountId, activeCategory);
      setEmails(fetched);
    } catch (err) {
      console.error('Failed to load emails:', err);
    } finally {
      setIsLoading(false);
    }
  }, [activeAccountId, activeCategory]);

  useEffect(() => {
    loadEmailsList(true);
  }, [loadEmailsList]);

  useEffect(() => {
    // Listen for new emails event
    const unlistenNewEmails = listen<{
      account_id: string;
      new_count: number;
      unread_total: number;
    }>('new_emails', (event) => {
      // Re-fetch emails list silently if it affects current view
      if (activeAccountId === null || activeAccountId === event.payload.account_id) {
        loadEmailsList(false);
      }
    });

    // Listen for snooze expiration
    const unlistenSnoozeExpired = listen('snooze_expired', () => {
      loadEmailsList(false);
    });

    const handleRefresh = () => {
      loadEmailsList(false);
    };
    window.addEventListener('axiom:refresh_mail_list', handleRefresh);

    return () => {
      unlistenNewEmails.then((f) => f());
      unlistenSnoozeExpired.then((f) => f());
      window.removeEventListener('axiom:refresh_mail_list', handleRefresh);
    };
  }, [activeAccountId, loadEmailsList]);

  const handleSelectEmail = async (email: Email) => {
    selectEmail(email.id);
    
    if (!email.isRead) {
      // Optimistic UI updates
      setEmails((prev) =>
        prev.map((e) => (e.id === email.id ? { ...e, isRead: true } : e))
      );
      
      const currentCount = unreadCounts[email.accountId] || 0;
      if (currentCount > 0) {
        setUnreadCount(email.accountId, currentCount - 1);
      }

      // Backend sync
      try {
        await markEmailRead(email.id, email.accountId);
      } catch (err) {
        console.error('Failed to mark email read on backend:', err);
        // Rollback on failure (optional, but keep it robust)
        setEmails((prev) =>
          prev.map((e) => (e.id === email.id ? { ...e, isRead: false } : e))
        );
        setUnreadCount(email.accountId, currentCount);
      }
    }
  };

  return (
    <div className="w-[380px] h-full bg-[#151515] border-r border-[#2a2a2a] flex flex-col flex-shrink-0 overflow-hidden select-none">
      {/* Category Navigation Bar */}
      <CategoryTabs emails={emails} />

      {/* Main Mail Scroll List */}
      <div className="flex-1 overflow-y-auto">
        {isLoading ? (
          // Skeleton loading state
          <div className="divide-y divide-[#202020] animate-pulse">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="p-4 space-y-3">
                <div className="flex justify-between items-center">
                  <div className="h-4 bg-gray-800 rounded w-1/3" />
                  <div className="h-3 bg-gray-850 rounded w-10" />
                </div>
                <div className="h-3 bg-gray-800 rounded w-3/4" />
                <div className="h-3 bg-gray-850 rounded w-5/6" />
              </div>
            ))}
          </div>
        ) : emails.length === 0 ? (
          // Empty State
          <div className="h-full flex items-center justify-center p-6 text-center">
            <span className="text-[#666666] font-medium text-sm">No emails here.</span>
          </div>
        ) : (
          // Email Row List
          <div className="divide-y divide-[#202020]">
            {emails.map((email) => {
              const isSelected = selectedEmailId === email.id;
              const account = accounts.find((a) => a.id === email.accountId);
              const accountColor = account ? COLOR_MAP[account.color] : '#1A56DB';
              
              return (
                <div
                  key={email.id}
                  onClick={() => handleSelectEmail(email)}
                  className={`transition-all duration-150 cursor-pointer border-l-2 relative flex flex-col justify-center ${
                    compact ? 'py-1.5 px-4 h-[52px]' : 'p-4 h-[72px]'
                  } ${
                    isSelected
                      ? 'bg-[#242424] border-blue-600'
                      : !email.isRead
                      ? 'bg-[#1b1b1b]/80 border-transparent hover:bg-[#202020]/90 text-white'
                      : 'bg-transparent border-transparent hover:bg-[#1c1c1c]/90 text-gray-400'
                  }`}
                >
                  {/* Colored Account dot on the far left inside */}
                  <div className="flex items-center justify-between mb-0.5">
                    <div className="flex items-center space-x-2 min-w-0">
                      {/* 4px Account Dot */}
                      <span
                        style={{ backgroundColor: accountColor }}
                        className="h-1.5 w-1.5 rounded-full flex-shrink-0"
                        title={account?.email}
                      />
                      <span className={`text-xs truncate ${!email.isRead ? 'font-bold text-white' : 'font-medium text-gray-300'}`}>
                        {email.from.name || email.from.email}
                      </span>
                    </div>
                    <span className="text-[10px] text-gray-500 whitespace-nowrap">
                      {getRelativeTime(email.receivedAt)}
                    </span>
                  </div>

                  {/* Subject */}
                  <span className={`text-xs truncate ${compact ? '' : 'mb-0.5'} ${!email.isRead ? 'font-bold text-white' : 'text-gray-300'}`}>
                    {email.subject}
                  </span>

                  {/* Snippet */}
                  {!compact && (
                    <p className="text-[11px] text-gray-500 truncate leading-relaxed">
                      {email.snippet}
                    </p>
                  )}

                  {/* Muted unread bullet indicator on the right edge */}
                  {!email.isRead && (
                    <span className="absolute right-4 top-[50%] -translate-y-[50%] h-2 w-2 rounded-full bg-[#1A56DB]" />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
