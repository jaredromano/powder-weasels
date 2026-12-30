import type { ReactNode } from 'react';

/** Apple gives web pages no install button, so people have to do it by hand. */
export function IphoneInstallSteps({ last }: { last: ReactNode }) {
  return (
    <ol className="steps">
      <li>
        Tap <ShareIcon /> <strong>Share</strong>. If you don't see it, tap the three dots next to the address first.
      </li>
      <li>
        Scroll down and tap <strong>Add to Home Screen</strong>.
      </li>
      <li>
        Leave <strong>Open as Web App</strong> on if you see it, then tap <strong>Add</strong>.
      </li>
      <li>{last}</li>
    </ol>
  );
}

function ShareIcon() {
  return (
    <svg className="icon share-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M8 10V1.5M5 4l3-2.7L11 4M5.5 6.5h-2v8h9v-8h-2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
