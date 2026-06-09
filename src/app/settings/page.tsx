'use client';

import React, { useEffect, useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useAccountStore } from '@/store/accountStore';
import { addAccount as triggerOAuthFlow, updateAccountColor, cancelOAuth } from '@/lib/accounts';
import { getNotificationRule, saveNotificationRule } from '@/lib/notifications';
import { invoke } from '@tauri-apps/api/core';
import { NotificationRule, EmailCategory, AccountColor } from '@/types';
import { useToast } from '@/store/toastStore';
import { getTemplates, createTemplate, updateTemplate, deleteTemplate, Template } from '@/lib/templates';
import {
  saveOpenRouterKey,
  getOpenRouterKey,
  deleteOpenRouterKey,
  getAiSettings,
  saveAiSettings
} from '@/lib/ai';
import { getScheduledEmails, cancelScheduledEmail } from '@/lib/gmail';
import { AiSettings, ScheduledEmail } from '@/types';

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

  // Color picker action
  const { setAccountColor } = useAccountStore();

  // Templates state
  const [templates, setTemplates] = useState<Template[]>([]);
  const [editingTemplate, setEditingTemplate] = useState<Template | null>(null);
  const [isAddingTemplate, setIsAddingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [templateBody, setTemplateBody] = useState('');
  const [confirmDeleteTemplateId, setConfirmDeleteTemplateId] = useState<string | null>(null);

  // Debounce refs for auto-saving rules
  const saveDebounceRefs = useRef<Record<string, NodeJS.Timeout>>({});

  // AI Settings state
  const [openRouterKey, setOpenRouterKey] = useState('');
  const [isKeySaved, setIsKeySaved] = useState(false);
  const [revealKey, setRevealKey] = useState(false);
  const [maskedKeyPlaceholder, setMaskedKeyPlaceholder] = useState('');
  
  // Per-account AI settings: Record<accountId, AiSettings>
  const [aiSettings, setAiSettings] = useState<Record<string, AiSettings>>({});
  const [aiSavedIndicators, setAiSavedIndicators] = useState<Record<string, boolean>>({});
  
  // Scheduled emails state
  const [scheduledEmails, setScheduledEmails] = useState<ScheduledEmail[]>([]);
  const [isLoadingScheduled, setIsLoadingScheduled] = useState(false);

  // Debounce refs for auto-saving AI settings
  const aiSaveDebounceRefs = useRef<Record<string, NodeJS.Timeout>>({});

  const loadScheduledEmails = async () => {
    setIsLoadingScheduled(true);
    try {
      const list = await getScheduledEmails();
      setScheduledEmails(list);
    } catch (err) {
      console.error('Failed to load scheduled emails:', err);
    } finally {
      setIsLoadingScheduled(false);
    }
  };

  const formatScheduledTime = (timestamp: number) => {
    const date = new Date(timestamp * 1000);
    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    
    const wday = weekdays[date.getDay()];
    const day = date.getDate();
    const month = months[date.getMonth()];
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    
    return `${wday} ${day} ${month} at ${hours}:${minutes}`;
  };

  // Load Templates
  useEffect(() => {
    getTemplates()
      .then(setTemplates)
      .catch((err) => console.error('Failed to load templates:', err));
  }, []);

  // Load AI Settings and Scheduled Emails on mount/accounts change
  useEffect(() => {
    // Load OpenRouter Key
    getOpenRouterKey()
      .then((key) => {
        if (key) {
          setIsKeySaved(true);
          setOpenRouterKey(key);
          const last4 = key.slice(-4);
          setMaskedKeyPlaceholder(`sk-or-••••••••••••${last4}`);
        }
      })
      .catch((err) => console.error('Failed to load OpenRouter key:', err));

    // Load AI settings for all accounts
    accounts.forEach(async (acc) => {
      try {
        const settings = await getAiSettings(acc.id);
        setAiSettings((prev) => ({ ...prev, [acc.id]: settings }));
      } catch (err) {
        console.error(`Failed to get AI settings for ${acc.email}:`, err);
      }
    });

    // Load Scheduled Emails
    loadScheduledEmails();
  }, [accounts]);

  // Listen to scheduled send failures and refresh
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    import('@tauri-apps/api/event').then(({ listen }) => {
      listen('scheduled_send_failed', () => {
        loadScheduledEmails();
      }).then((fn) => {
        unlisten = fn;
      });
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleSaveKey = async () => {
    if (!openRouterKey.trim()) {
      addToast('Please enter a valid API key.');
      return;
    }
    try {
      await saveOpenRouterKey(openRouterKey.trim());
      setIsKeySaved(true);
      const last4 = openRouterKey.trim().slice(-4);
      setMaskedKeyPlaceholder(`sk-or-••••••••••••${last4}`);
      addToast('OpenRouter API key saved ✓');
    } catch (err) {
      console.error('Failed to save OpenRouter key:', err);
      addToast('Failed to save OpenRouter key');
    }
  };

  const handleRemoveKey = async () => {
    try {
      await deleteOpenRouterKey();
      setIsKeySaved(false);
      setOpenRouterKey('');
      setRevealKey(false);
      addToast('OpenRouter API key removed');
    } catch (err) {
      console.error('Failed to remove OpenRouter key:', err);
      addToast('Failed to remove OpenRouter key');
    }
  };

  const triggerAutoSaveAiSettings = (updatedSettings: AiSettings) => {
    const accId = updatedSettings.accountId;
    if (aiSaveDebounceRefs.current[accId]) {
      clearTimeout(aiSaveDebounceRefs.current[accId]);
    }

    aiSaveDebounceRefs.current[accId] = setTimeout(async () => {
      try {
        await saveAiSettings(updatedSettings);
        setAiSavedIndicators((prev) => ({ ...prev, [accId]: true }));
        setTimeout(() => {
          setAiSavedIndicators((prev) => ({ ...prev, [accId]: false }));
        }, 2000);
      } catch (err) {
        console.error('Failed to auto-save AI settings:', err);
        addToast(`Failed to save AI settings for ${accounts.find(a => a.id === accId)?.email}`);
      }
    }, 500); // 500ms
  };

  const handleUpdateAiSettings = (accountId: string, updates: Partial<AiSettings>) => {
    const currentSettings = aiSettings[accountId] || {
      accountId,
      aiFilterEnabled: false,
      aiDraftEnabled: false,
      model: 'openai/gpt-4o-mini',
    };

    const updatedSettings = { ...currentSettings, ...updates };
    setAiSettings((prev) => ({ ...prev, [accountId]: updatedSettings }));
    triggerAutoSaveAiSettings(updatedSettings);
  };

  const handleCancelScheduled = async (id: string) => {
    try {
      await cancelScheduledEmail(id);
      setScheduledEmails((prev) => prev.filter((item) => item.id !== id));
      addToast('Scheduled email cancelled');
    } catch (err) {
      console.error('Failed to cancel scheduled email:', err);
      addToast('Failed to cancel scheduled email');
    }
  };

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

  // Color picker handler
  const handleColorChange = async (accountId: string, color: AccountColor) => {
    try {
      await updateAccountColor(accountId, color);
      setAccountColor(accountId, color);
      addToast('Color updated ✓');
    } catch (err) {
      console.error('Failed to update color:', err);
      addToast('Failed to update color');
    }
  };

  // Templates CRUD handlers
  const handleSaveTemplate = async () => {
    if (!templateName.trim() || !templateBody.trim()) {
      addToast('Name and body are required');
      return;
    }
    if (templateName.length > 60) {
      addToast('Name must be 60 characters or less');
      return;
    }

    try {
      if (editingTemplate) {
        await updateTemplate(editingTemplate.id, templateName, templateBody);
        setTemplates((prev) =>
          prev.map((t) =>
            t.id === editingTemplate.id
              ? { ...t, name: templateName, body: templateBody, updatedAt: Date.now() }
              : t
          )
        );
        addToast('Template saved ✓');
      } else {
        const created = await createTemplate(templateName, templateBody);
        setTemplates((prev) => [...prev, created]);
        addToast('Template created ✓');
      }
      handleCancelTemplateForm();
    } catch (err) {
      console.error(err);
      addToast('Failed to save template');
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      await deleteTemplate(id);
      setTemplates((prev) => prev.filter((t) => t.id !== id));
      setConfirmDeleteTemplateId(null);
      addToast('Template deleted');
    } catch (err) {
      console.error(err);
      addToast('Failed to delete template');
    }
  };

  const handleStartEditTemplate = (t: Template) => {
    setEditingTemplate(t);
    setTemplateName(t.name);
    setTemplateBody(t.body);
    setIsAddingTemplate(true);
  };

  const handleCancelTemplateForm = () => {
    setEditingTemplate(null);
    setIsAddingTemplate(false);
    setTemplateName('');
    setTemplateBody('');
  };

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
      const errMsg = String(err);
      if (errMsg.includes('cancelled') || errMsg.includes('Cancel') || errMsg.includes('cancel')) {
        addToast('Authentication cancelled');
      } else {
        addToast('Failed to connect Google Account');
      }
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

                  {/* Color Picker Row */}
                  <div className="flex flex-col space-y-1.5 border-t border-[#202020] pt-3 text-left">
                    <span className="text-[10px] text-gray-500 font-semibold uppercase tracking-wider">Account Color</span>
                    <div className="flex flex-wrap gap-2">
                      {(Object.keys(COLOR_MAP) as AccountColor[]).map((c) => {
                        const isSelected = acc.color === c;
                        return (
                          <button
                            key={c}
                            onClick={() => handleColorChange(acc.id, c)}
                            style={{ backgroundColor: COLOR_MAP[c] }}
                            className={`w-6 h-6 rounded-full transition-all focus:outline-none relative ${
                              isSelected
                                ? 'ring-2 ring-white ring-offset-2 ring-offset-[#161616]'
                                : 'hover:scale-110 opacity-70 hover:opacity-100'
                            }`}
                            title={c}
                          />
                        );
                      })}
                    </div>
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

            {isAddingAccount ? (
              <div className="flex gap-2 w-full">
                <button
                  disabled
                  className="flex-1 py-2.5 border border-[#333333] text-xs text-gray-400 rounded-lg flex items-center justify-center space-x-1.5 cursor-not-allowed bg-[#161616]"
                >
                  <svg className="animate-spin h-3.5 w-3.5 text-white mr-1" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  <span>Connecting...</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await cancelOAuth();
                    } catch (e) {
                      console.error("Failed to cancel OAuth flow", e);
                    }
                  }}
                  className="px-4 py-2.5 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                onClick={handleAddAccount}
                className="w-full py-2.5 border border-dashed border-[#333333] hover:border-gray-500 text-xs text-gray-400 hover:text-white rounded-lg transition-colors flex items-center justify-center space-x-1.5"
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                </svg>
                <span>Add another account</span>
              </button>
            )}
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

        {/* SECTION 4: QUICK REPLY TEMPLATES */}
        <section className="space-y-4">
          <h2 className="text-sm font-bold text-gray-400 uppercase tracking-wider">Quick Reply Templates</h2>
          
          {isAddingTemplate ? (
            <div className="bg-[#161616] border border-[#2a2a2a] rounded-lg p-5 space-y-4 shadow-sm text-left">
              <h3 className="text-xs font-bold text-white uppercase tracking-wider">
                {editingTemplate ? 'Edit Template' : 'Add New Template'}
              </h3>
              
              <div className="space-y-3">
                <div className="flex flex-col space-y-1">
                  <label className="text-[10px] text-gray-500 font-semibold uppercase">Name (Max 60 chars)</label>
                  <input
                    type="text"
                    maxLength={60}
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    placeholder="e.g. Thanks for reaching out"
                    className="bg-[#202020] border border-[#2a2a2a] rounded px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-600"
                  />
                </div>
                
                <div className="flex flex-col space-y-1">
                  <label className="text-[10px] text-gray-500 font-semibold uppercase">Body</label>
                  <textarea
                    value={templateBody}
                    onChange={(e) => setTemplateBody(e.target.value)}
                    placeholder="e.g. Thank you for your message. I'll get back to you shortly."
                    rows={4}
                    className="bg-[#202020] border border-[#2a2a2a] rounded px-3 py-2 text-xs text-white focus:outline-none focus:border-blue-600 resize-none leading-relaxed"
                  />
                </div>
              </div>
              
              <div className="flex justify-end space-x-2 pt-2">
                <button
                  onClick={handleCancelTemplateForm}
                  className="px-3 py-1.5 rounded border border-[#2a2a2a] hover:bg-[#202020] text-xs font-semibold text-gray-400 hover:text-white transition"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveTemplate}
                  className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white transition"
                >
                  Save
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-[#161616] border border-[#2a2a2a] rounded-lg p-5 space-y-4 shadow-sm">
              {templates.length > 0 ? (
                <div className="divide-y divide-[#202020] text-left">
                  {templates.map((t) => (
                    <div key={t.id} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between">
                      <div className="flex-1 min-w-0 pr-4">
                        <p className="font-bold text-xs text-white truncate">{t.name}</p>
                        <p className="text-[11px] text-gray-500 truncate mt-0.5">{t.body}</p>
                      </div>
                      
                      <div className="flex items-center space-x-3 flex-shrink-0">
                        {confirmDeleteTemplateId === t.id ? (
                          <div className="flex items-center space-x-2">
                            <span className="text-[10px] text-red-500">Delete?</span>
                            <button
                              onClick={() => handleDeleteTemplate(t.id)}
                              className="bg-red-600 hover:bg-red-700 text-white text-[10px] font-semibold px-2 py-0.5 rounded transition"
                            >
                              Yes
                            </button>
                            <button
                              onClick={() => setConfirmDeleteTemplateId(null)}
                              className="border border-[#2a2a2a] text-gray-400 hover:text-white text-[10px] font-semibold px-2 py-0.5 rounded transition"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              onClick={() => handleStartEditTemplate(t)}
                              className="text-gray-400 hover:text-white p-1 rounded hover:bg-[#202020] transition-colors"
                              title="Edit Template"
                            >
                              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                              </svg>
                            </button>
                            <button
                              onClick={() => setConfirmDeleteTemplateId(t.id)}
                              className="text-gray-400 hover:text-red-500 p-1 rounded hover:bg-[#202020] transition-colors"
                              title="Delete Template"
                            >
                              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                              </svg>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="py-4 text-center text-xs text-gray-600 italic">
                  No reply templates saved yet.
                </div>
              )}
              
              <button
                onClick={() => setIsAddingTemplate(true)}
                className="w-full py-2 border border-dashed border-[#333333] hover:border-gray-500 text-xs text-gray-400 hover:text-white rounded-lg transition-colors flex items-center justify-center space-x-1"
              >
                <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                </svg>
                <span>Add Template</span>
              </button>
            </div>
          )}
        </section>

        {/* SECTION 5: AI & AUTOMATION */}
        <section className="space-y-4">
          <h2 className="text-sm font-bold text-gray-400 uppercase tracking-wider">AI & Automation</h2>
          <div className="bg-[#161616] border border-[#2a2a2a] rounded-lg p-5 space-y-6 shadow-sm">
            {/* OpenRouter key sub-section */}
            <div className="space-y-2 text-xs text-left">
              <label className="font-bold text-white uppercase tracking-wider text-[10px] text-gray-400">OpenRouter API Key</label>
              
              {isKeySaved ? (
                <div className="flex items-center space-x-2">
                  <div className="relative flex-1 max-w-md">
                    <input
                      type={revealKey ? "text" : "password"}
                      value={revealKey ? openRouterKey : maskedKeyPlaceholder}
                      readOnly
                      className="bg-[#202020] border border-[#2a2a2a] rounded px-3 py-2 text-xs text-white focus:outline-none w-full pr-10 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setRevealKey(!revealKey)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white"
                    >
                      {revealKey ? (
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                        </svg>
                      ) : (
                        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                          <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                        </svg>
                      )}
                    </button>
                  </div>
                  <button
                    onClick={handleRemoveKey}
                    className="bg-red-950/20 hover:bg-red-900/40 text-red-400 font-semibold text-xs px-4 py-2 rounded border border-red-500/30 transition"
                  >
                    Remove key
                  </button>
                </div>
              ) : (
                <div className="flex items-center space-x-2">
                  <input
                    type="password"
                    placeholder="sk-or-..."
                    value={openRouterKey}
                    onChange={(e) => setOpenRouterKey(e.target.value)}
                    className="bg-[#202020] border border-[#2a2a2a] rounded px-3 py-2 text-xs text-white focus:outline-none flex-1 max-w-md focus:border-blue-600 focus:ring-1 focus:ring-blue-600 font-mono"
                  />
                  <button
                    onClick={handleSaveKey}
                    className="bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs px-4 py-2 rounded transition"
                  >
                    Save key
                  </button>
                </div>
              )}
              
              <p className="text-[11px] text-gray-500 max-w-lg mt-1 leading-normal">
                Your API key is stored in your OS keychain alongside your Gmail tokens. It is never sent anywhere except directly to OpenRouter.
              </p>
            </div>

            {/* Per-account settings */}
            <div className="border-t border-[#202020] pt-6 space-y-4">
              <label className="font-bold text-white uppercase tracking-wider text-[10px] text-gray-400 block text-left">Per-account configurations</label>
              
              {accounts.map((acc) => {
                const settings = aiSettings[acc.id] || {
                  accountId: acc.id,
                  aiFilterEnabled: false,
                  aiDraftEnabled: false,
                  model: 'openai/gpt-4o-mini',
                };
                const isSaved = aiSavedIndicators[acc.id];

                return (
                  <div
                    key={acc.id}
                    className={`bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-5 space-y-4 shadow-sm transition-opacity duration-300 ${
                      !isKeySaved ? 'opacity-50' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between border-b border-[#202020] pb-3">
                      <div className="flex items-center space-x-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: COLOR_MAP[acc.color] }}
                        />
                        <span className="font-bold text-xs text-white truncate max-w-xs">{acc.email}</span>
                      </div>
                      {isSaved && (
                        <span className="text-[10px] text-green-500 animate-pulse font-medium">Saved</span>
                      )}
                    </div>

                    <div className="space-y-4 text-xs">
                      {/* Smart Notifications Toggle */}
                      <div className="flex items-start justify-between">
                        <div className="space-y-0.5 text-left pr-4">
                          <p className="font-semibold text-gray-200">Smart notifications</p>
                          <p className="text-[11px] text-gray-500">
                            Uses AI to filter out unimportant emails before notifying you. Requires OpenRouter key.
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          disabled={!isKeySaved}
                          checked={settings.aiFilterEnabled}
                          onChange={(e) => handleUpdateAiSettings(acc.id, { aiFilterEnabled: e.target.checked })}
                          className="rounded border-gray-700 bg-[#222] text-blue-600 focus:ring-0 focus:ring-offset-0 disabled:opacity-50 disabled:cursor-not-allowed"
                        />
                      </div>

                      {/* AI Draft Replies Toggle */}
                      <div className="flex items-start justify-between border-t border-[#202020] pt-4">
                        <div className="space-y-0.5 text-left pr-4">
                          <p className="font-semibold text-gray-200">AI draft replies</p>
                          <p className="text-[11px] text-gray-500">Adds a &apos;Draft with AI&apos; button in the reading pane.</p>
                        </div>
                        <input
                          type="checkbox"
                          disabled={!isKeySaved}
                          checked={settings.aiDraftEnabled}
                          onChange={(e) => handleUpdateAiSettings(acc.id, { aiDraftEnabled: e.target.checked })}
                          className="rounded border-gray-700 bg-[#222] text-blue-600 focus:ring-0 focus:ring-offset-0 disabled:opacity-50 disabled:cursor-not-allowed"
                        />
                      </div>

                      {/* Model Selector dropdown */}
                      {(settings.aiFilterEnabled || settings.aiDraftEnabled) && (
                        <div className="flex flex-col space-y-1.5 border-t border-[#202020] pt-4 text-left animate-fade-in">
                          <div className="flex items-center justify-between">
                            <div className="space-y-0.5">
                              <label className="font-semibold text-gray-200">Model</label>
                              <p className="text-[11px] text-gray-500">
                                Different models have different speeds and costs. Check openrouter.ai for pricing.
                              </p>
                            </div>
                            <select
                              disabled={!isKeySaved}
                              value={settings.model}
                              onChange={(e) => handleUpdateAiSettings(acc.id, { model: e.target.value })}
                              className="bg-[#202020] border border-[#2a2a2a] rounded px-2.5 py-1.5 text-xs text-white focus:outline-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <option value="openai/gpt-4o-mini">openai/gpt-4o-mini (default)</option>
                              <option value="openai/gpt-4o">openai/gpt-4o</option>
                              <option value="anthropic/claude-haiku-4-5">anthropic/claude-haiku-4-5</option>
                              <option value="anthropic/claude-sonnet-4-5">anthropic/claude-sonnet-4-5</option>
                              <option value="google/gemini-flash-1.5">google/gemini-flash-1.5</option>
                            </select>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 6: SCHEDULED TO SEND */}
        <section className="space-y-4">
          <h2 className="text-sm font-bold text-gray-400 uppercase tracking-wider">Scheduled to send</h2>
          <div className="bg-[#161616] border border-[#2a2a2a] rounded-lg p-5 space-y-4 shadow-sm">
            {isLoadingScheduled ? (
              <div className="py-4 text-center text-xs text-gray-500 animate-pulse">
                Loading scheduled emails...
              </div>
            ) : scheduledEmails.length > 0 ? (
              <div className="divide-y divide-[#202020] text-left">
                {scheduledEmails.map((item) => (
                  <div key={item.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between text-xs">
                    <div className="flex-1 min-w-0 pr-4 space-y-1">
                      <p className="font-bold text-white truncate">
                        To: {item.toAddresses.join(', ')}
                      </p>
                      <p className="text-gray-300 truncate font-semibold">
                        Subject: {item.subject || '(No Subject)'}
                      </p>
                      <p className="text-[11px] text-gray-500 font-medium">
                        Scheduled for {formatScheduledTime(item.sendAt)}
                      </p>
                    </div>
                    <button
                      onClick={() => handleCancelScheduled(item.id)}
                      className="bg-red-950/20 hover:bg-red-900/40 text-red-400 font-semibold text-[11px] px-3 py-1.5 rounded border border-red-500/20 transition flex-shrink-0"
                    >
                      Cancel
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-4 text-center text-xs text-gray-600 italic">
                No emails scheduled
              </div>
            )}
          </div>
        </section>

        {/* SECTION 5: KEYBOARD SHORTCUTS */}
        <section className="space-y-4">
          <details className="group bg-[#161616] border border-[#2a2a2a] rounded-lg p-5 shadow-sm text-xs cursor-pointer">
            <summary className="flex items-center justify-between font-bold text-gray-400 uppercase tracking-wider select-none focus:outline-none">
              <span>Keyboard Shortcuts</span>
              <svg className="h-4 w-4 transform group-open:rotate-180 transition-transform text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </summary>
            <div className="mt-4 space-y-2 text-gray-300 pointer-events-none cursor-default">
              <div className="flex justify-between py-1 border-b border-[#202020] items-center">
                <span>Focus search bar</span>
                <kbd className="bg-[#2a2a2a] px-1.5 py-0.5 rounded text-[10px] border border-[#333] font-mono">Cmd/Ctrl + F</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-[#202020] items-center">
                <span>Compose new email</span>
                <kbd className="bg-[#2a2a2a] px-1.5 py-0.5 rounded text-[10px] border border-[#333] font-mono">Cmd/Ctrl + N</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-[#202020] items-center">
                <span>Select next email</span>
                <kbd className="bg-[#2a2a2a] px-1.5 py-0.5 rounded text-[10px] border border-[#333] font-mono">Arrow Down</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-[#202020] items-center">
                <span>Select previous email</span>
                <kbd className="bg-[#2a2a2a] px-1.5 py-0.5 rounded text-[10px] border border-[#333] font-mono">Arrow Up</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-[#202020] items-center">
                <span>Open selected email</span>
                <kbd className="bg-[#2a2a2a] px-1.5 py-0.5 rounded text-[10px] border border-[#333] font-mono">Enter</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-[#202020] items-center">
                <span>Toggle read status</span>
                <kbd className="bg-[#2a2a2a] px-1.5 py-0.5 rounded text-[10px] border border-[#333] font-mono">e</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-[#202020] items-center">
                <span>Toggle star status</span>
                <kbd className="bg-[#2a2a2a] px-1.5 py-0.5 rounded text-[10px] border border-[#333] font-mono">s</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-[#202020] items-center">
                <span>Open snooze popover</span>
                <kbd className="bg-[#2a2a2a] px-1.5 py-0.5 rounded text-[10px] border border-[#333] font-mono">z</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-[#202020] items-center">
                <span>Move to trash</span>
                <kbd className="bg-[#2a2a2a] px-1.5 py-0.5 rounded text-[10px] border border-[#333] font-mono">Backspace / Delete</kbd>
              </div>
            </div>
          </details>
        </section>
      </div>
    </div>
  );
}
