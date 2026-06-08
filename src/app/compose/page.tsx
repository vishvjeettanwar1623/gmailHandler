'use client';

import React, { useEffect, useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAccountStore } from '@/store/accountStore';
import { useMailStore } from '@/store/mailStore';
import { fetchEmailBody, sendEmail, scheduleEmail } from '@/lib/gmail';
import { useToast } from '@/store/toastStore';
import MailList from '@/components/MailList';
import ReadingPane from '@/components/ReadingPane';
import { Email } from '@/types';
import { getTemplates, Template } from '@/lib/templates';
import { useRef } from 'react';

function ComposeContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const addToast = useToast();

  const { accounts } = useAccountStore();
  const { emails } = useMailStore();

  const replyToId = searchParams.get('replyTo');
  const forwardOfId = searchParams.get('forwardOf');
  const accountIdParam = searchParams.get('accountId');
  const draftParam = searchParams.get('draft');

  // Input states
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState(draftParam ? decodeURIComponent(draftParam) : '');
  const [originalEmail, setOriginalEmail] = useState<Email | null>(null);

  const [isLoadingOriginal, setIsLoadingOriginal] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);

  const [templates, setTemplates] = useState<Template[]>([]);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Send later states
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleTime, setScheduleTime] = useState('');
  const [schedulePreset, setSchedulePreset] = useState<'tomorrow_morning' | 'tomorrow_evening' | 'monday_morning' | 'custom'>('tomorrow_morning');
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  const getPresetDateTime = (preset: 'tomorrow_morning' | 'tomorrow_evening' | 'monday_morning') => {
    const now = new Date();
    const result = new Date(now);
    
    if (preset === 'tomorrow_morning') {
      result.setDate(result.getDate() + 1);
      result.setHours(8, 0, 0, 0);
    } else if (preset === 'tomorrow_evening') {
      result.setDate(result.getDate() + 1);
      result.setHours(18, 0, 0, 0);
    } else if (preset === 'monday_morning') {
      const daysUntilMonday = (8 - result.getDay()) % 7 || 7;
      result.setDate(result.getDate() + daysUntilMonday);
      result.setHours(8, 0, 0, 0);
    }
    
    return result;
  };

  const updateInputsForPreset = (preset: 'tomorrow_morning' | 'tomorrow_evening' | 'monday_morning') => {
    const dt = getPresetDateTime(preset);
    const yyyy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    setScheduleDate(`${yyyy}-${mm}-${dd}`);
    const hh = String(dt.getHours()).padStart(2, '0');
    const min = String(dt.getMinutes()).padStart(2, '0');
    setScheduleTime(`${hh}:${min}`);
    setSchedulePreset(preset);
  };

  useEffect(() => {
    if (scheduleOpen) {
      updateInputsForPreset('tomorrow_morning');
      setScheduleError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleOpen]);

  useEffect(() => {
    getTemplates()
      .then(setTemplates)
      .catch((err) => console.error('Failed to load templates:', err));
  }, []);

  // Focus and move cursor to start if draft is provided
  useEffect(() => {
    if (draftParam && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(0, 0);
    }
  }, [draftParam]);

  const handleInsertTemplate = (templateBodyText: string) => {
    const textarea = textareaRef.current;
    if (!textarea) {
      setBody(body + templateBodyText);
      setTemplatesOpen(false);
      return;
    }

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const currentText = textarea.value;

    const nextText = currentText.substring(0, start) + templateBodyText + currentText.substring(end);
    setBody(nextText);
    setTemplatesOpen(false);

    setTimeout(() => {
      textarea.focus();
      const nextCursorPos = start + templateBodyText.length;
      textarea.setSelectionRange(nextCursorPos, nextCursorPos);
    }, 0);
  };

  // Set default sender account
  useEffect(() => {
    if (accounts.length > 0) {
      const targetAcc = accounts.find((a) => a.id === accountIdParam) || accounts.find((a) => a.isPrimary) || accounts[0];
      setSelectedAccountId(targetAcc.id);
    }
  }, [accounts, accountIdParam]);

  // Load original email if replying or forwarding
  useEffect(() => {
    const origId = replyToId || forwardOfId;
    const accId = accountIdParam;
    if (!origId || !accId) return;

    setIsLoadingOriginal(true);
    // Try to find in store first
    const cached = emails.find((e) => e.id === origId);
    if (cached && (cached.bodyHtml || cached.bodyText)) {
      setOriginalEmail(cached);
      setIsLoadingOriginal(false);
      prefillFields(cached);
    } else {
      fetchEmailBody(origId, accId)
        .then((fullEmail) => {
          setOriginalEmail(fullEmail);
          prefillFields(fullEmail);
        })
        .catch((err) => {
          console.error('Failed to load original email:', err);
          setErrorMsg('Failed to load the original email context.');
        })
        .finally(() => {
          setIsLoadingOriginal(false);
        });
    }

    function prefillFields(email: Email) {
      if (replyToId) {
        setTo(email.from.email);
        const reSubject = email.subject.toLowerCase().startsWith('re:')
          ? email.subject
          : `Re: ${email.subject}`;
        setSubject(reSubject);
      } else if (forwardOfId) {
        setTo('');
        const fwdSubject = email.subject.toLowerCase().startsWith('fwd:')
          ? email.subject
          : `Fwd: ${email.subject}`;
        setSubject(fwdSubject);
      }
    }
  }, [replyToId, forwardOfId, accountIdParam, emails]);

  const stripHtml = (html: string): string => {
    if (typeof window === 'undefined') return html;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return doc.body.textContent || '';
  };

  const getOriginalMessageText = (): string => {
    if (!originalEmail) return '';
    const bodyText = originalEmail.bodyText || (originalEmail.bodyHtml ? stripHtml(originalEmail.bodyHtml) : originalEmail.snippet);
    if (replyToId) {
      return `\n\n--- Original message ---\nFrom: ${originalEmail.from.name || ''} <${originalEmail.from.email}>\nSubject: ${originalEmail.subject}\n\n${bodyText}`;
    } else if (forwardOfId) {
      const dateStr = new Date(originalEmail.receivedAt * 1000).toLocaleString();
      return `\n\n--- Forwarded message ---\nFrom: ${originalEmail.from.name || ''} <${originalEmail.from.email}>\nDate: ${dateStr}\nSubject: ${originalEmail.subject}\n\n${bodyText}`;
    }
    return '';
  };

  const handleSend = async () => {
    setErrorMsg(null);
    if (!to.trim()) {
      setErrorMsg('The "To" field is required.');
      return;
    }
    if (!subject.trim()) {
      setErrorMsg('The "Subject" is required.');
      return;
    }

    setIsSending(true);

    try {
      const toList = to.split(',').map((email) => email.trim()).filter(Boolean);
      const ccList = cc ? cc.split(',').map((email) => email.trim()).filter(Boolean) : [];
      
      const originalText = getOriginalMessageText();
      const fullBodyText = body + originalText;
      const bodyHtml = `<div style="font-family: sans-serif; font-size: 14px; color: #111111; white-space: pre-wrap;">${fullBodyText}</div>`;

      // Set Message-ID or Thread references for threading if in replyTo
      let inReplyTo: string | undefined = undefined;
      let references: string | undefined = undefined;

      if (replyToId && originalEmail) {
        // Note: Gmail API routes replies using Thread ID and subject match if inReplyTo and references headers are set.
        // We can pass originalEmail.id as message id or header.
        inReplyTo = `<${originalEmail.id}@mail.gmail.com>`;
        references = `<${originalEmail.id}@mail.gmail.com>`;
      }

      await sendEmail({
        accountId: selectedAccountId,
        to: toList,
        cc: ccList,
        subject,
        bodyHtml,
        inReplyTo,
        references,
      });

      addToast('Sent ✓');
      router.push('/');
    } catch (err) {
      console.error('Failed to send email:', err);
      setErrorMsg(typeof err === 'string' ? err : 'Failed to send email. Please check credentials or connectivity.');
    } finally {
      setIsSending(false);
    }
  };

  const handleSchedule = async () => {
    setScheduleError(null);
    if (!to.trim()) {
      setScheduleError('The "To" field is required.');
      return;
    }
    if (!subject.trim()) {
      setScheduleError('The "Subject" is required.');
      return;
    }
    if (!body.trim()) {
      setScheduleError('The "Body" is required.');
      return;
    }

    const targetDate = new Date(`${scheduleDate}T${scheduleTime}`);
    const now = new Date();
    if (isNaN(targetDate.getTime())) {
      setScheduleError('Invalid date or time.');
      return;
    }
    if (targetDate.getTime() < now.getTime() + 60 * 1000) {
      setScheduleError('Send time must be at least 1 minute in the future.');
      return;
    }

    setIsSending(true);

    try {
      const toList = to.split(',').map((email) => email.trim()).filter(Boolean);
      const ccList = cc ? cc.split(',').map((email) => email.trim()).filter(Boolean) : [];
      
      const originalText = getOriginalMessageText();
      const fullBodyText = body + originalText;
      const bodyHtml = `<div style="font-family: sans-serif; font-size: 14px; color: #111111; white-space: pre-wrap;">${fullBodyText}</div>`;

      let inReplyTo: string | undefined = undefined;
      let references: string | undefined = undefined;

      if (replyToId && originalEmail) {
        inReplyTo = `<${originalEmail.id}@mail.gmail.com>`;
        references = `<${originalEmail.id}@mail.gmail.com>`;
      }

      const sendAt = Math.floor(targetDate.getTime() / 1000);

      await scheduleEmail({
        accountId: selectedAccountId,
        to: toList,
        cc: ccList,
        subject,
        bodyHtml,
        inReplyTo,
        references,
        sendAt,
      });

      addToast(`Scheduled for ${targetDate.toLocaleString()} ✓`);
      setScheduleOpen(false);
      router.push('/');
    } catch (err) {
      console.error('Failed to schedule email:', err);
      setScheduleError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSending(false);
    }
  };

  const handleDiscardClick = () => {
    if (body.trim() || to.trim() || subject.trim()) {
      setShowDiscardConfirm(true);
    } else {
      router.push('/');
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex bg-black/40 backdrop-blur-sm transition-opacity duration-300">
      {/* Click outside to close overlay safely */}
      <div className="flex-1" onClick={handleDiscardClick} />

      {/* Main Compose Drawer (covers right 2/3 of the screen) */}
      <div className="w-2/3 h-full bg-[#111111] border-l border-[#2a2a2a] shadow-2xl flex flex-col animate-slide-in-right relative">
        {/* Header */}
        <div className="h-14 border-b border-[#2a2a2a] px-6 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <svg className="h-5 w-5 text-blue-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
            </svg>
            <span className="font-bold text-white text-sm">
              {replyToId ? 'Reply Message' : forwardOfId ? 'Forward Message' : 'New Message'}
            </span>
          </div>

          <button
            onClick={handleDiscardClick}
            className="text-gray-400 hover:text-white transition-colors"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Form Fields */}
        <div className="p-6 space-y-4 flex flex-col flex-1 overflow-y-auto">
          {/* From Select */}
          <div className="flex items-center space-x-4 border-b border-[#202020] pb-2">
            <span className="text-xs text-gray-500 w-16">From</span>
            <select
              value={selectedAccountId}
              onChange={(e) => setSelectedAccountId(e.target.value)}
              className="flex-1 bg-transparent text-xs text-gray-200 border-0 focus:outline-none focus:ring-0 cursor-pointer"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id} className="bg-[#111111] text-xs">
                  {acc.displayName} ({acc.email})
                </option>
              ))}
            </select>
          </div>

          {/* To Input */}
          <div className="flex items-center space-x-4 border-b border-[#202020] pb-2 relative">
            <span className="text-xs text-gray-500 w-16">To</span>
            <input
              type="text"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="recipient@example.com (comma separated)"
              className="flex-1 bg-transparent text-xs text-white placeholder-gray-600 border-0 focus:outline-none focus:ring-0"
              disabled={!!replyToId} // Lock recipient in reply mode
            />
            {!showCc && !replyToId && (
              <button
                onClick={() => setShowCc(true)}
                className="text-[10px] text-gray-400 hover:text-white px-2 py-0.5 border border-[#2a2a2a] rounded transition"
              >
                + Cc
              </button>
            )}
          </div>

          {/* Cc Input */}
          {showCc && (
            <div className="flex items-center space-x-4 border-b border-[#202020] pb-2 animate-fade-in">
              <span className="text-xs text-gray-500 w-16">Cc</span>
              <input
                type="text"
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                placeholder="cc@example.com"
                className="flex-1 bg-transparent text-xs text-white placeholder-gray-600 border-0 focus:outline-none focus:ring-0"
              />
            </div>
          )}

          {/* Subject Input */}
          <div className="flex items-center space-x-4 border-b border-[#202020] pb-2">
            <span className="text-xs text-gray-500 w-16">Subject</span>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Add a subject"
              className="flex-1 bg-transparent text-xs text-white placeholder-gray-600 border-0 focus:outline-none focus:ring-0"
            />
          </div>

          {/* Body Editor Area */}
          <div className="flex-1 flex flex-col pt-2 min-h-[250px]">
            {isLoadingOriginal ? (
              <div className="flex-1 flex items-center justify-center">
                <span className="text-xs text-gray-500 animate-pulse">Loading original context...</span>
              </div>
            ) : (
              <>
                <textarea
                  ref={textareaRef}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Write your email here..."
                  className="flex-1 w-full bg-transparent text-xs text-white placeholder-gray-600 border-0 focus:outline-none focus:ring-0 resize-none leading-relaxed font-sans"
                />
                
                {/* Render original message below the divider */}
                {originalEmail && (
                  <div className="border-t border-[#2a2a2a] pt-4 mt-4 text-[11px] text-gray-500 font-mono whitespace-pre-wrap select-text max-h-48 overflow-y-auto">
                    <span className="text-[10px] font-bold text-gray-600 uppercase tracking-wider block mb-1">
                      {replyToId ? 'Original Message' : 'Forwarded Message'}
                    </span>
                    {originalEmail.bodyText || stripHtml(originalEmail.bodyHtml || '') || originalEmail.snippet}
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Footer Toolbar */}
        <div className="h-16 border-t border-[#2a2a2a] bg-[#161616] px-6 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <button
              onClick={handleSend}
              disabled={isSending}
              className="px-5 py-2 rounded bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs transition disabled:opacity-50 flex items-center space-x-1"
            >
              {isSending ? (
                <>
                  <svg className="animate-spin h-3.5 w-3.5 text-white mr-1" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  <span>Sending...</span>
                </>
              ) : (
                <span>Send</span>
              )}
            </button>

            {/* Templates Selector Button */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setTemplatesOpen(!templatesOpen)}
                className="px-4 py-2 rounded border border-[#2a2a2a] hover:bg-[#202020] text-gray-400 hover:text-white transition text-xs font-semibold"
              >
                Templates
              </button>
              {templatesOpen && (
                <div className="absolute bottom-full mb-2 left-0 w-64 rounded-md bg-[#161616] border border-[#2a2a2a] shadow-xl z-50 p-2 text-left max-h-60 overflow-y-auto">
                  <div className="text-[10px] font-semibold text-gray-500 px-2 pb-1.5 uppercase tracking-wider">
                    Insert Template
                  </div>
                  {templates.length > 0 ? (
                    <div className="space-y-1">
                      {templates.map((t) => (
                        <button
                          key={t.id}
                          onClick={() => handleInsertTemplate(t.body)}
                          className="w-full text-left px-2 py-1.5 rounded text-xs text-gray-300 hover:bg-[#202020] hover:text-white transition truncate block"
                          title={t.body}
                        >
                          <span className="font-semibold block truncate">{t.name}</span>
                          <span className="text-[10px] text-gray-500 block truncate">{t.body}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[10px] text-gray-500 px-2 py-1 italic">
                      No templates saved. Add some in settings!
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Schedule Send Button */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setScheduleOpen(!scheduleOpen)}
                disabled={isSending}
                className={`p-2 rounded hover:bg-[#202020] transition ${
                  scheduleOpen ? 'bg-[#202020] text-blue-500' : 'text-gray-400 hover:text-white'
                }`}
                title="Schedule send (Send later)"
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </button>

              {scheduleOpen && (
                <div className="absolute bottom-full mb-2 left-0 w-80 rounded-md bg-[#161616] border border-[#2a2a2a] shadow-2xl z-50 p-4 text-left space-y-4 animate-fade-in">
                  <div className="text-xs font-bold text-white border-b border-[#2a2a2a] pb-2">
                    Send later
                  </div>
                  
                  {/* Custom Date/Time inputs */}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider block mb-1">Date</label>
                      <input
                        type="date"
                        value={scheduleDate}
                        onChange={(e) => {
                          setScheduleDate(e.target.value);
                          setSchedulePreset('custom');
                        }}
                        className="w-full bg-[#202020] border border-[#2a2a2a] rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider block mb-1">Time</label>
                      <input
                        type="time"
                        value={scheduleTime}
                        onChange={(e) => {
                          setScheduleTime(e.target.value);
                          setSchedulePreset('custom');
                        }}
                        className="w-full bg-[#202020] border border-[#2a2a2a] rounded px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
                      />
                    </div>
                  </div>

                  {/* Presets */}
                  <div>
                    <label className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider block mb-2">Preset options</label>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateInputsForPreset('tomorrow_morning')}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                          schedulePreset === 'tomorrow_morning'
                            ? 'bg-blue-600 text-white'
                            : 'bg-[#202020] text-gray-300 hover:bg-[#282828] hover:text-white'
                        }`}
                      >
                        Tomorrow morning
                      </button>
                      <button
                        type="button"
                        onClick={() => updateInputsForPreset('tomorrow_evening')}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                          schedulePreset === 'tomorrow_evening'
                            ? 'bg-blue-600 text-white'
                            : 'bg-[#202020] text-gray-300 hover:bg-[#282828] hover:text-white'
                        }`}
                      >
                        Tomorrow evening
                      </button>
                      <button
                        type="button"
                        onClick={() => updateInputsForPreset('monday_morning')}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                          schedulePreset === 'monday_morning'
                            ? 'bg-blue-600 text-white'
                            : 'bg-[#202020] text-gray-300 hover:bg-[#282828] hover:text-white'
                        }`}
                      >
                        Monday morning
                      </button>
                      <button
                        type="button"
                        onClick={() => setSchedulePreset('custom')}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition ${
                          schedulePreset === 'custom'
                            ? 'bg-blue-600 text-white'
                            : 'bg-[#202020] text-gray-300 hover:bg-[#282828] hover:text-white'
                        }`}
                      >
                        Custom
                      </button>
                    </div>
                  </div>

                  {scheduleError && (
                    <div className="text-[11px] text-red-500 font-medium leading-normal bg-red-950/20 border border-red-500/20 rounded p-2">
                      {scheduleError}
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex justify-end space-x-2 border-t border-[#2a2a2a] pt-3">
                    <button
                      type="button"
                      onClick={() => setScheduleOpen(false)}
                      className="px-3 py-1.5 rounded text-xs font-semibold text-gray-400 hover:text-white hover:bg-[#202020] transition"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleSchedule}
                      disabled={isSending}
                      className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs transition disabled:opacity-50"
                    >
                      {isSending ? 'Scheduling...' : 'Schedule'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={handleDiscardClick}
              className="px-4 py-2 rounded border border-[#2a2a2a] hover:bg-[#202020] text-gray-400 hover:text-white transition text-xs font-semibold"
            >
              Discard
            </button>
          </div>

          {errorMsg && (
            <div className="text-xs text-red-500 font-medium animate-pulse max-w-sm truncate">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Discard Confirmation Overlay */}
        {showDiscardConfirm && (
          <div className="absolute inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
            <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg p-6 max-w-sm w-full shadow-2xl space-y-4 animate-scale-in">
              <h3 className="text-sm font-bold text-white">Discard changes?</h3>
              <p className="text-xs text-gray-400">
                You have unsaved changes in this email. Are you sure you want to discard them?
              </p>
              <div className="flex justify-end space-x-3">
                <button
                  onClick={() => setShowDiscardConfirm(false)}
                  className="px-3 py-1.5 rounded border border-[#2a2a2a] hover:bg-[#202020] text-xs font-semibold text-gray-400 hover:text-white transition"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    setShowDiscardConfirm(false);
                    router.push('/');
                  }}
                  className="px-3 py-1.5 rounded bg-red-600 hover:bg-red-700 text-xs font-semibold text-white transition"
                >
                  Discard
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ComposePage() {
  return (
    <Suspense fallback={
      <div className="flex flex-grow h-full items-center justify-center bg-[#0f0f0f] text-gray-500">
        <span className="text-sm animate-pulse">Initializing compose window...</span>
      </div>
    }>
      <div className="flex flex-1 h-full overflow-hidden relative">
        <MailList />
        <ReadingPane />
        <ComposeContent />
      </div>
    </Suspense>
  );
}
