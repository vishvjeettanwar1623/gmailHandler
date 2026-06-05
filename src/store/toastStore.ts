import { create } from 'zustand';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: string;
  message: string;
  action?: ToastAction;
  createdAt: number;
}

interface ToastState {
  toasts: Toast[];
  addToast: (message: string, action?: ToastAction) => void;
  removeToast: (id: string) => void;
}

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  addToast: (message, action) => {
    const id = Math.random().toString(36).substring(2, 9);
    const newToast: Toast = {
      id,
      message,
      action,
      createdAt: Date.now(),
    };
    set((state) => {
      // Keep max 3, so if we already have 3, remove the oldest one
      const currentToasts = state.toasts;
      const nextToasts = currentToasts.length >= 3
        ? [...currentToasts.slice(1), newToast]
        : [...currentToasts, newToast];
      return { toasts: nextToasts };
    });
  },
  removeToast: (id) => {
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    }));
  },
}));

export function useToast() {
  return useToastStore((state) => state.addToast);
}
