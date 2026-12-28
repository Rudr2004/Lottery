import { useId } from 'react';

/**
 * The brand mark: a gold lottery ticket (notched sides, perforated stub, a lucky star) tilted
 * behind a red lottery ball. The same drawing is the favicon (public/favicon.svg). Decoration only:
 * the business name always sits next to it, so it is hidden from assistive technology.
 */
export function Logo({ size = 40, className }: { size?: number; className?: string }) {
  // Gradient ids must be unique per page: the mark can appear more than once.
  const id = useId();
  const gold = `${id}-gold`;
  const ball = `${id}-ball`;
  return (
    <svg className={className ? `logo ${className}` : 'logo'} width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gold} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffe08a" />
          <stop offset="0.5" stopColor="#f5c451" />
          <stop offset="1" stopColor="#c98a12" />
        </linearGradient>
        <radialGradient id={ball} cx="0.35" cy="0.3" r="0.75">
          <stop offset="0" stopColor="#ffb4b4" />
          <stop offset="0.45" stopColor="#ef4444" />
          <stop offset="1" stopColor="#7f1d1d" />
        </radialGradient>
      </defs>
      <g transform="rotate(-14 24 27)">
        <path
          d="M7 16H41A3 3 0 0 1 44 19V23.5A3.5 3.5 0 0 0 44 30.5V35A3 3 0 0 1 41 38H7A3 3 0 0 1 4 35V30.5A3.5 3.5 0 0 0 4 23.5V19A3 3 0 0 1 7 16Z"
          fill={`url(#${gold})`}
        />
        <path d="M15 18.5V35.5" stroke="#1b1403" strokeOpacity="0.45" strokeWidth="1.4" strokeDasharray="2 2" />
        <circle cx="9.5" cy="27" r="2" fill="#1b1403" fillOpacity="0.55" />
        <path d="M29.5 20L31.2 24.65L36.16 24.84L32.26 27.9L33.61 32.66L29.5 29.9L25.39 32.66L26.74 27.9L22.84 24.84L27.8 24.65Z" fill="#1b1403" />
      </g>
      <circle cx="37" cy="12" r="9.5" fill="#070b1a" />
      <circle cx="37" cy="12" r="8" fill={`url(#${ball})`} />
      <circle cx="37" cy="12" r="4.4" fill="#fff" />
      <text x="37" y="14.6" textAnchor="middle" fontFamily="Arial, sans-serif" fontSize="7" fontWeight="800" fill="#1b1403">
        7
      </text>
    </svg>
  );
}
