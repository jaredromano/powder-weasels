export interface Platform {
  ios: boolean;
  /** Opened from the home screen or app list instead of a browser tab. */
  installed: boolean;
}

export function detectPlatform(
  nav: { userAgent: string; maxTouchPoints: number; standalone?: boolean },
  standaloneDisplay: boolean,
): Platform {
  // iPads claim to be Macs, but Macs have no touch screen.
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
  return { ios, installed: standaloneDisplay || nav.standalone === true };
}

export const currentPlatform = () => detectPlatform(navigator, matchMedia('(display-mode: standalone)').matches);

/** iPhones allow notifications only in the installed app, which doesn't share Safari's sign-in. */
export const mustInstallFirst = ({ ios, installed }: Platform) => ios && !installed;
