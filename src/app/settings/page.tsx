'use client';

import React, { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAccountStore } from '@/store/accountStore';
import { addAccount as triggerOAuthFlow } from '@/lib/accounts';
import { getNotificationRule, saveNotificationRule } from '@/lib/notifications';
import { invoke } from '@tauri-apps/api/core';
import { NotificationRule, EmailCategory } from '@/types';
import { useToast } from '@/store/toastStore';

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

export default function SettingsPage() {
  const router = useRouter();
  const addToast = useToast();

  const { accounts, addAccount, removeAccount } = useAccountStore();

  // Rules state: Record<accountId, NotificationRule>
  const [rules, setRules] = useState<Record<string, NotificationRule>>({});
  const [savedIndicators, setSavedIndicators] = useState<Record<string, boolean>>({});

  // App preferences
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [pollInterval, setPollInterval] = useState<number>(60);
  const [compactRows, setCompactRows] = useState<boolean>(false);

  // Re-authentication / Add account state
  const [isAddingAccount, setIsAddingAccount] = useState(false);
  const [confirmRemoveAccountId, setConfirmRemoveAccountId] = useState<string | null>(null);

  // New VIP sender inputs per account
  const [newVipEmail, setNewVipEmail] = useState<Record<string, string>>({});

  // Debounce refs for auto-saving rules
  const saveDebounceRefs = useRef<Record<string, NodeJS.Timeout>>({});

  // Load Rules and Preferences on Mount
  useEffect(() => {
    // 1. Fetch notification rules for all accounts
    accounts.forEach(async (acc) => {
      try {
        const rule = await getNotificationRule(acc.id);
        setRules((prev) => ({ ...prev, [acc.id]: rule }));
      } catch (err) {
        console.error(`Failed to get notification rules for ${acc.email}:`, err);
      }
    });

    // 2. Load theme preference
    const storedTheme = localStorage.getItem('axiom_theme') || 'dark';
    setTheme(storedTheme as 'dark' | 'light');

    // 3. Load compact rows preference
    const storedCompact = localStorage.getItem('axiom_compact_rows') === 'true';
    setCompactRows(storedCompact);

    // 4. Load poll interval from DB
    const storedInterval = localStorage.getItem('axiom_poll_interval');
    if (storedInterval) {
      setPollInterval(Number(storedInterval));
    }
  }, [accounts]);

  // Debounced auto-save rules
  const triggerAutoSaveRule = (updatedRule: NotificationRule) => {
    const accId = updatedRule.accountId;

    // Clear existing debounce timer
    if (saveDebounceRefs.current[accId]) {
      clearTimeout(saveDebounceRefs.current[accId]);
    }

    // Set new debounce timer (500ms)
    saveDebounceRefs.current[accId] = setTimeout(async () => {
      try {
        await saveNotificationRule(updatedRule);
        
        // Show "Saved" indicator for 2 seconds
        setSavedIndicators((prev) => ({ ...prev, [accId]: true }));
        setTimeout(() => {
          setSavedIndicators((prev) => ({ ...prev, [accId]: false }));
        }, 2000);
      } catch (err) {
        console.error('Failed to auto-save notification rule:', err);
        addToast(`Failed to save notification settings for ${accounts.find(a => a.id === accId)?.email}`);
      }
    }, 5000 - 4500); // 500ms
  };

  const handleUpdateRule = (accountId: string, updates: Partial<NotificationRule>) => {
    const currentRule = rules[accountId];
    if (!currentRule) return;

    const updatedRule = { ...currentRule, ...updates };
    setRules((prev) => ({ ...prev, [accountId]: updatedRule }));
    triggerAutoSaveRule(updatedRule);
  };

  // Preference Handlers
  const handleToggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    localStorage.setItem('axiom_theme', nextTheme);
    if (nextTheme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  };

  const handleToggleCompactRows = () => {
    const nextCompact = !compactRows;
    setCompactRows(nextCompact);
    localStorage.setItem('axiom_compact_rows', String(nextCompact));
    window.dispatchEvent(new Event('axiom:compact_rows_changed'));
  };

  const handleChangePollInterval = async (seconds: number) => {
    setPollInterval(seconds);
    localStorage.setItem('axiom_poll_interval', String(seconds));
    try {
      await invoke('set_poll_interval', { seconds, accountId: null });
      addToast('Sync interval updated');
    } catch (err) {
      console.error('Failed to set poll interval:', err);
      addToast('Failed to update sync interval');
    }
  };

  // Account modification flows
  const handleAddAccount = async () => {
    setIsAddingAccount(true);
    try {
      const newAcc = await triggerOAuthFlow();
      addAccount(newAcc);
      addToast('Account added successfully');
    } catch (err) {
      console.error(err);
      addToast('Failed to connect Google Account');
    } finally {
      setIsAddingAccount(false);
    }
  };

  const handleRemoveAccount = async (accountId: string) => {
    try {
      await removeAccount(accountId);
      addToast('Account removed');
      setConfirmRemoveAccountId(null);
      // Determine navigation route
      if (accounts.length <= 1) {
        router.push('/');
      } else {
        router.push('/');
      }
    } catch (err) {
      console.error(err);
      addToast('Failed to remove account');
    }
  };

  const handleReauthenticate = async () => {
    try {
      const updated = await triggerOAuthFlow();
      addAccount(updated);
      addToast('Account re-authenticated successfully');
    } catch (err) {
      console.error(err);
      addToast('Failed to re-authenticate account');
    }
  };

  const handleAddVip = (accountId: string) => {
    const emailToAdd = newVipEmail[accountId]?.trim();
    if (!emailToAdd) return;
    
    // Simple email format check
    if (!emailToAdd.includes('@')) {
      addToast('Please enter a valid email address');
      return;
    }

    const currentRule = rules[accountId];
    if (!currentRule) return;

    if (currentRule.vipSenders.includes(emailToAdd)) {
      setNewVipEmail((prev) => ({ ...prev, [accountId]: '' }));
      return;
    }

    const updatedVips = [...currentRule.vipSenders, emailToAdd];
    handleUpdateRule(accountId, { vipSenders: updatedVips });
    setNewVipEmail((prev) => ({ ...prev, [accountId]: '' }));
  };

  const handleRemoveVip = (accountId: string, emailToRemove: string) => {
    const currentRule = rules[accountId];
    if (!currentRule) return;

    const updatedVips = currentRule.vipSenders.filter((email) => email !== emailToRemove);
    handleUpdateRule(accountId, { vipSenders: updatedVips });
  };

  return (
    <div className="flex-1 h-full bg-[#0f0f0f] text-[#f0f0f0] overflow-y-auto select-none flex flex-col">
      {/* Settings Header Bar */}
      <div className="h-14 border-b border-[#2a2a2a] bg-[#111111] px-6 flex items-center space-x-4">
        <button
          onClick={() => router.push('/')}
          className="p-1.5 rounded hover:bg-[#202020] text-gray-400 hover:text-white transition-colors"
          title="Back to Inbox"
        >
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
        </button>
        <span className="font-bold text-white text-md">Settings</span>
      </div>

      <div className="p-8 max-w-3xl w-full mx-auto space-y-8 flex-1">
        {/* SECTION 1: ACCOUNTS */}
        <section className="space-y-4">
          <h2 className="text-sm font-bold text-gray-400 uppercase tracking-wider">Connected Accounts</h2>
          <div className="space-y-3">
            {accounts.map((acc) => {
              const accountColor = COLOR_MAP[acc.color] || '#1A56DB';
              const isConfirmingRemove = confirmRemoveAccountId === acc.id;

              return (
                <div
                  key={acc.id}
                  className="bg-[#161616] border border-[#2a2a2a] rounded-lg p-5 flex flex-col space-y-4 shadow-sm"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center space-x-3">
                      {/* Avatar */}
                      {acc.avatarUrl ? (
                        <img
                          src={acc.avatarUrl}
                          alt={acc.displayName}
                          className="w-10 h-10 rounded-full object-cover"
                          style={{ border: `2px solid ${accountColor}` }}
                        />
                      ) : (
                        <div
                          style={{ backgroundColor: accountColor }}
                          className="w-10 h-10 rounded-full flex items-center justify-center text-white text-sm font-bold"
                        >
                          {(acc.displayName || acc.email || '?').charAt(0).toUpperCase()}
                        </div>
                      )}

                      <div className="flex flex-col text-left">
                        <div className="flex items-center space-x-2">
                          <span className="font-semibold text-sm text-white">{acc.displayName}</span>
                          {acc.isPrimary && (
                            <span className="bg-blue-900/40 text-blue-400 border border-blue-800 text-[9px] font-bold px-1.5 py-0.5 rounded uppercase">
                              Primary
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-gray-500">{acc.email}</span>
                      </div>
                    </div>

                    {!acc.isPrimary && (
                      <div>
                        {isConfirmingRemove ? (
                          <div className="flex items-center space-x-2">
                            <span className="text-[11px] text-red-500 mr-1">Are you sure?</span>
                            <button
                              onClick={() => handleRemoveAccount(acc.id)}
                              className="bg-red-600 hover:bg-red-700 text-white text-[11px] font-semibold px-2.5 py-1 rounded transition"
                            >
                              Confirm
                            </button>
                            <button
                              onClick={() => setConfirmRemoveAccountId(null)}
                              className="border border-[#2a2a2a] text-gray-400 hover:text-white text-[11px] font-semibold px-2.5 py-1 rounded transition"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setConfirmRemoveAccountId(acc.id)}
                            className="text-xs text-red-500 hover:text-red-400 font-semibold transition"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Account health */}
                  <div className="border-t border-[#202020] pt-3 flex items-center justify-between text-xs">
                    <div className="flex items-center space-x-2">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          acc.healthStatus === 'ok'
                            ? 'bg-green-500'
                            : acc.healthStatus === 'warning'
                            ? 'bg-orange-500'
                            : 'bg-red-500'
                        }`}
                      />
                      <span className="text-gray-400">
                        {acc.healthStatus === 'ok'
                          ? 'Syncing normally'
                          : acc.healthMessage || 'Sync warning'}
                      </span>
                    </div>

                    {acc.healthStatus === 'error' && (
                      <button
                        onClick={() => handleReauthenticate()}
                        className="bg-[#202020] hover:bg-[#282828] text-white text-[10px] font-semibold px-2 py-1 rounded border border-[#2a2a2a] transition"
                      >
                        Re-authenticate
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            <button
              onClick={handleAddAccount}
              disabled={isAddingAccount}
              className="w-full py-2.5 border border-dashed border-[#333333] hover:border-gray-500 text-xs text-gray-400 hover:text-white rounded-lg transition-colors flex items-center justify-center space-x-1.5"
            >
              {isAddingAccount ? (
                <>
                  <svg className="animate-spin h-3.5 w-3.5 text-white mr-1" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  <span>Connecting...</span>
                </>
              ) : (
                <>
                  <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                  </svg>
                  <span>Add another account</span>
                </>
              )}
            </button>
          </div>
        </section>

        {/* SECTION 2: NOTIFICATION RULES */}
        <section className="space-y-4">
          <h2 className="text-sm font-bold text-gray-400 uppercase tracking-wider">Notification Rules</h2>
          <div className="space-y-4">
            {accounts.map((acc) => {
              const rule = rules[acc.id];
              const isSaved = savedIndicators[acc.id];
              if (!rule) return null;

              return (
                <div
                  key={acc.id}
                  className={`bg-[#161616] border border-[#2a2a2a] rounded-lg p-5 space-y-4 shadow-sm transition-opacity duration-300 ${
                    !rule.enabled ? 'opacity-65' : ''
                  }`}
                >
                  <div className="flex items-center justify-between border-b border-[#202020] pb-3">
                    <div className="flex items-center space-x-2">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: COLOR_MAP[acc.color] }}
                      />
                      <span className="font-semibold text-xs text-white truncate max-w-xs">{acc.email}</span>
                    </div>

                    <div className="flex items-center space-x-3">
                      {isSaved && (
                        <span className="text-[10px] text-green-500 animate-pulse font-medium">Saved</span>
                      )}
                      
                      {/* Enabled Toggle */}
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={(e) => handleUpdateRule(acc.id, { enabled: e.target.checked })}
                          className="sr-only peer"
                        />
                        <div className="w-8 h-4 bg-gray-700 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-blue-600"></div>
                      </label>
                    </div>
                  </div>

                  {/* Rule options (card greys out when disabled, but is interactive) */}
                  <div className="space-y-4 text-xs">
                    {/* Notify only for primary inbox */}
                    <div className="flex items-start justify-between">
                      <div className="space-y-0.5 text-left">
                        <p className="font-semibold text-gray-200">Notify for Primary inbox only</p>
                        <p className="text-[11px] text-gray-500">Silence notifications for social/updates categories</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={rule.allowedCategories.length === 1 && rule.allowedCategories.includes('primary')}
                        onChange={(e) => {
                          const cats: EmailCategory[] = e.target.checked
                            ? ['primary']
                            : ['primary', 'promotions', 'updates', 'social', 'other'];
                          handleUpdateRule(acc.id, { allowedCategories: cats });
                        }}
                        className="rounded border-gray-700 bg-[#222] text-blue-600 focus:ring-0 focus:ring-offset-0"
                      />
                    </div>

                    {/* VIP ONLY TOGGLE */}
                    <div className="flex items-start justify-between border-t border-[#202020] pt-4">
                      <div className="space-y-0.5 text-left">
                        <p className="font-semibold text-gray-200">VIP Senders Only</p>
                        <p className="text-[11px] text-gray-500">Only notify when emails are received from VIP addresses</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={rule.vipOnly}
                        onChange={(e) => handleUpdateRule(acc.id, { vipOnly: e.target.checked })}
                        className="rounded border-gray-700 bg-[#222] text-blue-600 focus:ring-0 focus:ring-offset-0"
                      />
                    </div>

                    {/* VIP list */}
                    {rule.vipOnly && (
                      <div className="pl-4 space-y-2 animate-fade-in text-left">
                        <div className="flex items-center space-x-2">
                          <input
                            type="email"
                            placeholder="Add VIP email..."
                            value={newVipEmail[acc.id] || ''}
                            onChange={(e) => setNewVipEmail((prev) => ({ ...prev, [acc.id]: e.target.value }))}
                            onKeyDown={(e) => e.key === 'Enter' && handleAddVip(acc.id)}
                            className="bg-[#202020] border border-[#2a2a2a] rounded px-2.5 py-1 text-xs text-white focus:outline-none focus:border-blue-600 flex-1 max-w-xs"
                          />
                          <button
                            onClick={() => handleAddVip(acc.id)}
                            className="bg-blue-600 hover:bg-blue-700 text-white font-semibold text-[11px] px-3 py-1 rounded transition"
                          >
                            Add
                          </button>
                        </div>

                        {rule.vipSenders.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {rule.vipSenders.map((vip) => (
                              <span
                                key={vip}
                                className="flex items-center bg-[#252525] border border-[#333] text-gray-300 text-[10px] px-2 py-0.5 rounded-full"
                              >
                                {vip}
                                <button
                                  onClick={() => handleRemoveVip(acc.id, vip)}
                                  className="ml-1 text-gray-500 hover:text-red-500 font-bold text-[10px] focus:outline-none"
                                >
                                  ×
                                </button>
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[10px] text-gray-600 italic">No VIP senders added yet.</p>
                        )}
                      </div>
                    )}

                    {/* QUIET HOURS TOGGLE */}
                    <div className="flex items-start justify-between border-t border-[#202020] pt-4">
                      <div className="space-y-0.5 text-left">
                        <p className="font-semibold text-gray-200">Quiet Hours</p>
                        <p className="text-[11px] text-gray-500">Mute notifications during specific hours of the day</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={rule.quietHoursEnabled}
                        onChange={(e) => handleUpdateRule(acc.id, { quietHoursEnabled: e.target.checked })}
                        className="rounded border-gray-700 bg-[#222] text-blue-600 focus:ring-0 focus:ring-offset-0"
                      />
                    </div>

                    {/* Quiet Hours pickers */}
                    {rule.quietHoursEnabled && (
                      <div className="pl-4 flex items-center space-x-4 animate-fade-in">
                        <div className="flex items-center space-x-1.5">
                          <span className="text-[10px] text-gray-500">From</span>
                          <input
                            type="time"
                            value={rule.quietHoursStart}
                            onChange={(e) => handleUpdateRule(acc.id, { quietHoursStart: e.target.value })}
                            className="bg-[#202020] border border-[#2a2a2a] rounded px-2 py-1 text-xs text-white focus:outline-none"
                          />
                        </div>
                        <div className="flex items-center space-x-1.5">
                          <span className="text-[10px] text-gray-500">Until</span>
                          <input
                            type="time"
                            value={rule.quietHoursEnd}
                            onChange={(e) => handleUpdateRule(acc.id, { quietHoursEnd: e.target.value })}
                            className="bg-[#202020] border border-[#2a2a2a] rounded px-2 py-1 text-xs text-white focus:outline-none"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* SECTION 3: APP PREFERENCES */}
        <section className="space-y-4">
          <h2 className="text-sm font-bold text-gray-400 uppercase tracking-wider">App Preferences</h2>
          <div className="bg-[#161616] border border-[#2a2a2a] rounded-lg p-5 space-y-4 shadow-sm text-xs">
            {/* Theme Toggle */}
            <div className="flex items-center justify-between">
              <div className="space-y-0.5 text-left">
                <p className="font-semibold text-gray-200">Theme mode</p>
                <p className="text-[11px] text-gray-500">Toggle between Light and Dark interface modes</p>
              </div>
              <button
                onClick={handleToggleTheme}
                className="bg-[#202020] hover:bg-[#282828] text-white font-semibold px-3 py-1.5 rounded border border-[#2a2a2a] transition flex items-center space-x-1.5"
              >
                {theme === 'dark' ? (
                  <>
                    <svg className="h-3.5 w-3.5 text-yellow-500 fill-current" viewBox="0 0 24 24">
                      <path d="M12 7c-2.76 0-5 2.24-5 5s2.24 5 5 5 5-2.24 5-5-2.24-5-5-5zM2 13h2c.55 0 1-.45 1-1s-.45-1-1-1H2c-.55 0-1 .45-1 1s.45 1 1 1zm18 0h2c.55 0 1-.45 1-1s-.45-1-1-1h-2c-.55 0-1 .45-1 1s.45 1 1 1zM11 2v2c0 .55.45 1 1 1s1-.45 1-1V2c0-.55-.45-1-1-1s-1 .45-1 1zm0 18v2c0 .55.45 1 1 1s1-.45 1-1v-2c0-.55-.45-1-1-1s-1 .45-1 1zM5.99 4.58c-.39-.39-1.03-.39-1.41 0s-.39 1.03 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0s.39-1.03 0-1.41L5.99 4.58zm12.37 12.37c-.39-.39-1.03-.39-1.41 0s-.39 1.03 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0s.39-1.03 0-1.41l-1.06-1.06zm1.06-12.37c-.39-.39-1.02-.39-1.41 0l-1.06 1.06c-.39.38-.39 1.02 0 1.41s1.02.39 1.41 0l1.06-1.06c.39-.38.39-1.02 0-1.41zm-12.37 12.37c-.39-.39-1.02-.39-1.41 0l-1.06 1.06c-.39.38-.39 1.02 0 1.41s1.02.39 1.41 0l1.06-1.06c.39-.38.39-1.02 0-1.41z"/>
                    </svg>
                    <span>Dark</span>
                  </>
                ) : (
                  <>
                    <svg className="h-3.5 w-3.5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
                    </svg>
                    <span>Light</span>
                  </>
                )}
              </button>
            </div>

            {/* Poll Interval Selection */}
            <div className="flex items-center justify-between border-t border-[#202020] pt-4">
              <div className="space-y-0.5 text-left">
                <p className="font-semibold text-gray-200">Secondary sync interval</p>
                <p className="text-[11px] text-gray-500">How often the app checks for new mail on secondary accounts</p>
              </div>
              <select
                value={pollInterval}
                onChange={(e) => handleChangePollInterval(Number(e.target.value))}
                className="bg-[#202020] border border-[#2a2a2a] rounded px-2.5 py-1.5 text-xs text-white focus:outline-none cursor-pointer"
              >
                <option value={30}>30 seconds</option>
                <option value={60}>1 minute</option>
                <option value={120}>2 minutes</option>
                <option value={300}>5 minutes</option>
              </select>
            </div>

            {/* Compact Rows checkbox */}
            <div className="flex items-center justify-between border-t border-[#202020] pt-4">
              <div className="space-y-0.5 text-left">
                <p className="font-semibold text-gray-200">Compact email rows</p>
                <p className="text-[11px] text-gray-500">Reduce list row height and hide email snippets</p>
              </div>
              <input
                type="checkbox"
                checked={compactRows}
                onChange={handleToggleCompactRows}
                className="rounded border-gray-700 bg-[#222] text-blue-600 focus:ring-0 focus:ring-offset-0"
              />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
