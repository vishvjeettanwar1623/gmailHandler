'use client';

import React, { useEffect, useState, useRef } from 'react';
import { useMailStore } from '@/store/mailStore';
import { useAccountStore } from '@/store/accountStore';
import { searchEmails } from '@/lib/gmail';

export default function SearchBar() {
  const {
    activeAccountId,
    isSearching,
    setIsSearching,
    isSearchActive,
    searchQuery,
    setSearchQuery,
    setSearchResults,
    clearSearch,
  } = useMailStore();

  const { accounts } = useAccountStore();
  const activeAccount = accounts.find((a) => a.id === activeAccountId);
  
  const [localQuery, setLocalQuery] = useState(searchQuery);
  const inputRef = useRef<HTMLInputElement>(null);

  // Synchronize local state when query is cleared externally
  useEffect(() => {
    if (searchQuery === '') {
      setLocalQuery('');
    }
  }, [searchQuery]);

  // Debounced Search Logic
  useEffect(() => {
    if (!localQuery.trim()) {
      if (isSearchActive) {
        clearSearch();
      }
      return;
    }

    setSearchQuery(localQuery);
    setIsSearching(true);

    const delayDebounceFn = setTimeout(async () => {
      try {
        const results = await searchEmails(localQuery, activeAccountId, 40);
        setSearchResults(results);
      } catch (err) {
        console.error('Failed to search emails:', err);
      } finally {
        setIsSearching(false);
      }
    }, 400);

    return () => clearTimeout(delayDebounceFn);
  }, [localQuery, activeAccountId, setSearchQuery, setSearchResults, setIsSearching, clearSearch, isSearchActive]);

  const handleClear = () => {
    setLocalQuery('');
    clearSearch();
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      handleClear();
      inputRef.current?.blur();
      // Dispatch custom event to focus the mail list container if any
      const mailListEl = document.getElementById('axiom-mail-list-container');
      mailListEl?.focus();
    }
  };

  const placeholder = activeAccount ? `Search ${activeAccount.email}...` : 'Search all inboxes...';

  return (
    <div className="w-full px-4 py-2 border-b border-[#2a2a2a] bg-[#111111] flex items-center relative select-none">
      <div className="relative w-full flex items-center">
        {/* Search / Loader Icon */}
        <div className="absolute left-3 flex items-center pointer-events-none text-gray-500">
          {isSearching ? (
            <svg className="animate-spin h-4 w-4 text-blue-500" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
          ) : (
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          )}
        </div>

        {/* Input */}
        <input
          ref={inputRef}
          id="axiom-search-input"
          type="text"
          value={localQuery}
          onChange={(e) => setLocalQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="w-full bg-[#1c1c1c] text-xs text-white placeholder-gray-500 pl-10 pr-8 py-2 rounded-lg border border-[#2a2a2a] focus:outline-none focus:border-blue-600 transition-all font-sans"
        />

        {/* Clear Button */}
        {localQuery && (
          <button
            onClick={handleClear}
            className="absolute right-3 text-gray-500 hover:text-white transition-colors"
            title="Clear Search"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}
