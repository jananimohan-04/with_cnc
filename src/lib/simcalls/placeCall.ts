// One "Call" for the CRM and the rest of BI. In the Android app with a company SIM connected (Calls > This phone),
// the call goes out through that SIM, so it is saved in Calls with its recording and can be transcribed.
// Anywhere else (web, desktop, or no company SIM yet) the normal phone link opens, as before.

import type { MouseEvent } from 'react';
import { simCallsAvailable, simNative } from './native';

const telOf = (number: string) => number.replace(/[^\d+]/g, '');

/** Dials `number`: through the company SIM when this is the Android app and one is connected, else the phone's dialer. */
export async function placeCall(number: string): Promise<'sim' | 'phone'> {
  const n = telOf(number);
  if (simCallsAvailable()) {
    try {
      const st = await simNative.status();
      if (st.connected) { await simNative.dial(n); return 'sim'; }
    } catch { /* fall back to the dialer */ }
  }
  window.location.href = `tel:${n}`;
  return 'phone';
}

/** onClick for a `tel:` link: in the Android app it is dialled through the company SIM instead (recorded in Calls). */
export function simCallClick(number: string, after?: (how: 'sim' | 'phone') => void) {
  return (e: MouseEvent) => {
    if (!simCallsAvailable()) { after?.('phone'); return; } // web / desktop: the tel: link itself opens
    e.preventDefault();
    e.stopPropagation();
    void placeCall(number).then(how => after?.(how)).catch(() => after?.('phone'));
  };
}
