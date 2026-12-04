import React, { useMemo, useState } from 'react';
import { ExternalLink, Eye, EyeOff, Globe, Grid2X2, Hand, Layers, LocateFixed } from 'lucide-react';
import type { GeoReport, LiveLocation } from '../types/blink';

interface GoogleMapEmbedProps {
  location: LiveLocation | null;
  isPowerOut: boolean;
  reports: GeoReport[];
  ownDeviceId: string;
  onRequestLocation: () => void;
  isLocating: boolean;
}

const GRID_COLS = 10;
const GRID_ROWS = 6;

interface BlockCell {
  key: string;
  row: number;
  col: number;
  isCenter: boolean;
  outCount: number;
  litCount: number;
  status: 'out' | 'lit' | 'mixed' | 'halo-out' | 'halo-lit' | 'neutral';
  approxLat: number;
  approxLng: number;
  sampleLabel: string | null;
}

/**
 * Computes approximate degrees covered by the viewport at a given Google Maps zoom level.
 */
function viewportSpanDegrees(lat: number, zoom: number): { latSpan: number; lngSpan: number } {
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const metersPerPixel = (156543.03392 * cosLat) / Math.pow(2, zoom);
  // Approximate rendered map viewport (~780x440 logical px)
  const widthMeters = metersPerPixel * 760;
  const heightMeters = metersPerPixel * 430;
  const latSpan = heightMeters / 111_320;
  const lngSpan = widthMeters / (111_320 * cosLat);
  return { latSpan, lngSpan };
}

