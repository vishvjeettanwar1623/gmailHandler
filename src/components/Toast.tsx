'use client';

import React, { useEffect } from 'react';
import { useToastStore, Toast as ToastType } from '@/store/toastStore';

export function ToastContainer() {
  const toasts = useToastStore((state) => state.toasts);

  return (
    <div className="fixed bottom-6 right-6 z-50 flex flex-col space-y-3 pointer-events-none max-w-sm w-full">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}

function ToastItem({ toast }: { toast: ToastType }) {
  const removeToast = useToastStore((state) => state.removeToast);

  useEffect(() => {
    const timer = setTimeout(() => {
      removeToast(toast.id);
    }, 3000);
    return () => clearTimeout(timer);
  }, [toast.id, removeToast]);

  return (
    <div className="pointer-events-auto flex w-full items-center justify-between space-x-4 rounded-lg border border-[#2a2a2a] bg-[#1a1a1a]/95 px-4 py-3 text-sm text-[#e0e0e0] shadow-lg backdrop-blur-md transition-all duration-300 animate-slide-in-right">
      <span className="flex-1 font-medium">{toast.message}</span>
      {toast.action && (
        <button
          onClick={() => {
            toast.action?.onClick();
            removeToast(toast.id);
          }}
          className="rounded text-xs font-semibold uppercase text-blue-500 hover:text-blue-400 transition-colors"
        >
          {toast.action.label}
        </button>
      )}
      <button
        onClick={() => removeToast(toast.id)}
        className="text-[#888888] hover:text-[#c0c0c0] transition-colors ml-2"
        aria-label="Close"
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
}
