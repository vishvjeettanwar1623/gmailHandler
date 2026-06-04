// NotificationToggle.tsx
// Toggle component used in settings for per-account notification rules.

import React from 'react';

export default function NotificationToggle() {
  return (
    <div className="flex items-center space-x-2">
      <input type="checkbox" id="notify-toggle" className="rounded" />
      <label htmlFor="notify-toggle" className="text-sm font-medium">Enable Notifications</label>
    </div>
  );
}
