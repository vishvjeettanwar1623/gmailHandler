'use client';

import React from 'react';
import { useRouter } from 'next/navigation';

export default function ComposeButton() {
  const router = useRouter();

  return (
    <button
      onClick={() => router.push('/compose')}
      className="w-full py-2 px-4 rounded bg-[#1A56DB] text-white hover:bg-blue-700 transition font-medium text-sm flex items-center justify-center space-x-2 shadow-md"
    >
      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
      </svg>
      <span>Compose</span>
    </button>
  );
}
