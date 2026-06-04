// CategoryTabs.tsx
// Primary / Promotions / Updates / Social tabs above the mail list.

'use client';

import React from 'react';
import { useMailStore } from '@/store/mailStore';
import { Email, EmailCategory } from '@/types';

interface CategoryTabsProps {
  emails: Email[];
}

const CATEGORIES: { id: EmailCategory; label: string }[] = [
  { id: 'primary', label: 'Primary' },
  { id: 'promotions', label: 'Promotions' },
  { id: 'updates', label: 'Updates' },
  { id: 'social', label: 'Social' },
];

export default function CategoryTabs({ emails }: CategoryTabsProps) {
  const { activeCategory, setActiveCategory } = useMailStore();

  return (
    <div className="flex border-b border-[#2a2a2a] bg-[#111111] w-full">
      {CATEGORIES.map((cat) => {
        const isActive = activeCategory === cat.id;
        // Show a muted dot for Promotions, Updates, and Social if they have unread messages
        const hasUnread = cat.id !== 'primary' && emails.some((e) => e.category === cat.id && !e.isRead);

        return (
          <button
            key={cat.id}
            onClick={() => setActiveCategory(cat.id)}
            className={`flex-1 py-3 text-[10px] font-bold uppercase tracking-wider transition-all duration-200 relative border-b-2 focus:outline-none ${
              isActive
                ? 'border-[#1A56DB] text-white font-extrabold bg-[#181818]'
                : 'border-transparent text-gray-500 hover:text-gray-300 hover:bg-[#151515]'
            }`}
          >
            <span className="relative inline-flex items-center justify-center">
              {cat.label}
              {hasUnread && (
                <span className="ml-1.5 h-1.5 w-1.5 rounded-full bg-gray-500 inline-block animate-pulse" />
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
