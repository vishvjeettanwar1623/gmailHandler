import React from 'react';
import Link from 'next/link';
import { Account } from '@/types';

export default function AccountHealthBadge({ account }: { account: Account }) {
  return (
    <Link 
      href="/settings" 
      title={account.healthMessage || 'Sync issue - click to resolve'}
      className="text-amber-500 hover:text-amber-400 ml-2 text-sm flex items-center justify-center cursor-pointer"
      onClick={(e) => {
        // Prevent clicking this from selecting the account row in the sidebar
        e.stopPropagation();
      }}
    >
      <span>⚠</span>
    </Link>
  );
}
