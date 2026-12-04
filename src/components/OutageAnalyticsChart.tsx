import React, { useState } from 'react';
import type { AnalyticsBucket } from '../types/blink';

interface OutageAnalyticsChartProps {
  areaName: string;
  range: '24h' | '7d' | '30d';
  onChangeRange: (next: '24h' | '7d' | '30d') => void;
  buckets: AnalyticsBucket[];
  totalIncidents: number;
  totalMinutes: number;
  avgDurationMinutes: number;
  uptimePct: number;
  peakLabel: string;
  nextHourProbabilityPct: number;
}

export const OutageAnalyticsChart: React.FC<OutageAnalyticsChartProps> = ({
  areaName,
  range,
  onChangeRange,
  buckets,
  totalIncidents,
  totalMinutes,
  avgDurationMinutes,
  uptimePct,
  peakLabel,
  nextHourProbabilityPct,
}) => {
  const [metric, setMetric] = useState<'minutes' | 'probability'>('minutes');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const values = buckets.map((b) => (metric === 'minutes' ? b.totalMinutes : b.probabilityPct));
  const rawMax = Math.max(...values, 0);
  const yMax =
    metric === 'probability'
      ? 100
      : rawMax <= 30
        ? 30
        : rawMax <= 60
          ? 60
          : Math.ceil(rawMax / 30) * 30;

  const chartW = 680;
  const chartH = 210;
  const padL = 42;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const colW = plotW / Math.max(1, buckets.length);
  const barW = Math.max(12, Math.min(34, colW * 0.56));

  const activeBucket = hoveredIdx !== null ? buckets[hoveredIdx] : null;

  // Build crisp step/pixel polyline coordinates connecting bar tops
  const linePoints = buckets
    .map((b, i) => {
      const val = metric === 'minutes' ? b.totalMinutes : b.probabilityPct;
      const x = padL + i * colW + colW / 2;
      const y = padT + plotH - (val / yMax) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const gridTicks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <section id="analytics" className="pixel-card p-6 space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">Area Outage Analytics</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Outage trend and calculated risk probability for <span className="text-slate-200">{areaName}</span> (2.5 km radius).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Metric toggle */}
          <div className="flex items-center gap-0.5 pixel-inset p-0.5">
            <button
              type="button"
              onClick={() => setMetric('minutes')}
              className={`rounded-[3px] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                metric === 'minutes' ? 'bg-slate-800 text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Duration
            </button>
            <button
              type="button"
              onClick={() => setMetric('probability')}
              className={`rounded-[3px] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                metric === 'probability' ? 'bg-slate-800 text-sky-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Probability
            </button>
          </div>

          {/* Time range toggle (24H / 7D / 30D) */}
          <div className="flex items-center gap-0.5 pixel-inset p-0.5">
            {(['24h', '7d', '30d'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  onChangeRange(r);
                  setHoveredIdx(null);
                }}
                className={`rounded-[3px] px-2.5 py-1.5 text-xs font-mono font-medium uppercase transition-colors cursor-pointer whitespace-nowrap ${
                  range === r ? 'bg-[#2b8cff] text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 3-Column Divided Metric Strip (inspired by tracker overview reference) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-800 pixel-inset">
        <div className="p-3.5 text-center sm:text-left">
          <div className="text-[11px] text-slate-400">Area Uptime</div>
          <div className="mt-1 font-mono text-lg font-semibold text-emerald-400">{uptimePct}%</div>
        </div>
        <div className="p-3.5 text-center sm:text-left">
          <div className="text-[11px] text-slate-400">Recorded Cuts</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-100">
            {totalIncidents}
            <span className="ml-1 text-xs font-normal text-slate-400">({totalMinutes}m)</span>
          </div>
        </div>
        <div className="p-3.5 text-center sm:text-left">
          <div className="text-[11px] text-slate-400">Avg Duration</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-100">
            {avgDurationMinutes > 0 ? `${avgDurationMinutes} min` : '—'}
          </div>
        </div>
        <div className="p-3.5 text-center sm:text-left">
          <div className="text-[11px] text-slate-400">Next-Hour Risk</div>
          <div
            className={`mt-1 font-mono text-lg font-semibold ${
              nextHourProbabilityPct >= 55
                ? 'text-red-400'
                : nextHourProbabilityPct >= 30
                  ? 'text-amber-400'
                  : 'text-sky-400'
            }`}
          >
            {nextHourProbabilityPct}%
          </div>
        </div>
      </div>

      {/* Interactive Pixel-Stepped Chart */}
      <div className="pixel-inset p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs min-h-[20px]">
          {activeBucket ? (
            <div className="flex flex-wrap items-center gap-2 font-mono text-slate-200">
              <span className="text-sky-300 font-semibold">{activeBucket.label}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span>
                {activeBucket.outageCount} cut{activeBucket.outageCount === 1 ? '' : 's'}
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-red-300">{activeBucket.totalMinutes} min dark</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-sky-300">{activeBucket.probabilityPct}% risk</span>
            </div>
          ) : (
            <div className="text-slate-400">
              {metric === 'minutes'
                ? 'Outage minutes per window · hover any column for details'
                : 'Estimated outage probability (%) per window'}
            </div>
          )}
          <div className="font-mono text-slate-400">
            Peak: <span className="text-slate-200">{peakLabel}</span>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="w-full min-w-[460px] h-auto block"
            onMouseLeave={() => setHoveredIdx(null)}
            role="img"
            aria-label={`Power outage ${metric} graph over ${range}`}
          >
            {/* Horizontal pixel-dashed grid lines */}
            {gridTicks.map((t) => {
              const y = padT + plotH - t * plotH;
              const labelVal = Math.round(t * yMax);
              return (
                <g key={t}>
                  <line
                    x1={padL}
                    x2={chartW - padR}
                    y1={y}
                    y2={y}
                    stroke={t === 0 ? 'rgba(148,163,184,0.28)' : 'rgba(148,163,184,0.09)'}
                    strokeWidth={1}
                    strokeDasharray={t === 0 ? undefined : '4 4'}
                  />
                  <text
                    x={padL - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fill="#64748b"
                    fontSize="10"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {metric === 'probability' ? `${labelVal}%` : `${labelVal}m`}
                  </text>
                </g>
              );
            })}

            {/* Stacked pixelated bar blocks */}
            {buckets.map((b, i) => {
              const val = metric === 'minutes' ? b.totalMinutes : b.probabilityPct;
              const barH = Math.max(val > 0 ? 6 : 2, (val / yMax) * plotH);
              const x = padL + i * colW + (colW - barW) / 2;
              const y = padT + plotH - barH;
              const isHovered = hoveredIdx === i;

              const blockColor =
                metric === 'probability'
                  ? b.probabilityPct >= 55
                    ? '#ef4444'
                    : b.probabilityPct >= 30
                      ? '#f59e0b'
                      : '#2b8cff'
                  : b.totalMinutes > 0
                    ? '#ef4444'
                    : 'rgba(16, 185, 129, 0.35)';

              // Draw crisp horizontal pixel bricks inside tall bars
              const brickHeight = 6;
              const brickGap = 2;
              const brickCount = Math.max(1, Math.floor(barH / (brickHeight + brickGap)));

              return (
                <g
                  key={b.key}
                  onMouseEnter={() => setHoveredIdx(i)}
                  className="cursor-pointer"
                >
                  {/* Full hover hit zone */}
                  <rect
                    x={padL + i * colW}
                    y={padT}
                    width={colW}
                    height={plotH + padB}
                    fill={isHovered ? 'rgba(148, 163, 184, 0.06)' : 'transparent'}
                  />

                  {val === 0 && metric === 'minutes' ? (
                    <rect
                      x={x}
                      y={padT + plotH - 3}
                      width={barW}
                      height={3}
                      fill={blockColor}
                    />
                  ) : (
                    Array.from({ length: brickCount }).map((_, bi) => {
                      const by = padT + plotH - (bi + 1) * (brickHeight + brickGap) + brickGap;
                      const opacity = isHovered ? 0.95 : 0.45 + (bi / Math.max(1, brickCount)) * 0.4;
                      return (
                        <rect
                          key={bi}
                          x={x}
                          y={Math.max(padT, by)}
                          width={barW}
                          height={brickHeight}
                          fill={blockColor}
                          fillOpacity={opacity}
                        />
                      );
                    })
                  )}

                  {/* Subtle top cap */}
                  {val > 0 && (
                    <rect
                      x={x}
                      y={Math.max(padT, y)}
                      width={barW}
                      height={2}
                      fill={metric === 'probability' ? '#8fe3ff' : '#fca5a5'}
                    />
                  )}

                  {/* X-axis label */}
                  <text
                    x={padL + i * colW + colW / 2}
                    y={chartH - 9}
                    textAnchor="middle"
                    fill={b.isCurrent || isHovered ? '#e2e8f0' : '#64748b'}
                    fontSize="10"
                    fontWeight={b.isCurrent ? '600' : '400'}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {b.label}
                  </text>
                </g>
              );
            })}

            {/* Crisp overlay trend polyline connecting centers */}
            {buckets.length > 1 && (
              <polyline
                fill="none"
                stroke={metric === 'probability' ? '#8fe3ff' : '#38bdf8'}
                strokeOpacity={0.55}
                strokeWidth={1.5}
                points={linePoints}
                pointerEvents="none"
              />
            )}

            {/* Pixel square nodes on trend line */}
            {buckets.map((b, i) => {
              const val = metric === 'minutes' ? b.totalMinutes : b.probabilityPct;
              const x = padL + i * colW + colW / 2;
              const y = padT + plotH - (val / yMax) * plotH;
              const isHovered = hoveredIdx === i;
              return (
                <rect
                  key={`node-${b.key}`}
                  x={x - (isHovered ? 3.5 : 2)}
                  y={y - (isHovered ? 3.5 : 2)}
                  width={isHovered ? 7 : 4}
                  height={isHovered ? 7 : 4}
                  fill={isHovered ? '#ffffff' : '#8fe3ff'}
                  pointerEvents="none"
                />
              );
            })}
          </svg>
        </div>

        {totalIncidents === 0 && (
          <p className="text-[11px] text-slate-500 pt-1">
            Baseline shows 100% observed uptime for this area. Confirmed outage and restoration reports update this graph live.
          </p>
        )}
      </div>
    </section>
  );
};
