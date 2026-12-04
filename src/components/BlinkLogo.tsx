import React, { useId } from 'react';

interface BlinkEyeIconProps {
  sizePx?: number;
  className?: string;
}

export const BlinkEyeIcon: React.FC<BlinkEyeIconProps> = ({ sizePx = 22, className = '' }) => {
  const uid = useId().replace(/:/g, '');
  const clipId = `blinkEyeClip-${uid}`;
  const gradId = `blinkEyeIris-${uid}`;

  return (
    <svg
      className={`blink-eye ${className}`}
      style={{ width: `${sizePx}px` }}
      viewBox="0 0 120 70"
      role="img"
      aria-label="Blinking eye logo"
    >
      <defs>
        <clipPath id={clipId}>
          <path d="M6 35 Q60 2 114 35 Q60 68 6 35 Z" />
        </clipPath>
        <radialGradient id={gradId} cx="45%" cy="40%" r="70%">
          <stop className="blink-eye__stop-1" offset="0%" />
          <stop className="blink-eye__stop-2" offset="55%" />
          <stop className="blink-eye__stop-3" offset="100%" />
        </radialGradient>
      </defs>

      <g className="blink-eye__lid">
        {/* white of the eye */}
        <path className="blink-eye__sclera" d="M6 35 Q60 2 114 35 Q60 68 6 35 Z" />

        {/* iris + pupil, clipped to the eye shape */}
        <g clipPath={`url(#${clipId})`}>
          <circle fill={`url(#${gradId})`} cx="60" cy="35" r="21" />
          <circle className="blink-eye__pupil" cx="60" cy="35" r="9" />
          <circle className="blink-eye__glint" cx="52" cy="26" r="4.5" />
        </g>

        {/* crisp outline drawn on top */}
        <path className="blink-eye__outline" d="M6 35 Q60 2 114 35 Q60 68 6 35 Z" />
      </g>
    </svg>
  );
};

interface BlinkLogoProps {
  size?: 'sm' | 'md' | 'lg';
}

/**
 * Renders the styled "blink" wordmark with the animated blinking eye
 * directly forming the dot/crown of the letter "i".
 */
export const BlinkLogo: React.FC<BlinkLogoProps> = ({ size = 'md' }) => {
  const cfg =
    size === 'lg'
      ? {
          textClass: 'text-3xl tracking-[-0.04em]',
          eyePx: 26,
          stemClass: 'w-[4.5px] h-[15px] mt-[2px]',
          colOffset: '-mx-[1px]',
        }
      : size === 'sm'
        ? {
            textClass: 'text-lg tracking-[-0.03em]',
            eyePx: 17,
            stemClass: 'w-[2.75px] h-[10px] mt-[1.5px]',
            colOffset: 'mx-[0.5px]',
          }
        : {
            textClass: 'text-[23px] tracking-[-0.035em]',
            eyePx: 21,
            stemClass: 'w-[3.5px] h-[12.5px] mt-[1.5px]',
            colOffset: 'mx-[0.5px]',
          };

  return (
    <span
      className={`inline-flex items-baseline font-display font-bold leading-none text-slate-100 select-none whitespace-nowrap shrink-0 ${cfg.textClass}`}
      aria-label="blink"
    >
      <span>bl</span>
      <span
        className={`inline-flex flex-col items-center justify-end self-end pb-[0.04em] ${cfg.colOffset}`}
        aria-hidden="true"
      >
        <BlinkEyeIcon sizePx={cfg.eyePx} />
        <span className={`block bg-gradient-to-b from-[#8fe3ff] via-[#2b8cff] to-slate-100 rounded-[1px] ${cfg.stemClass}`} />
      </span>
      <span>nk</span>
    </span>
  );
};
