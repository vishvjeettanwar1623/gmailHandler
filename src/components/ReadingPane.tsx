// ReadingPane.tsx
'use client';

import React, { useEffect, useState, useRef } from 'react';
import { useMailStore } from '@/store/mailStore';
import { useAccountStore } from '@/store/accountStore';
import { fetchEmailBody, toggleStarred, snoozeEmail, generateDraftReply } from '@/lib/gmail';
import { getAiSettings } from '@/lib/ai';
import { Email, AiSettings } from '@/types';
import { useRouter } from 'next/navigation';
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

function formatFullDate(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  return date.toLocaleString('en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).replace(',', '');
}

export default function ReadingPane() {
  const { selectedEmailId, emails, setEmails, selectEmail, searchResults } = useMailStore();
  const { accounts } = useAccountStore();
  const router = useRouter();
  const addToast = useToast();
  
  const [emailDetails, setEmailDetails] = useState<Email | null>(null);
  const [isFetchingBody, setIsFetchingBody] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [customSnoozeDate, setCustomSnoozeDate] = useState('');
  const [aiSettings, setAiSettings] = useState<AiSettings | null>(null);
  const [isGeneratingAiDraft, setIsGeneratingAiDraft] = useState(false);
  const [emailDarkMode, setEmailDarkMode] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('axiom_email_dark_mode');
      return saved !== 'false';
    }
    return true;
  });

  const toggleEmailDarkMode = () => {
    setEmailDarkMode((prev) => {
      const next = !prev;
      localStorage.setItem('axiom_email_dark_mode', String(next));
      return next;
    });
  };

  const getSnoozePresets = () => {
    const presets: { label: string; time: Date }[] = [];
    const now = new Date();
    const currentHour = now.getHours();

    if (currentHour < 17) {
      // Later today (+3 hours)
      const laterToday = new Date(now.getTime() + 3 * 3600 * 1000);
      presets.push({ label: 'Later today (+3h)', time: laterToday });

      // This evening (18:00 today)
      const thisEvening = new Date(now);
      thisEvening.setHours(18, 0, 0, 0);
      presets.push({ label: 'This evening (18:00)', time: thisEvening });
    }

    // Tomorrow morning (08:00 tomorrow)
    const tomorrowMorning = new Date(now);
    tomorrowMorning.setDate(tomorrowMorning.getDate() + 1);
    tomorrowMorning.setHours(8, 0, 0, 0);
    presets.push({ label: 'Tomorrow morning (08:00)', time: tomorrowMorning });

    // Tomorrow evening (18:00 tomorrow)
    const tomorrowEvening = new Date(now);
    tomorrowEvening.setDate(tomorrowEvening.getDate() + 1);
    tomorrowEvening.setHours(18, 0, 0, 0);
    presets.push({ label: 'Tomorrow evening (18:00)', time: tomorrowEvening });

    // Next week (Monday at 08:00)
    const nextWeek = new Date(now);
    const daysUntilMonday = (8 - nextWeek.getDay()) % 7 || 7;
    nextWeek.setDate(nextWeek.getDate() + daysUntilMonday);
    nextWeek.setHours(8, 0, 0, 0);
    presets.push({ label: 'Next week (Monday 08:00)', time: nextWeek });

    return presets;
  };

  const handleSnooze = async (time: Date) => {
    if (!emailDetails) return;
    setSnoozeOpen(false);
    const snoozeSecs = Math.floor(time.getTime() / 1000);
    
    // Save current emails state for rollback
    const originalEmails = [...emails];
    
    // Optimistic Update
    setEmails(emails.filter((e) => e.id !== emailDetails.id));
    selectEmail(null);

    try {
      await snoozeEmail(emailDetails.id, emailDetails.accountId, snoozeSecs);
      addToast(`Snoozed until ${time.toLocaleString()}`);
    } catch (err) {
      console.error('Failed to snooze email:', err);
      addToast('Failed to snooze email');
      // Rollback
      setEmails(originalEmails);
      selectEmail(emailDetails.id);
    }
  };

  const handleCustomSnooze = () => {
    if (!customSnoozeDate) return;
    const date = new Date(customSnoozeDate);
    if (isNaN(date.getTime())) return;
    handleSnooze(date);
  };

  const selectedEmailMetadata =
    emails.find((e) => e.id === selectedEmailId) ||
    searchResults.find((e) => e.id === selectedEmailId);

  useEffect(() => {
    const handleToggleSnooze = () => {
      if (selectedEmailId) {
        setSnoozeOpen((prev) => !prev);
      }
    };
    window.addEventListener('axiom:toggle_snooze', handleToggleSnooze);
    return () => window.removeEventListener('axiom:toggle_snooze', handleToggleSnooze);
  }, [selectedEmailId]);

  useEffect(() => {
    if (!selectedEmailId || !selectedEmailMetadata) {
      setEmailDetails(null);
      return;
    }

    // Set initial details from metadata (to show headers and snippet immediately)
    setEmailDetails(selectedEmailMetadata);
    setIsFetchingBody(true);

    let isSubscribed = true;

    fetchEmailBody(selectedEmailId, selectedEmailMetadata.accountId)
      .then((fullEmail) => {
        if (isSubscribed) {
          setEmailDetails(fullEmail);
          setIsFetchingBody(false);
        }
      })
      .catch((err) => {
        console.error('Failed to fetch email body:', err);
        if (isSubscribed) {
          setIsFetchingBody(false);
        }
      });

    return () => {
      isSubscribed = false;
    };
  }, [selectedEmailId, selectedEmailMetadata]);

  useEffect(() => {
    if (!emailDetails?.accountId) {
      setAiSettings(null);
      return;
    }

    let isSubscribed = true;
    getAiSettings(emailDetails.accountId)
      .then((settings) => {
        if (isSubscribed) {
          setAiSettings(settings);
        }
      })
      .catch((err) => {
        console.error('Failed to fetch AI settings:', err);
      });

    return () => {
      isSubscribed = false;
    };
  }, [emailDetails?.accountId]);

  const handleDraftWithAi = async () => {
    if (!emailDetails) return;
    setIsGeneratingAiDraft(true);
    try {
      const draftText = await generateDraftReply(emailDetails.id, emailDetails.accountId);
      router.push(`/compose?replyTo=${emailDetails.id}&accountId=${emailDetails.accountId}&draft=${encodeURIComponent(draftText)}`);
    } catch (err) {
      console.error('Failed to generate AI draft reply:', err);
      addToast(err instanceof Error ? err.message : String(err));
    } finally {
      setIsGeneratingAiDraft(false);
    }
  };

  // Iframe height dynamic resizing & base styling
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !emailDetails?.bodyHtml) return;

    const injectStyles = () => {
      if (iframe.contentDocument) {
        // Remove existing custom style tag if present to avoid piling them up
        const existing = iframe.contentDocument.getElementById('axiom-custom-style');
        if (existing) {
          existing.remove();
        }

        const style = iframe.contentDocument.createElement('style');
        style.id = 'axiom-custom-style';

        let doubleInvertStyle = '';
        if (emailDarkMode) {
          doubleInvertStyle = `
            img, svg, video, [style*="background-image"] {
              filter: invert(1) hue-rotate(180deg) !important;
            }
          `;
        }

        style.textContent = `
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            color: #1a1a1a;
            background-color: #ffffff;
            line-height: 1.6;
            margin: 0;
            padding: 24px;
            word-wrap: break-word;
          }
          a {
            color: #3b82f6;
          }
          img {
            max-width: 100%;
            height: auto;
          }
          ${doubleInvertStyle}
        `;
        iframe.contentDocument.head.appendChild(style);
      }
    };

    const handleResize = () => {
      if (iframe.contentWindow && iframe.contentDocument) {
        iframe.style.height = `${iframe.contentDocument.documentElement.scrollHeight || iframe.contentDocument.body.scrollHeight}px`;
      }
    };

    iframe.onload = () => {
      injectStyles();
      handleResize();

      if (iframe.contentDocument) {
        const observer = new ResizeObserver(() => {
          handleResize();
        });
        observer.observe(iframe.contentDocument.body);
        return () => observer.disconnect();
      }
    };

    // If iframe is already loaded, update styles and height immediately
    if (iframe.contentDocument && iframe.contentDocument.readyState === 'complete') {
      injectStyles();
      handleResize();
    }
  }, [emailDetails?.bodyHtml, emailDarkMode]);

  if (!selectedEmailId || !emailDetails) {
    return (
      <div className="flex-grow h-full bg-[#0f0f0f] flex flex-col items-center justify-center text-gray-500 space-y-4">
        <svg className="h-12 w-12 text-[#2e2e2e]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
        </svg>
        <span className="text-sm font-semibold text-[#444444]">Select an email to read</span>
      </div>
    );
  }

  const account = accounts.find((a) => a.id === emailDetails.accountId);
  const accountColor = account ? COLOR_MAP[account.color] : '#1A56DB';

  const handleToggleStar = async () => {
    const newStarred = !emailDetails.isStarred;
    
    // Update local details state
    setEmailDetails((prev) => prev ? { ...prev, isStarred: newStarred } : null);

    // Update mailStore list so Star status changes there too
    setEmails(emails.map((e) => e.id === emailDetails.id ? { ...e, isStarred: newStarred } : e));

    try {
      await toggleStarred(emailDetails.id, emailDetails.accountId, newStarred);
    } catch (err) {
      console.error('Failed to toggle star:', err);
      // Rollback
      setEmailDetails((prev) => prev ? { ...prev, isStarred: !newStarred } : null);
      setEmails(emails.map((e) => e.id === emailDetails.id ? { ...e, isStarred: !newStarred } : e));
    }
  };

  return (
    <div 
      className="flex-grow h-full bg-[#0f0f0f] flex flex-col overflow-hidden relative"
      style={{ borderTop: `2px solid ${accountColor}` }}
    >
      {/* Action Bar */}
      <div className="h-12 border-b border-[#2a2a2a] bg-[#111111] px-4 flex items-center justify-between">
        <div className="flex items-center space-x-2 relative">
          {/* Reply */}
          <button 
            onClick={() => router.push(`/compose?replyTo=${emailDetails.id}&accountId=${emailDetails.accountId}`)}
            className="px-3 py-1.5 rounded text-xs font-semibold text-gray-400 hover:text-white hover:bg-[#202020] transition"
          >
            Reply
          </button>
          {/* Draft with AI */}
          {aiSettings?.aiDraftEnabled && (
            <button
              onClick={handleDraftWithAi}
              disabled={isGeneratingAiDraft}
              className="px-3 py-1.5 rounded text-xs font-semibold text-purple-400 hover:text-purple-300 hover:bg-purple-950/30 border border-purple-500/30 flex items-center transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isGeneratingAiDraft ? (
                <>
                  <svg className="animate-spin h-3.5 w-3.5 mr-1.5 text-purple-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  Generating...
                </>
              ) : (
                <>
                  <svg className="h-3.5 w-3.5 mr-1.5 text-purple-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904L9 21l-.813-5.096L3 15l5.188-.813L9 9l.813 5.187L15 15l-5.187.813zM18 10.5l-.5 2.5-.5-2.5-2.5-.5 2.5-.5.5-2.5.5 2.5 2.5.5-2.5.5zM21 4.5l-.25 1.25-.25-1.25-1.25-.25 1.25-.25.25-1.25.25 1.25 1.25.25-1.25.25z" />
                  </svg>
                  Draft with AI
                </>
              )}
            </button>
          )}
          {/* Forward */}
          <button 
            onClick={() => router.push(`/compose?forwardOf=${emailDetails.id}&accountId=${emailDetails.accountId}`)}
            className="px-3 py-1.5 rounded text-xs font-semibold text-gray-400 hover:text-white hover:bg-[#202020] transition"
          >
            Forward
          </button>
          {/* Snooze */}
          <div className="relative">
            <button 
              onClick={() => setSnoozeOpen(!snoozeOpen)}
              className={`px-3 py-1.5 rounded text-xs font-semibold transition ${
                snoozeOpen ? 'bg-[#202020] text-white' : 'text-gray-400 hover:text-white hover:bg-[#202020]'
              }`}
            >
              Snooze
            </button>
            {snoozeOpen && (
              <div className="absolute left-0 mt-2 w-56 rounded-md bg-[#161616] border border-[#2a2a2a] shadow-xl z-50 p-2 text-left">
                <div className="text-[10px] font-semibold text-gray-500 px-2 pb-1.5 uppercase tracking-wider">
                  Snooze Presets
                </div>
                <div className="space-y-1">
                  {getSnoozePresets().map((preset, idx) => (
                    <button
                      key={idx}
                      onClick={() => handleSnooze(preset.time)}
                      className="w-full text-left px-2 py-1.5 rounded text-xs text-gray-300 hover:bg-[#202020] hover:text-white transition"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="border-t border-[#2a2a2a] my-2 pt-2 px-2">
                  <div className="text-[10px] font-semibold text-gray-500 pb-1.5 uppercase tracking-wider">
                    Custom Time
                  </div>
                  <input
                    type="datetime-local"
                    value={customSnoozeDate}
                    onChange={(e) => setCustomSnoozeDate(e.target.value)}
                    className="w-full bg-[#202020] border border-[#2a2a2a] rounded px-2 py-1 text-xs text-white focus:outline-none focus:border-blue-600 mb-2"
                  />
                  <button
                    onClick={handleCustomSnooze}
                    disabled={!customSnoozeDate}
                    className="w-full py-1 rounded bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Confirm Custom
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center space-x-1">
          {/* Dark Mode Toggle for HTML Email Body */}
          <button
            onClick={toggleEmailDarkMode}
            className="p-1.5 rounded hover:bg-[#202020] text-gray-500 hover:text-gray-300 transition"
            title={emailDarkMode ? "Switch to Light Email view" : "Switch to Dark Email view"}
          >
            {emailDarkMode ? (
              // Sun icon for switching to light mode
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364-6.364l-.707-.707M6.343 17.657l-.707-.707m12.728 0l-.707.707M6.343 6.343l-.707.707M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
            ) : (
              // Moon icon for switching to dark mode
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" />
              </svg>
            )}
          </button>

          {/* Star Button */}
          <button 
            onClick={handleToggleStar}
            className={`p-1.5 rounded hover:bg-[#202020] transition ${
              emailDetails.isStarred ? 'text-yellow-500' : 'text-gray-500 hover:text-gray-300'
            }`}
            title={emailDetails.isStarred ? 'Unstar' : 'Star'}
          >
            <svg className="h-5 w-5 fill-current" viewBox="0 0 24 24">
              <path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/>
            </svg>
          </button>
        </div>
      </div>

      {/* Header Info Area */}
      <div className="p-6 border-b border-[#2a2a2a] bg-[#111111]/30">
        <h1 className="text-lg font-bold text-white mb-4 leading-snug">
          {emailDetails.subject}
        </h1>

        <div className="flex justify-between items-start text-xs text-gray-400">
          <div className="space-y-1 min-w-0">
            <div>
              <span className="text-gray-500 font-medium mr-1">From:</span>
              <span className="text-white font-semibold">
                {emailDetails.from.name ? `${emailDetails.from.name} ` : ''}
              </span>
              <span className="text-gray-400">&lt;{emailDetails.from.email}&gt;</span>
            </div>
            <div>
              <span className="text-gray-500 font-medium mr-1">To:</span>
              <span className="text-gray-300 font-semibold">{account?.email || 'me'}</span>
            </div>
          </div>
          <span className="text-gray-500 whitespace-nowrap ml-4">
            {formatFullDate(emailDetails.receivedAt)}
          </span>
        </div>
      </div>

      {/* Body Area */}
      <div className="flex-1 overflow-y-auto p-6">
        {isFetchingBody && !emailDetails.bodyHtml && !emailDetails.bodyText ? (
          // Show snippet as loader while fetching
          <div className="space-y-4">
            <p className="text-xs text-gray-500 italic animate-pulse">Loading full content...</p>
            <p className="text-sm text-gray-400 leading-relaxed font-mono">
              {emailDetails.snippet}
            </p>
          </div>
        ) : emailDetails.bodyHtml ? (
          <iframe
            ref={iframeRef}
            srcDoc={emailDetails.bodyHtml}
            sandbox="allow-same-origin"
            className="w-full border-0 bg-white rounded-lg shadow-lg overflow-hidden"
            style={{
              filter: emailDarkMode ? 'invert(0.9) hue-rotate(180deg)' : 'none',
              transition: 'filter 0.2s ease',
            }}
            title="Email Body"
          />
        ) : emailDetails.bodyText ? (
          <pre className="text-sm text-gray-300 font-mono whitespace-pre-wrap leading-relaxed max-w-full break-words">
            {emailDetails.bodyText}
          </pre>
        ) : (
          <p className="text-sm text-red-500">Unable to load email body.</p>
        )}
      </div>
    </div>
  );
}
