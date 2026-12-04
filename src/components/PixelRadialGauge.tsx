import React from 'react';

interface PixelRadialGaugeProps {
  valuePct: number; // 0-100
  label: string;
  sublabel: string;
  tone: 'emerald' | 'red' | 'amber' | 'sky';
  size?: number;
}

const TONE_COLORS: Record<PixelRadialGaugeProps['tone'], { active: string; glow: string; text: string }> = {
  emerald: {
    active: '#10b981',
    glow: 'rgba(16, 185, 129, 0.35)',
    text: 'text-emerald-400',
  },
  red: {
    active: '#ef4444',
    glow: 'rgba(239, 68, 68, 0.38)',
    text: 'text-red-400',
  },
  amber: {
    active: '#f59e0b',
    glow: 'rgba(245, 158, 11, 0.35)',
    text: 'text-amber-400',
  },
  sky: {
    active: '#2b8cff',
    glow: 'rgba(43, 140, 255, 0.38)',
    text: 'text-sky-400',
  },
};

/**
 * Pixel-segmented radial progress ring inspired by clean tracker dials.
 */
export const PixelRadialGauge: React.FC<PixelRadialGaugeProps> = ({
  valuePct,
  label,
  sublabel,
  tone,
  size = 168,
}) => {
  const segments = 28;
  const clamped = Math.max(0, Math.min(100, Math.round(valuePct)));
  const activeCount = Math.round((clamped / 100) * segments);
  const colors = TONE_COLORS[tone];

  const cx = 80;
  const cy = 80;
  const radius = 64;

  return (
    <div
      className="relative inline-flex items-center justify-center select-none shrink-0"
      style={{ width: size, height: size }}
    >
      <svg
        viewBox="0 0 160 160"
        className="w-full h-full"
        role="img"
        aria-label={`${label}: ${clamped}%`}
      >
        {/* Inner faint pixel hairline ring */}
        <circle
          cx={cx}
          cy={cy}
          r={51}
          fill="#0b1019"
          stroke="rgba(148, 163, 184, 0.12)"
          strokeWidth="1"
          strokeDasharray="3 3"
        />

        {Array.from({ length: segments }).map((_, i) => {
          const angleDeg = -90 + (i / segments) * 360;
          const isActive = i < activeCount;
          return (
            <rect
              key={i}
              x={cx - 3.2}
              y={cy - radius - 5}
              width={6.4}
              height={10}
              rx={0.5}
              fill={isActive ? colors.active : 'rgba(148, 163, 184, 0.16)'}
              transform={`rotate(${angleDeg} ${cx} ${cy})`}
              style={
                isActive
                  ? { filter: `drop-shadow(0 0 4px ${colors.glow})` }
                  : undefined
              }
            />
          );
        })}
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-4">
        <span className="text-[10px] font-medium text-slate-400 tracking-wide">{label}</span>
        <span className={`mt-0.5 font-mono text-2xl font-bold leading-none ${colors.text}`}>
          {clamped}%
        </span>
        <span className="mt-1 text-[10px] text-slate-500 leading-tight max-w-[92px] truncate">
          {sublabel}
        </span>
      </div>
    </div>
  );
};
