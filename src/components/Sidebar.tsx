'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useAccountStore } from '@/store/accountStore';
import { useMailStore } from '@/store/mailStore';
import { addAccount as triggerOAuthFlow, cancelOAuth } from '@/lib/accounts';
import AccountHealthBadge from './AccountHealthBadge';
import ComposeButton from './ComposeButton';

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
  cyan: '#0891B2'
};

export default function Sidebar() {
  const { accounts, unreadCounts, addAccount } = useAccountStore();
  const { activeAccountId, setActiveAccount } = useMailStore();
  
  const [isAdding, setIsAdding] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAddAccount = async () => {
    setIsAdding(true);
    setErrorMsg(null);
    try {
      const newAccount = await triggerOAuthFlow();
      addAccount(newAccount);
    } catch (err) {
      console.error(err);
      const errMsg = String(err);
      if (errMsg.includes('cancelled') || errMsg.includes('Cancel') || errMsg.includes('cancel')) {
        setErrorMsg('Auth cancelled');
      } else {
        setErrorMsg('Auth failed — try again');
      }
      setTimeout(() => setErrorMsg(null), 5000);
    } finally {
      setIsAdding(false);
    }
  };

  const totalUnreadAll = Object.values(unreadCounts).reduce((a, b) => a + b, 0);

  return (
    <div className="w-[240px] h-full bg-[#111111] border-r border-[#2a2a2a] flex flex-col flex-shrink-0 select-none">
      {/* App Logo/Header */}
      <div className="p-4 border-b border-[#2a2a2a] flex items-center space-x-2">
        <svg className="h-6 w-6 text-blue-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 19v-8.93a2 2 0 01.89-1.664l8-5.333a2 2 0 012.22 0l8 5.333A2 2 0 0121 10.07V19M3 19a2 2 0 002 2h14a2 2 0 002-2M3 19l6.75-4.5M21 19l-6.75-4.5M3 10l6.75 4.5M21 10l-6.75 4.5m0 0l-2.25-1.5a2 2 0 00-2.22 0l-2.25 1.5" />
        </svg>
        <span className="font-bold text-lg text-white">Axiom Mail</span>
      </div>

      {/* Main Navigation */}
      <div className="flex-1 overflow-y-auto py-4 space-y-6">
        {/* Unified Inbox */}
        <div className="px-2">
          <button
            onClick={() => setActiveAccount(null)}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-sm font-medium transition ${
              activeAccountId === null
                ? 'bg-[#242424] text-white border-l-2 border-blue-600'
                : 'text-gray-400 hover:bg-[#1a1a1a] hover:text-white'
            }`}
          >
            <div className="flex items-center space-x-3">
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0a2 2 0 01-2 2H6a2 2 0 01-2-2m16 0l-3.586 3.586a2 2 0 01-2.828 0L6 13m12 2a2 2 0 01-2 2H8a2 2 0 01-2-2" />
              </svg>
              <span>All Inboxes</span>
            </div>
            {totalUnreadAll > 0 && (
              <span className="bg-[#2a2a2a] text-white px-2 py-0.5 rounded-full text-xs font-semibold">
                {totalUnreadAll}
              </span>
            )}
          </button>
        </div>

        {/* Accounts List */}
        <div className="space-y-1 px-2">
          <div className="px-3 text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">
            Accounts
          </div>
          {accounts.map((account) => {
            const isSelected = activeAccountId === account.id;
            const unread = unreadCounts[account.id] || 0;
            const accountColor = COLOR_MAP[account.color] || '#1A56DB';

            return (
              <button
                key={account.id}
                onClick={() => setActiveAccount(account.id)}
                style={
                  isSelected
                    ? { borderLeft: `2px solid ${accountColor}`, backgroundColor: '#242424' }
                    : {}
                }
                className={`w-full flex items-center justify-between px-3 py-2 rounded-md text-sm font-medium transition border-l-2 border-transparent ${
                  isSelected ? 'text-white' : 'text-gray-400 hover:bg-[#1a1a1a] hover:text-white'
                }`}
              >
                <div className="flex items-center space-x-3 min-w-0">
                  {/* Avatar or Initial Circle */}
                  {account.avatarUrl ? (
                    <img
                      src={account.avatarUrl}
                      alt={account.displayName}
                      className="w-7 h-7 rounded-full flex-shrink-0 object-cover"
                      style={{ border: `1.5px solid ${accountColor}` }}
                    />
                  ) : (
                    <div
                      style={{ backgroundColor: accountColor }}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-white text-xs font-bold flex-shrink-0"
                    >
                      {(account.displayName || account.email || '?').charAt(0).toUpperCase()}
                    </div>
                  )}

                  {/* Email & Display Name */}
                  <div className="flex flex-col items-start min-w-0 text-left">
                    <span className="text-xs font-semibold truncate w-full text-white">
                      {account.displayName}
                    </span>
                    <span className="text-[10px] text-gray-500 truncate w-full">
                      {account.email}
                    </span>
                  </div>
                </div>

                {/* Badges / Health Indicator */}
                <div className="flex items-center space-x-1">
                  {account.healthStatus !== 'ok' && (
                    <AccountHealthBadge account={account} />
                  )}
                  {unread > 0 && (
                    <span className="bg-[#2a2a2a] text-white px-2 py-0.5 rounded-full text-[10px] font-bold">
                      {unread}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Footer Area */}
      <div className="p-4 border-t border-[#2a2a2a] space-y-3">
        {/* Compose Button */}
        <ComposeButton />

        {/* Add Account Button */}
        {isAdding ? (
          <div className="flex gap-2 w-full">
            <button
              disabled
              className="flex-1 py-2 px-3 rounded bg-[#1a1a1a] border border-[#2a2a2a] text-gray-400 flex items-center justify-center space-x-2 text-xs font-medium cursor-not-allowed"
            >
              <svg className="animate-spin h-3.5 w-3.5 text-blue-600 mr-1" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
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
              className="px-2.5 py-2 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white text-xs font-semibold rounded transition-colors flex items-center justify-center"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            onClick={handleAddAccount}
            className="w-full py-2 px-4 rounded bg-[#1A56DB] text-white hover:bg-blue-700 transition font-medium text-sm flex items-center justify-center space-x-1"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
            </svg>
            <span>Add account</span>
          </button>
        )}

        {/* Error Message */}
        {errorMsg && (
          <div className="text-xs text-red-500 text-center animate-pulse">
            {errorMsg}
          </div>
        )}

        {/* Settings Navigation */}
        <div className="flex justify-between items-center pt-2">
          <Link
            href="/settings"
            className="text-gray-500 hover:text-white transition p-1.5 rounded hover:bg-[#1a1a1a]"
            title="Settings"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </Link>
          <span className="text-[10px] text-gray-600">v0.1.0</span>
        </div>
      </div>
    </div>
  );
}
