// MailList.tsx
'use client';

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { useMailStore } from '@/store/mailStore';
import { useAccountStore } from '@/store/accountStore';
import { fetchEmails, markEmailRead, toggleRead, toggleStarred, trashEmail } from '@/lib/gmail';
import { Email } from '@/types';
import CategoryTabs from './CategoryTabs';
import SearchBar from './SearchBar';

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
  const {
    activeAccountId,
    activeCategory,
    selectedEmailId,
    selectEmail,
    searchQuery,
    searchResults,
    isSearching,
    isSearchActive,
    emails,
    setEmails,
  } = useMailStore();
  const { accounts, unreadCounts, setUnreadCount } = useAccountStore();
  
  const [isLoading, setIsLoading] = useState(true);
  const [compact, setCompact] = useState(false);
  const [focusedId, setFocusedId] = useState<string | null>(null);

  // Pagination states
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const PAGE_SIZE = 50;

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
    setPage(0);
    setHasMore(true);
    try {
      const fetched = await fetchEmails(activeAccountId, activeCategory, PAGE_SIZE, 0);
      setEmails(fetched);
      if (fetched.length < PAGE_SIZE) {
        setHasMore(false);
      }
    } catch (err) {
      console.error('Failed to load emails:', err);
    } finally {
      setIsLoading(false);
    }
  }, [activeAccountId, activeCategory]);

  useEffect(() => {
    loadEmailsList(true);
  }, [loadEmailsList]);

  const loadMoreEmails = useCallback(async () => {
    if (isLoadingMore || !hasMore || isSearchActive) return;
    setIsLoadingMore(true);
    const nextPage = page + 1;
    try {
      const fetched = await fetchEmails(
        activeAccountId,
        activeCategory,
        PAGE_SIZE,
        nextPage * PAGE_SIZE
      );
      if (fetched.length < PAGE_SIZE) {
        setHasMore(false);
      }
      setEmails((prev) => {
        const existingIds = new Set(prev.map((e) => e.id));
        const filteredFetched = fetched.filter((e) => !existingIds.has(e.id));
        return [...prev, ...filteredFetched];
      });
      setPage(nextPage);
    } catch (err) {
      console.error('Failed to load more emails:', err);
    } finally {
      setIsLoadingMore(false);
    }
  }, [page, hasMore, isLoadingMore, isSearchActive, activeAccountId, activeCategory]);

  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !isLoadingMore && !isSearchActive) {
          loadMoreEmails();
        }
      },
      { threshold: 0.1 }
    );
    if (sentinelRef.current) {
      observer.observe(sentinelRef.current);
    }
    return () => observer.disconnect();
  }, [hasMore, isLoadingMore, page, isSearchActive, loadMoreEmails]);

  // Synchronize focusedId when selectedEmailId changes
  useEffect(() => {
    if (selectedEmailId) {
      setFocusedId(selectedEmailId);
    }
  }, [selectedEmailId]);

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
    setFocusedId(email.id);
    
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
        // Rollback on failure
        setEmails((prev) =>
          prev.map((e) => (e.id === email.id ? { ...e, isRead: false } : e))
        );
        setUnreadCount(email.accountId, currentCount);
      }
    }
  };

  const emailsToDisplay = isSearchActive ? searchResults : emails;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (emailsToDisplay.length === 0) return;

    let currentIndex = emailsToDisplay.findIndex((m) => m.id === (focusedId || selectedEmailId));
    if (currentIndex === -1) currentIndex = 0;

    const targetEmail = emailsToDisplay[currentIndex];

    switch (e.key) {
      case 'ArrowDown': {
        e.preventDefault();
        const nextIndex = (currentIndex + 1) % emailsToDisplay.length;
        const nextEmail = emailsToDisplay[nextIndex];
        setFocusedId(nextEmail.id);
        document.getElementById(`mail-row-${nextEmail.id}`)?.scrollIntoView({ block: 'nearest' });
        break;
      }
      case 'ArrowUp': {
        e.preventDefault();
        const prevIndex = (currentIndex - 1 + emailsToDisplay.length) % emailsToDisplay.length;
        const nextEmail = emailsToDisplay[prevIndex];
        setFocusedId(nextEmail.id);
        document.getElementById(`mail-row-${nextEmail.id}`)?.scrollIntoView({ block: 'nearest' });
        break;
      }
      case 'Enter': {
        e.preventDefault();
        if (targetEmail) {
          handleSelectEmail(targetEmail);
        }
        break;
      }
      case 'e': {
        if (!targetEmail) return;
        e.preventDefault();
        const newRead = !targetEmail.isRead;
        
        // Optimistic UI updates
        setEmails((prev) =>
          prev.map((m) => (m.id === targetEmail.id ? { ...m, isRead: newRead } : m))
        );
        if (isSearchActive) {
          useMailStore.setState((state) => ({
            searchResults: state.searchResults.map((m) => m.id === targetEmail.id ? { ...m, isRead: newRead } : m)
          }));
        }

        const currentCount = unreadCounts[targetEmail.accountId] || 0;
        if (newRead) {
          setUnreadCount(targetEmail.accountId, Math.max(0, currentCount - 1));
        } else {
          setUnreadCount(targetEmail.accountId, currentCount + 1);
        }

        toggleRead(targetEmail.id, targetEmail.accountId, newRead).catch((err) => {
          console.error('Failed to toggle read:', err);
          // Rollback
          setEmails((prev) =>
            prev.map((m) => (m.id === targetEmail.id ? { ...m, isRead: !newRead } : m))
          );
          if (isSearchActive) {
            useMailStore.setState((state) => ({
              searchResults: state.searchResults.map((m) => m.id === targetEmail.id ? { ...m, isRead: !newRead } : m)
            }));
          }
          setUnreadCount(targetEmail.accountId, currentCount);
        });
        break;
      }
      case 's': {
        if (!targetEmail) return;
        e.preventDefault();
        const newStarred = !targetEmail.isStarred;

        // Optimistic UI updates
        setEmails((prev) =>
          prev.map((m) => (m.id === targetEmail.id ? { ...m, isStarred: newStarred } : m))
        );
        if (isSearchActive) {
          useMailStore.setState((state) => ({
            searchResults: state.searchResults.map((m) => m.id === targetEmail.id ? { ...m, isStarred: newStarred } : m)
          }));
        }

        toggleStarred(targetEmail.id, targetEmail.accountId, newStarred).catch((err) => {
          console.error('Failed to toggle starred:', err);
          // Rollback
          setEmails((prev) =>
            prev.map((m) => (m.id === targetEmail.id ? { ...m, isStarred: !newStarred } : m))
          );
          if (isSearchActive) {
            useMailStore.setState((state) => ({
              searchResults: state.searchResults.map((m) => m.id === targetEmail.id ? { ...m, isStarred: !newStarred } : m)
            }));
          }
        });
        break;
      }
      case 'z': {
        if (!targetEmail) return;
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('axiom:toggle_snooze'));
        break;
      }
      case 'Backspace':
      case 'Delete': {
        if (!targetEmail) return;
        e.preventDefault();

        const originalEmails = [...emails];
        const nextEmails = emails.filter((m) => m.id !== targetEmail.id);
        setEmails(nextEmails);

        if (isSearchActive) {
          useMailStore.setState((state) => ({
            searchResults: state.searchResults.filter((m) => m.id !== targetEmail.id)
          }));
        }

        const currentCount = unreadCounts[targetEmail.accountId] || 0;
        if (!targetEmail.isRead && currentCount > 0) {
          setUnreadCount(targetEmail.accountId, currentCount - 1);
        }

        // Adjust focused & selected email index
        const nextIndex = currentIndex < emailsToDisplay.length - 1 ? currentIndex : currentIndex - 1;
        const nextEmail = emailsToDisplay.filter((m) => m.id !== targetEmail.id)[nextIndex];
        if (nextEmail) {
          setFocusedId(nextEmail.id);
          if (selectedEmailId === targetEmail.id) {
            selectEmail(nextEmail.id);
          }
        } else {
          setFocusedId(null);
          selectEmail(null);
        }

        trashEmail(targetEmail.id, targetEmail.accountId).catch((err) => {
          console.error('Failed to trash email:', err);
          // Rollback
          setEmails(originalEmails);
          if (isSearchActive) {
            useMailStore.setState((state) => ({
              searchResults: state.searchResults.map((m) => m.id === targetEmail.id ? targetEmail : m)
            }));
          }
          if (!targetEmail.isRead) {
            setUnreadCount(targetEmail.accountId, currentCount);
          }
          setFocusedId(targetEmail.id);
          selectEmail(targetEmail.id);
        });
        break;
      }
      default:
        break;
    }
  };

  return (
    <div
      id="axiom-mail-list-container"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="w-[380px] h-full bg-[#151515] border-r border-[#2a2a2a] flex flex-col flex-shrink-0 overflow-hidden select-none focus:outline-none focus:ring-1 focus:ring-blue-500/20"
    >
      {/* Search Bar */}
      <SearchBar />

      {/* Category Navigation Bar */}
      {!isSearchActive && <CategoryTabs emails={emails} />}

      {/* Main Mail Scroll List */}
      <div className="flex-1 overflow-y-auto">
        {isSearchActive && isSearching && (
          <div className="py-2 px-4 bg-[#1a1a1a]/40 text-center border-b border-[#202020]">
            <span className="text-[10px] text-blue-400 font-medium animate-pulse">Searching across all accounts...</span>
          </div>
        )}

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
        ) : emailsToDisplay.length === 0 ? (
          // Empty State
          <div className="h-full flex items-center justify-center p-6 text-center">
            <span className="text-[#666666] font-medium text-sm">
              {isSearchActive ? `No results for "${searchQuery}"` : 'No emails here.'}
            </span>
          </div>
        ) : (
          // Email Row List
          <div className="divide-y divide-[#202020]">
            {emailsToDisplay.map((email) => {
              const isSelected = selectedEmailId === email.id;
              const isFocused = focusedId === email.id;
              const account = accounts.find((a) => a.id === email.accountId);
              const accountColor = account ? COLOR_MAP[account.color] : '#1A56DB';
              
              return (
                <div
                  key={email.id}
                  id={`mail-row-${email.id}`}
                  onClick={() => handleSelectEmail(email)}
                  className={`transition-all duration-150 cursor-pointer border-l-2 relative flex flex-col justify-center ${
                    compact ? 'py-1.5 px-4 h-[52px]' : 'py-3 px-4 h-[90px]'
                  } ${
                    isSelected
                      ? 'bg-[#242424] border-blue-600'
                      : isFocused
                      ? 'bg-[#202020] border-gray-600'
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

        {/* Scroll Sentinel for Infinite Pagination */}
        {!isSearchActive && (
          <div ref={sentinelRef} className="h-12 flex items-center justify-center border-t border-[#202020]/30">
            {isLoadingMore && (
              <svg className="animate-spin h-4 w-4 text-[#555]" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
            )}
            {!hasMore && emails.length > 0 && (
              <span className="text-xs text-gray-500 font-medium">All caught up</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
