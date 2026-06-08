'use client';

import React, { useState } from 'react';
import { useAccountStore } from '@/store/accountStore';
import { addAccount as triggerOAuthFlow, cancelOAuth } from '@/lib/accounts';

export default function OnboardingPage() {
  const addAccount = useAccountStore((s) => s.addAccount);
  const [isConnecting, setIsConnecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleConnect = async () => {
    setIsConnecting(true);
    setErrorMsg(null);
    try {
      const newAccount = await triggerOAuthFlow();
      addAccount(newAccount);
    } catch (err) {
      console.error(err);
      const errMsg = String(err);
      if (errMsg.includes('cancelled') || errMsg.includes('Cancel') || errMsg.includes('cancel')) {
        setErrorMsg('Authentication cancelled');
      } else {
        setErrorMsg('Failed to connect account — please try again');
      }
    } finally {
      setIsConnecting(false);
    }
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-[#0f0f0f] text-[#f0f0f0] p-6 select-none">
      <div className="max-w-md w-full text-center space-y-8">
        {/* App Logo */}
        <div className="flex justify-center">
          <div className="bg-blue-600/10 p-4 rounded-full border border-blue-600/20">
            <svg className="h-16 w-16 text-blue-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 19v-8.93a2 2 0 01.89-1.664l8-5.333a2 2 0 012.22 0l8 5.333A2 2 0 0121 10.07V19M3 19a2 2 0 002 2h14a2 2 0 002-2M3 19l6.75-4.5M21 19l-6.75-4.5M3 10l6.75 4.5M21 10l-6.75 4.5m0 0l-2.25-1.5a2 2 0 00-2.22 0l-2.25 1.5" />
            </svg>
          </div>
        </div>

        {/* Title */}
        <div className="space-y-2">
          <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
            Axiom Mail
          </h1>
          <p className="text-base text-gray-400">
            One inbox for all your Gmail accounts.
          </p>
        </div>

        {/* Action Button */}
        <div className="space-y-4 pt-4">
          {isConnecting ? (
            <div className="flex gap-2 w-full">
              <button
                disabled
                className="flex-1 py-3 px-4 rounded-md bg-[#1a1a1a] border border-[#2a2a2a] text-gray-400 flex items-center justify-center space-x-3 text-sm font-semibold cursor-not-allowed"
              >
                <svg className="animate-spin h-5 w-5 text-blue-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                </svg>
                <span>Connecting to Google...</span>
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
                className="px-4 py-3 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white text-sm font-semibold rounded-md transition-colors flex items-center justify-center"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              onClick={handleConnect}
              className="w-full py-3 px-4 rounded-md bg-[#1A56DB] text-white hover:bg-blue-700 active:bg-blue-800 transition font-semibold text-sm shadow-lg shadow-blue-600/10 flex items-center justify-center space-x-2"
            >
              <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M12.24 10.285V14.4h6.887c-.648 2.41-2.519 4.113-6.886 4.113-4.673 0-8.481-3.696-8.481-8.52 0-4.823 3.808-8.52 8.48-8.52 2.138 0 4.088.756 5.614 2.22l3.195-3.195C18.172 1.34 15.42.36 12.24.36 5.836.36.48 5.716.48 12.12c0 6.404 5.356 11.76 11.76 11.76 6.68 0 11.109-4.7 11.109-11.3 0-.756-.07-1.3-.22-1.87v-4.43H12.24z"/>
              </svg>
              <span>Connect your first Gmail account</span>
            </button>
          )}

          {errorMsg && (
            <div className="text-sm text-red-500 font-medium">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Privacy Note */}
        <div className="pt-6 border-t border-[#2a2a2a]">
          <p className="text-xs text-gray-500 leading-normal max-w-xs mx-auto">
            Your tokens are stored in your OS keychain. Axiom Mail never sends your email data to any server.
          </p>
        </div>
      </div>
    </div>
  );
}
