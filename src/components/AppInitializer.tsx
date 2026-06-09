'use client';

import React, { useEffect } from 'react';
import { useAccountStore } from '@/store/accountStore';
import OnboardingPage from '@/app/onboarding/page';
import Sidebar from './Sidebar';
import { listen } from '@tauri-apps/api/event';
import { getUnreadCounts } from '@/lib/gmail';
import { useRouter } from 'next/navigation';
import { useToast } from '@/store/toastStore';

export default function AppInitializer({ children }: { children: React.ReactNode }) {
  const { accounts, isLoading, loadAccounts, setUnreadCount, setHealthStatus } = useAccountStore();
  const router = useRouter();
  const addToast = useToast();

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  useEffect(() => {
    // Update unread counts when poller finds new mail
    const unlistenNewEmails = listen<{
      account_id: string;
      new_count: number;
      unread_total: number;
    }>('new_emails', (event) => {
      setUnreadCount(event.payload.account_id, event.payload.unread_total);
    });

    // Update account health state
    const unlistenHealth = listen<{
      account_id: string;
      status: 'ok' | 'warning' | 'error';
      message?: string;
    }>('account_health_changed', (event) => {
      setHealthStatus(
        event.payload.account_id,
        event.payload.status,
        event.payload.message
      );
    });

    // Listen to snooze_expired event to trigger mail list refresh
    const unlistenSnooze = listen('snooze_expired', () => {
      window.dispatchEvent(new Event('axiom:refresh_mail_list'));
    });

    // Listen to navigate_to_settings event from system tray
    const unlistenNav = listen('navigate_to_settings', () => {
      router.push('/settings');
    });

    // Listen to scheduled send failures
    const unlistenScheduledFail = listen<{ id: string; subject: string; error: string }>(
      'scheduled_send_failed',
      (event) => {
        addToast(`Failed to send scheduled email: "${event.payload.subject}". ${event.payload.error}`, {
          label: 'View in Settings',
          onClick: () => router.push('/settings'),
        });
      }
    );

    // Load initial unread counts
    getUnreadCounts().then((counts) => {
      Object.entries(counts).forEach(([accountId, count]) => {
        setUnreadCount(accountId, count);
      });
    }).catch(err => {
      console.error('Failed to load initial unread counts:', err);
    });

    return () => {
      unlistenNewEmails.then((f) => f());
      unlistenHealth.then((f) => f());
      unlistenSnooze.then((f) => f());
      unlistenNav.then((f) => f());
      unlistenScheduledFail.then((f) => f());
    };
  }, [setUnreadCount, setHealthStatus, router, addToast]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        router.push('/compose');
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        const searchInput = document.getElementById('axiom-search-input');
        if (searchInput) {
          searchInput.focus();
          (searchInput as HTMLInputElement).select();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [router]);

  if (isLoading) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#0f0f0f] text-[#a0a0a0]">
        <div className="flex flex-col items-center space-y-2">
          <svg className="animate-spin h-5 w-5 text-blue-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
          <span className="text-sm">Loading Axiom Mail...</span>
        </div>
      </div>
    );
  }

  if (accounts.length === 0) {
    return <OnboardingPage />;
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden">
      <Sidebar />
      <div className="flex flex-1 flex-col overflow-hidden">
        {children}
      </div>
    </div>
  );
}