export const GoogleMapEmbed: React.FC<GoogleMapEmbedProps> = ({
  location,
  isPowerOut,
  reports,
  ownDeviceId,
  onRequestLocation,
  isLocating,
}) => {
  const [layer, setLayer] = useState<'h' | 'm'>('h');
  const [zoom, setZoom] = useState<number>(17);
  const [showBlocks, setShowBlocks] = useState<boolean>(true);
  const [inspectMode, setInspectMode] = useState<boolean>(false);
  const [activeCellKey, setActiveCellKey] = useState<string | null>(null);

  const cells = useMemo<BlockCell[]>(() => {
    if (!location) return [];
    const { latSpan, lngSpan } = viewportSpanDegrees(location.lat, zoom);
    const latTop = location.lat + latSpan / 2;
    const lngLeft = location.lng - lngSpan / 2;

    const centerRow = Math.floor(GRID_ROWS / 2);
    const centerCol = Math.floor(GRID_COLS / 2);

    const outCounts = Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(0));
    const litCounts = Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(0));
    const labels: Array<Array<string | null>> = Array.from({ length: GRID_ROWS }, () =>
      Array(GRID_COLS).fill(null)
    );

    // Always place the user's current status on the center pixel block
    if (isPowerOut) {
      outCounts[centerRow][centerCol] += 1;
    } else {
      litCounts[centerRow][centerCol] += 1;
    }
    labels[centerRow][centerCol] = location.placeLabel;

    // Map real live reports from other users within last 12 hours onto their Mercator block
    const cutoff = Date.now() - 12 * 3600_000;
    for (const rep of reports) {
      if (rep.deviceId === ownDeviceId) continue;
      if (rep.updatedAt < cutoff) continue;
      const r = Math.floor(((latTop - rep.lat) / latSpan) * GRID_ROWS);
      const c = Math.floor(((rep.lng - lngLeft) / lngSpan) * GRID_COLS);
      if (r >= 0 && r < GRID_ROWS && c >= 0 && c < GRID_COLS) {
        if (rep.status === 'out') outCounts[r][c] += 1;
        else litCounts[r][c] += 1;
        if (!labels[r][c]) labels[r][c] = rep.placeLabel;
      }
    }

    const list: BlockCell[] = [];
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const outC = outCounts[r][c];
        const litC = litCounts[r][c];
        const isCenter = r === centerRow && c === centerCol;

        let status: BlockCell['status'] = 'neutral';
        if (outC > 0 && litC === 0) status = 'out';
        else if (litC > 0 && outC === 0) status = 'lit';
        else if (outC > 0 && litC > 0) status = outC >= litC ? 'out' : 'mixed';
        else {
          // Check immediate orthogonal neighbors for a very faint shadow bleed
          let adjOut = 0;
          let adjLit = 0;
          const dirs = [
            [-1, 0],
            [1, 0],
            [0, -1],
            [0, 1],
          ];
          for (const [dr, dc] of dirs) {
            const nr = r + dr;
            const nc = c + dc;
            if (nr >= 0 && nr < GRID_ROWS && nc >= 0 && nc < GRID_COLS) {
              if (outCounts[nr][nc] > 0) adjOut += outCounts[nr][nc];
              if (litCounts[nr][nc] > 0) adjLit += litCounts[nr][nc];
            }
          }
          if (adjOut > 0 && adjOut >= adjLit) status = 'halo-out';
          else if (adjLit > 0) status = 'halo-lit';
        }

        const approxLat = latTop - ((r + 0.5) / GRID_ROWS) * latSpan;
        const approxLng = lngLeft + ((c + 0.5) / GRID_COLS) * lngSpan;

        list.push({
          key: `b-${r}-${c}`,
          row: r,
          col: c,
          isCenter,
          outCount: outC,
          litCount: litC,
          status,
          approxLat,
          approxLng,
          sampleLabel: labels[r][c],
        });
      }
    }

    return list;
  }, [location, zoom, isPowerOut, reports, ownDeviceId]);

  const activeCell = useMemo(
    () => cells.find((c) => c.key === activeCellKey) ?? null,
    [cells, activeCellKey]
  );

  if (!location) {
    return (
      <div className="flex min-h-[420px] flex-col items-center justify-center pixel-inset pixel-bg-grid p-8 text-center">
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-[4px] border border-sky-500/30 bg-sky-500/10 text-sky-400">
          <LocateFixed className="w-6 h-6" />
        </div>
        <h3 className="text-base font-semibold text-slate-100">Waiting for Precise Location</h3>
        <p className="mt-1.5 max-w-sm text-sm text-slate-400">
          Share GPS access or search your street above to load Google Maps with live pixel outage shadow blocks.
        </p>
        <button
          type="button"
          onClick={onRequestLocation}
          disabled={isLocating}
          className="mt-5 inline-flex items-center gap-2 pixel-btn bg-[#2b8cff] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#3b96ff] disabled:opacity-60 transition-colors cursor-pointer min-h-[44px]"
        >
          <LocateFixed className="w-4 h-4" />
          {isLocating ? 'Detecting Location...' : 'Share Precise Location'}
        </button>
      </div>
    );
  }

  const embedUrl = `https://maps.google.com/maps?q=${location.lat},${location.lng}&t=${layer}&z=${zoom}&ie=UTF8&iwloc=&output=embed`;
  const google3DEarthUrl = `https://www.google.com/maps/@${location.lat},${location.lng},220a,35y,45t/data=!3m1!1e3`;
  const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${location.lat},${location.lng}`;

  const getCellStyle = (cell: BlockCell): string => {
    switch (cell.status) {
      case 'out':
        return 'bg-red-500/28 border-red-400/45 shadow-[inset_0_0_18px_rgba(239,68,68,0.22)]';
      case 'lit':
        return 'bg-emerald-500/20 border-emerald-400/40 shadow-[inset_0_0_16px_rgba(16,185,129,0.16)]';
      case 'mixed':
        return 'bg-amber-500/22 border-amber-400/40';
      case 'halo-out':
        return 'bg-red-500/[0.08] border-red-400/15';
      case 'halo-lit':
        return 'bg-emerald-500/[0.06] border-emerald-400/15';
      default:
        return 'bg-slate-950/[0.04] border-slate-200/[0.06]';
    }
  };

  return (
    <div className="space-y-3">
      {/* Map Controls Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Layer toggle */}
          <div className="flex items-center gap-0.5 pixel-inset p-0.5">
            <button
              type="button"
              onClick={() => setLayer('h')}
              className={`inline-flex items-center gap-1.5 rounded-[3px] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                layer === 'h' ? 'bg-slate-800 text-sky-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Satellite
            </button>
            <button
              type="button"
              onClick={() => setLayer('m')}
              className={`inline-flex items-center gap-1.5 rounded-[3px] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                layer === 'm' ? 'bg-slate-800 text-sky-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Street
            </button>
          </div>

          {/* Zoom scale */}
          <div className="flex items-center gap-0.5 pixel-inset p-0.5">
            {[
              { label: 'Street', value: 18 },
              { label: 'Block', value: 17 },
              { label: 'Area', value: 15 },
            ].map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setZoom(opt.value)}
                className={`rounded-[3px] px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  zoom === opt.value
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Show / Hide pixel outage blocks */}
          <button
            type="button"
            onClick={() => setShowBlocks((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              showBlocks
                ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                : 'border-slate-700 bg-[#0b1019] text-slate-400 hover:text-slate-200'
            }`}
          >
            {showBlocks ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            {showBlocks ? 'Blocks On' : 'Blocks Off'}
          </button>

          {/* Pan vs Inspect blocks */}
          {showBlocks && (
            <button
              type="button"
              onClick={() => {
                setInspectMode((prev) => !prev);
                setActiveCellKey(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                inspectMode
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-slate-700 bg-[#0b1019] text-slate-300 hover:text-slate-100'
              }`}
            >
              {inspectMode ? <Grid2X2 className="w-3.5 h-3.5" /> : <Hand className="w-3.5 h-3.5" />}
              {inspectMode ? 'Inspecting Blocks' : 'Pan Map'}
            </button>
          )}
        </div>
      </div>

      {/* Map Viewport with Pixelated Shadow Block Overlay */}
      <div className="relative overflow-hidden rounded-[6px] border border-slate-800 bg-[#070a10]">
        <iframe
          title={`Google Maps view of ${location.placeLabel}`}
          src={embedUrl}
          className="block w-full h-[400px] lg:h-[460px] border-0 brightness-[0.88] contrast-[1.06]"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          allowFullScreen
        />

        {/* Subtle pixelated green/red outage block shadows */}
        {showBlocks && (
          <div
            className={`absolute inset-0 grid grid-cols-10 grid-rows-6 transition-opacity duration-200 ${
              inspectMode ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'
            }`}
            onMouseLeave={() => setActiveCellKey(null)}
            aria-label="Neighbourhood pixel power status overlay"
          >
            {cells.map((cell) => {
              const isSelected = activeCellKey === cell.key;
              return (
                <div
                  key={cell.key}
                  onMouseEnter={inspectMode ? () => setActiveCellKey(cell.key) : undefined}
                  onClick={inspectMode ? () => setActiveCellKey(cell.key) : undefined}
                  className={`relative border-[0.5px] transition-colors duration-150 ${getCellStyle(cell)} ${
                    isSelected ? 'ring-1 ring-inset ring-white/80 bg-white/10' : ''
                  }`}
                >
                  {/* Crisp pixel reticle corners on user's block */}
                  {cell.isCenter && (
                    <>
                      <span className="absolute top-0 left-0 h-2.5 w-2.5 border-t-2 border-l-2 border-[#8fe3ff]" />
                      <span className="absolute top-0 right-0 h-2.5 w-2.5 border-t-2 border-r-2 border-[#8fe3ff]" />
                      <span className="absolute bottom-0 left-0 h-2.5 w-2.5 border-b-2 border-l-2 border-[#8fe3ff]" />
                      <span className="absolute bottom-0 right-0 h-2.5 w-2.5 border-b-2 border-r-2 border-[#8fe3ff]" />
                      <span
                        className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 h-2.5 w-2.5 border border-slate-950 ${
                          isPowerOut ? 'bg-red-400' : 'bg-emerald-400'
                        }`}
                      />
                    </>
                  )}

                  {/* Compact pixel count indicator for non-center reported blocks */}
                  {!cell.isCenter && (cell.outCount > 0 || cell.litCount > 0) && (
                    <span
                      className={`absolute bottom-1 right-1 px-1 py-0.2 font-mono text-[10px] leading-tight font-semibold bg-slate-950/80 ${
                        cell.outCount >= cell.litCount ? 'text-red-300' : 'text-emerald-300'
                      }`}
                    >
                      {cell.outCount > 0 ? `-${cell.outCount}` : `+${cell.litCount}`}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Minimalist Pixel Compass Indicator (inspired by dark map dashboard reference) */}
        <div
          className="pointer-events-none absolute top-3 right-3 flex h-11 w-11 flex-col items-center justify-center rounded-[4px] border border-slate-700/80 bg-[#0b1019]/85 backdrop-blur-sm font-mono"
          aria-hidden="true"
        >
          <span className="text-[9px] font-bold tracking-wider text-red-400 leading-none">N</span>
          <span className="my-0.5 h-2.5 w-[2px] bg-gradient-to-b from-red-400 to-slate-500" />
          <span className="text-[8px] text-slate-500 leading-none">S</span>
        </div>

        {/* Inspect Mode Live Tooltip Bar */}
        {showBlocks && inspectMode && (
          <div className="pointer-events-none absolute bottom-3 left-3 right-3 sm:right-auto rounded-[4px] border border-slate-700/90 bg-[#0b1019]/92 px-3 py-2 text-xs backdrop-blur-sm">
            {activeCell ? (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                <span className="font-mono font-semibold text-slate-100">
                  Block R{activeCell.row + 1}·C{activeCell.col + 1}
                  {activeCell.isCenter ? ' (Your Location)' : ''}
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span
                  className={
                    activeCell.status === 'out' || activeCell.status === 'halo-out'
                      ? 'text-red-400 font-medium'
                      : activeCell.status === 'lit' || activeCell.status === 'halo-lit'
                        ? 'text-emerald-400 font-medium'
                        : 'text-slate-400'
                  }
                >
                  {activeCell.outCount > 0 || activeCell.litCount > 0
                    ? `${activeCell.outCount} out / ${activeCell.litCount} on`
                    : activeCell.status === 'halo-out'
                      ? 'Adjacent to outage'
                      : activeCell.status === 'halo-lit'
                        ? 'Adjacent to lit block'
                        : 'No reports yet'}
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-mono text-slate-400">
                  {activeCell.approxLat.toFixed(4)}, {activeCell.approxLng.toFixed(4)}
                </span>
              </div>
            ) : (
              <span className="text-slate-300">Hover or tap any pixel block to inspect street reports</span>
            )}
          </div>
        )}
      </div>

      {/* Subtle Legend & External 3D Earth Links */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400 pt-0.5">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 bg-emerald-500/35 border border-emerald-400/70" />
            Power on shadow
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 bg-red-500/40 border border-red-400/80" />
            Outage shadow
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 border border-[#8fe3ff]" />
            Your block
          </span>
        </div>

        <div className="flex items-center gap-4">
          <a
            href={google3DEarthUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 font-medium whitespace-nowrap"
          >
            3D Earth View
            <ExternalLink className="w-3 h-3" />
          </a>
          <a
            href={googleMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-slate-300 hover:text-slate-100 font-medium whitespace-nowrap"
          >
            Open Maps
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>
    </div>
  );
};
