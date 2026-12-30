/**
 * How to turn the microphone back on, for the browser someone is using. Once a person or their phone has said no,
 * a page cannot make the browser ask again; all it can do is say where the switch is.
 */

export interface MicHelp {
  /** The page is open inside another app (Instagram, Gmail…), which often has no microphone at all. */
  inApp: boolean;
  /** The browser to move to when this one can't do it. */
  openIn: 'Safari' | 'Chrome';
  steps: string[];
}

const IN_APP = /Instagram|FBAN|FBAV|FB_IAB|Messenger|Snapchat|musical_ly|BytedanceWebview|TikTok|LinkedInApp|Twitter|Line\/|Pinterest|; wv\)/i;

export function micHelp(userAgent: string, maxTouchPoints = 0): MicHelp {
  // iPads say they are Macs, but Macs have no touch screen.
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  const openIn = ios || (/Macintosh/.test(userAgent) && !/Chrome\//.test(userAgent)) ? 'Safari' : 'Chrome';
  const retry = 'Come back here and tap Try again. If it still doesn’t work, reload the page.';

  if (ios) {
    const other = /CriOS/.test(userAgent) ? 'Chrome' : /FxiOS/.test(userAgent) ? 'Firefox' : /EdgiOS/.test(userAgent) ? 'Edge' : null;
    // Every real iOS browser says "Safari/"; a page inside another app usually doesn't.
    const inApp = IN_APP.test(userAgent) || !/Safari\//.test(userAgent);
    return {
      inApp,
      openIn,
      steps: other
        ? [`Open your phone’s Settings and find ${other} in the list of apps.`, 'Turn on Microphone.', retry]
        : [
            'Tap the page button next to the web address. It may look like “aA”.',
            'Open Website Settings (it may be under “…”) and set Microphone to Allow.',
            retry,
          ],
    };
  }

  if (/Android/.test(userAgent)) {
    const app = /SamsungBrowser/.test(userAgent)
      ? 'Samsung Internet'
      : /Firefox/.test(userAgent)
        ? 'Firefox'
        : /EdgA/.test(userAgent)
          ? 'Edge'
          : /OPR\//.test(userAgent)
            ? 'Opera'
            : 'Chrome';
    return {
      inApp: IN_APP.test(userAgent),
      openIn,
      steps: [
        'Tap the icon just left of the web address, then Permissions, and allow Microphone.',
        `No Microphone there? Open your phone’s Settings, then Apps, ${app}, Permissions, and allow Microphone.`,
        retry,
      ],
    };
  }

  return {
    inApp: false,
    openIn,
    steps: ['Click the icon next to the web address.', 'Set Microphone to Allow.', retry],
  };
}
