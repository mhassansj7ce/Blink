import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Lightbulb,
  LightbulbOff,
  LocateFixed,
  MapPin,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { BlinkLogo } from './components/BlinkLogo';
import { ConfirmModal } from './components/ConfirmModal';
import { GoogleMapEmbed } from './components/GoogleMapEmbed';
import { OutageAnalyticsChart } from './components/OutageAnalyticsChart';
import { PixelRadialGauge } from './components/PixelRadialGauge';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import type {
  AreaHistoryEvent,
  GeoReport,
  LiveLocation,
  OutageLogEntry,
  ServerWSMessage,
} from './types/blink';
import {
  buildAnalyticsSeries,
  computeAutoReasoning,
  filterAreaHistory,
} from './utils/analytics';
import {
  computeMedianMinutes,
  computeNearbySummary,
  formatCoords,
  formatDurationClock,
} from './utils/geo';

const STORAGE_KEYS = {
  DEVICE_ID: 'blink_device_id_v2',
  LOGS: 'blink_outage_logs_v2',
  ACTIVE_OUTAGE: 'blink_active_outage_v2',
  LAST_LOCATION: 'blink_last_location_v2',
};

function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(STORAGE_KEYS.DEVICE_ID);
    if (existing) return existing;
    const generated = `blk-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    localStorage.setItem(STORAGE_KEYS.DEVICE_ID, generated);
    return generated;
  } catch {
    return `blk-${Date.now().toString(36)}`;
  }
}

interface SearchPlaceResult {
  lat: number;
  lng: number;
  displayName: string;
}

export default function App() {
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);

  const [location, setLocation] = useState<LiveLocation | null>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.LAST_LOCATION);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<LiveLocation>;
        if (
          parsed &&
          typeof parsed.lat === 'number' &&
          Number.isFinite(parsed.lat) &&
          typeof parsed.lng === 'number' &&
          Number.isFinite(parsed.lng)
        ) {
          return parsed as LiveLocation;
        }
      }
    } catch {
      // Ignore storage error
    }
    return null;
  });

  const [gpsState, setGpsState] = useState<'idle' | 'locating' | 'granted' | 'denied'>('idle');
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [isWatchingGps, setIsWatchingGps] = useState(false);
  const watchIdRef = useRef<number | null>(null);

  // Manual place search toggle & state
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchPlaceResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Power status + confirmation dialog
  const [activeOutageStart, setActiveOutageStart] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.ACTIVE_OUTAGE);
      return raw && Number.isFinite(Number(raw)) ? Number(raw) : null;
    } catch {
      return null;
    }
  });
  const [pendingAction, setPendingAction] = useState<'out' | 'lit' | null>(null);

  const [logs, setLogs] = useState<OutageLogEntry[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.LOGS);
      if (raw) {
        const parsed = JSON.parse(raw) as OutageLogEntry[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore storage error
    }
    return [];
  });

  // Real-time reports & server area history via WebSocket
  const [reports, setReports] = useState<GeoReport[]>([]);
  const [historyEvents, setHistoryEvents] = useState<AreaHistoryEvent[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [activeClients, setActiveClients] = useState(1);
  const wsRef = useRef<WebSocket | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Analytics chart range
  const [chartRange, setChartRange] = useState<'24h' | '7d' | '30d'>('7d');

  const isPowerOut = activeOutageStart !== null;

  // Persist local state
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.LOGS, JSON.stringify(logs));
      if (location) {
        localStorage.setItem(STORAGE_KEYS.LAST_LOCATION, JSON.stringify(location));
      }
      if (activeOutageStart !== null) {
        localStorage.setItem(STORAGE_KEYS.ACTIVE_OUTAGE, String(activeOutageStart));
      } else {
        localStorage.removeItem(STORAGE_KEYS.ACTIVE_OUTAGE);
      }
    } catch {
      // Storage unavailable
    }
  }, [logs, location, activeOutageStart]);

  // Timer for live outage stopwatch
  useEffect(() => {
    const interval = setInterval(() => {
      setNowTick(Date.now());
    }, isPowerOut ? 1000 : 30_000);
    return () => clearInterval(interval);
  }, [isPowerOut]);

  // Reverse geocode GPS coordinates via keyless Nominatim proxy
  const resolveCoordinates = useCallback(
    async (lat: number, lng: number, accuracyMeters: number | null) => {
      setLocation({
        lat,
        lng,
        accuracyMeters,
        placeLabel: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        subLabel: 'Resolving street address...',
        source: 'gps',
        updatedAt: Date.now(),
      });

      try {
        const res = await fetch(`/api/reverse-geocode?lat=${lat}&lng=${lng}`);
        if (res.ok) {
          const data = (await res.json()) as { placeLabel?: string; subLabel?: string };
          setLocation((prev) =>
            prev
              ? {
                  ...prev,
                  placeLabel: data.placeLabel || prev.placeLabel,
                  subLabel: data.subLabel || 'Live GPS location',
                }
              : prev
          );
        }
      } catch {
        setLocation((prev) => (prev ? { ...prev, subLabel: 'Live GPS coordinates' } : prev));
      }
    },
    []
  );

  const requestPreciseLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsState('denied');
      setShowSearch(true);
      setGpsError('Browser geolocation is unavailable. Search your street or city below.');
      return;
    }

    setGpsState('locating');
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsState('granted');
        resolveCoordinates(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      },
      (err) => {
        setGpsState('denied');
        setShowSearch(true);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError('Location permission denied. Allow GPS access or search your street below.');
        } else {
          setGpsError('Could not obtain a GPS fix. Try again or search your street below.');
        }
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 15_000 }
    );
  }, [resolveCoordinates]);

  // Request precise location automatically on first visit
  useEffect(() => {
    if (!location) {
      requestPreciseLocation();
    }
  }, [location, requestPreciseLocation]);

  const toggleLiveTracking = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;
    if (isWatchingGps) {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setIsWatchingGps(false);
      return;
    }

    setGpsState('locating');
    setIsWatchingGps(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsState('granted');
        setGpsError(null);
        resolveCoordinates(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      },
      () => {
        setGpsState('denied');
        setIsWatchingGps(false);
      },
      { enableHighAccuracy: true, maximumAge: 10_000 }
    );
  }, [isWatchingGps, resolveCoordinates]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  // WebSocket real-time synchronization
  useEffect(() => {
    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = () => {
      if (closed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = socket;

      socket.onopen = () => {
        attempt = 0;
        setWsConnected(true);
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as ServerWSMessage;
          if (msg.type === 'init') {
            if (Array.isArray(msg.reports)) setReports(msg.reports);
            if (Array.isArray(msg.history)) setHistoryEvents(msg.history);
            if (typeof msg.activeClients === 'number') setActiveClients(msg.activeClients);
          } else if (msg.type === 'report:updated' && msg.report) {
            if (typeof msg.activeClients === 'number') setActiveClients(msg.activeClients);
            setReports((prev) => [
              ...prev.filter((r) => r.deviceId !== msg.report.deviceId),
              msg.report,
            ]);
            if (msg.event) {
              const incomingEvent = msg.event;
              setHistoryEvents((prev) => {
                if (prev.some((e) => e.id === incomingEvent.id)) return prev;
                return [...prev.slice(-499), incomingEvent];
              });
            }
          } else if (msg.type === 'presence' && typeof msg.activeClients === 'number') {
            setActiveClients(msg.activeClients);
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
        wsRef.current = null;
        if (!closed) {
          const delay = Math.min(10_000, 1000 * Math.pow(1.5, attempt++));
          reconnectTimer = setTimeout(connect, delay);
        }
      };

      socket.onerror = () => {
        socket.close();
      };
    };

    connect();

    fetch('/api/reports')
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            reports?: GeoReport[];
            history?: AreaHistoryEvent[];
            activeClients?: number;
          } | null
        ) => {
          if (Array.isArray(data?.reports)) setReports(data.reports);
          if (Array.isArray(data?.history)) setHistoryEvents(data.history);
          if (typeof data?.activeClients === 'number') setActiveClients(data.activeClients);
        }
      )
      .catch(() => {});

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, []);

  // Fetch area-specific analytics history whenever coordinates change meaningfully
  useEffect(() => {
    if (!location) return;
    fetch(`/api/analytics?lat=${location.lat}&lng=${location.lng}&radiusKm=2.5`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { events?: AreaHistoryEvent[] } | null) => {
        if (Array.isArray(data?.events) && data.events.length > 0) {
          setHistoryEvents((prev) => {
            const existingIds = new Set(prev.map((e) => e.id));
            const merged = [...prev];
            for (const evt of data.events!) {
              if (!existingIds.has(evt.id)) merged.push(evt);
            }
            return merged.slice(-600);
          });
        }
      })
      .catch(() => {});
  }, [location?.lat, location?.lng]);

  const handlePlaceSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) return;
    setIsSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/search-place?q=${encodeURIComponent(trimmed)}`);
      const data = (await res.json()) as { results?: SearchPlaceResult[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not search location');
      setSearchResults(data.results ?? []);
      if (!data.results || data.results.length === 0) {
        setSearchError('No matching places found. Try a street or neighbourhood name.');
      }
    } catch (err: unknown) {
      setSearchError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setIsSearching(false);
    }
  };

  const selectSearchedPlace = (item: SearchPlaceResult) => {
    const parts = item.displayName.split(',').map((s) => s.trim());
    setLocation({
      lat: item.lat,
      lng: item.lng,
      accuracyMeters: null,
      placeLabel: parts.slice(0, 2).join(', ') || item.displayName,
      subLabel: parts.slice(2, 4).join(', ') || 'Selected location',
      source: 'search',
      updatedAt: Date.now(),
    });
    setSearchResults([]);
    setSearchError(null);
    setGpsError(null);
    setShowSearch(false);
  };

  const nearbySummary = useMemo(() => {
    if (!location) {
      return {
        within500mOut: 0,
        within500mLit: 0,
        within2kmOut: 0,
        within2kmLit: 0,
        nearbyReports: [],
      };
    }
    return computeNearbySummary(reports, location.lat, location.lng, deviceId);
  }, [reports, location, deviceId]);

  const areaHistory = useMemo(
    () => filterAreaHistory(historyEvents, location, 2.5),
    [historyEvents, location]
  );

  const reasoning = useMemo(
    () =>
      computeAutoReasoning({
        location,
        isPowerOut,
        activeOutageStart,
        reports,
        areaHistory,
        localLogs: logs,
        ownDeviceId: deviceId,
        now: nowTick,
      }),
    [location, isPowerOut, activeOutageStart, reports, areaHistory, logs, deviceId, nowTick]
  );

  const analytics = useMemo(
    () =>
      buildAnalyticsSeries({
        range: chartRange,
        areaHistory,
        localLogs: logs,
        location,
        activeOutageStart,
        now: nowTick,
      }),
    [chartRange, areaHistory, logs, location, activeOutageStart, nowTick]
  );

  const medianDuration = useMemo(() => computeMedianMinutes(logs), [logs]);

  const sendReport = useCallback(
    async (status: 'lit' | 'out') => {
      if (!location) return;
      const now = Date.now();
      const reportId = `${deviceId}-${now}-${Math.random().toString(36).slice(2, 6)}`;
      const optimistic: GeoReport = {
        deviceId,
        lat: location.lat,
        lng: location.lng,
        placeLabel: location.placeLabel,
        status,
        updatedAt: now,
      };

      setReports((prev) => [...prev.filter((r) => r.deviceId !== deviceId), optimistic]);

      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'report:toggle',
            reportId,
            deviceId,
            lat: location.lat,
            lng: location.lng,
            placeLabel: location.placeLabel,
            status,
          })
        );
      } else {
        await fetch('/api/report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reportId,
            deviceId,
            lat: location.lat,
            lng: location.lng,
            placeLabel: location.placeLabel,
            status,
          }),
        }).catch(() => {});
      }
    },
    [deviceId, location]
  );

  const handleConfirmPowerAction = () => {
    if (!pendingAction || !location) {
      setPendingAction(null);
      return;
    }

    const now = Date.now();
    if (pendingAction === 'out') {
      setActiveOutageStart(now);
      sendReport('out');
    } else {
      const startedAt = activeOutageStart ?? now - 60_000;
      const durationMinutes = Math.max(1, Math.round((now - startedAt) / 60_000));
      const newEntry: OutageLogEntry = {
        id: `log-${now}`,
        placeLabel: location.placeLabel,
        lat: location.lat,
        lng: location.lng,
        startedAt,
        endedAt: now,
        durationMinutes,
        nearbyOutAtStart: nearbySummary.within2kmOut,
      };
      setLogs((prev) => [newEntry, ...prev]);
      setActiveOutageStart(null);
      sendReport('lit');
    }

    setPendingAction(null);
  };

  const elapsedClock =
    activeOutageStart !== null ? formatDurationClock(nowTick - activeOutageStart) : '00:00:00';

  const gaugeTone: 'emerald' | 'red' | 'amber' | 'sky' =
    reasoning.scope === 'area_outage' || reasoning.scope === 'street_outage'
      ? 'red'
      : reasoning.scope === 'isolated_house' || reasoning.scope === 'nearby_warning'
        ? 'amber'
        : reasoning.scope === 'awaiting_location'
          ? 'sky'
          : 'emerald';

  const reasonerLabelColor =
    gaugeTone === 'red'
      ? 'text-red-400'
      : gaugeTone === 'amber'
        ? 'text-amber-400'
        : gaugeTone === 'sky'
          ? 'text-sky-400'
          : 'text-emerald-400';

  return (
    <div className="min-h-screen bg-[#090d14] text-slate-100 pixel-bg-grid">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#090d14]/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 py-3">
          {/* Zone 1: Animated blinking eye integrated into "blink" wordmark */}
          <a href="#location" className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-[4px] py-0.5">
            <BlinkLogo size="md" />
          </a>

          {/* Zone 2: 4 concise single-line nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
            <a href="#location" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Location
            </a>
            <a href="#map" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Live Map
            </a>
            <a href="#analytics" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Analytics
            </a>
            <a href="#history" className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              History
            </a>
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <PWAInstallButton />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-7 space-y-6">
        {/* STEP 1: PRECISE LOCATION FIRST */}
        <section id="location" className="pixel-card p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                <span className="text-[#8fe3ff] font-medium">Step 1 · Precise Location</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">
                  {wsConnected ? `Live sync · ${activeClients} online` : 'Reconnecting...'}
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-100 truncate">
                {location ? location.placeLabel : 'Detecting your precise location...'}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                <span>{location ? location.subLabel : 'Allow GPS access or search manually'}</span>
                {location && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-300">
                      {formatCoords(location.lat, location.lng)}
                    </span>
                    {location.accuracyMeters !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[#8fe3ff]">
                          ±{Math.round(location.accuracyMeters)}m
                        </span>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={requestPreciseLocation}
                disabled={gpsState === 'locating'}
                className="inline-flex items-center gap-2 pixel-btn bg-[#2b8cff] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3b96ff] disabled:opacity-60 transition-colors cursor-pointer min-h-[40px] whitespace-nowrap"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                {gpsState === 'locating' ? 'Locating...' : location ? 'Refresh GPS' : 'Use Precise GPS'}
              </button>

              <button
                type="button"
                onClick={toggleLiveTracking}
                className={`inline-flex items-center gap-1.5 rounded-[4px] border px-3 py-2 text-xs font-medium transition-colors cursor-pointer min-h-[40px] whitespace-nowrap ${
                  isWatchingGps
                    ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                    : 'border-slate-700 bg-[#0b1019] text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Compass className="w-3.5 h-3.5" />
                {isWatchingGps ? 'Tracking On' : 'Track Live'}
              </button>

              <button
                type="button"
                onClick={() => setShowSearch((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-700 bg-[#0b1019] px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 transition-colors cursor-pointer min-h-[40px] whitespace-nowrap"
              >
                <Search className="w-3.5 h-3.5" />
                {showSearch ? 'Hide Search' : 'Change Area'}
              </button>
            </div>
          </div>

          {gpsError && (
            <div className="rounded-[4px] border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
              {gpsError}
            </div>
          )}

          {(showSearch || !location) && (
            <div className="space-y-2.5 pt-1 border-t border-slate-800/80">
              <form onSubmit={handlePlaceSearch} className="flex flex-col sm:flex-row gap-2 pt-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search street, sector, block, or city..."
                    className="w-full rounded-[4px] border border-slate-700 bg-[#0b1019] pl-9 pr-4 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-[#2b8cff] focus:outline-none min-h-[42px]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isSearching || searchQuery.trim().length < 2}
                  className="rounded-[4px] border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50 transition-colors cursor-pointer min-h-[42px] whitespace-nowrap"
                >
                  {isSearching ? 'Searching...' : 'Set Location'}
                </button>
              </form>

              {searchError && <p className="text-xs text-red-300">{searchError}</p>}

              {searchResults.length > 0 && (
                <div className="divide-y divide-slate-800 pixel-inset overflow-hidden">
                  {searchResults.map((item, idx) => (
                    <button
                      key={`${item.lat}-${item.lng}-${idx}`}
                      type="button"
                      onClick={() => selectSearchedPlace(item)}
                      className="w-full px-3.5 py-2.5 text-left text-xs text-slate-200 hover:bg-slate-800/70 transition-colors flex items-center gap-2 cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span className="truncate">{item.displayName}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* PRIMARY DASHBOARD SPLIT: Power Toggle + Auto-Reasoner (Left 5) | Live Google Map + Pixel Shadows (Right 7) */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 5 Columns: Step 2 Power Control & Auto Reasoner Gauge */}
          <div className="lg:col-span-5 space-y-6">
            {/* Step 2: Light On / Off Card with Confirmation */}
            <div className="pixel-card p-5 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-medium text-slate-400">Step 2 · Report Power Status</div>
                  <h2
                    className={`mt-1 text-xl font-bold ${
                      isPowerOut ? 'text-red-400' : 'text-emerald-400'
                    }`}
                  >
                    {isPowerOut ? 'Power is OFF' : 'Power is ON'}
                  </h2>
                </div>
                {isPowerOut && (
                  <div className="text-right font-mono">
                    <div className="text-[11px] text-slate-400">Elapsed</div>
                    <div className="text-base font-semibold text-red-300">{elapsedClock}</div>
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={!location}
                onClick={() => setPendingAction(isPowerOut ? 'lit' : 'out')}
                className={`w-full flex items-center justify-center gap-3 pixel-btn px-6 py-4 text-base font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer min-h-[60px] ${
                  isPowerOut
                    ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                    : 'bg-red-500 text-white hover:bg-red-400'
                }`}
              >
                {isPowerOut ? (
                  <>
                    <Lightbulb className="w-5 h-5" />
                    <span>Light&apos;s back</span>
                  </>
                ) : (
                  <>
                    <LightbulbOff className="w-5 h-5" />
                    <span>Light&apos;s gone</span>
                  </>
                )}
              </button>

              <p className="text-[11px] text-slate-400 text-center">
                Requires confirmation before updating your pixel block on the live map.
              </p>
            </div>

            {/* Automatic Spatial Reasoner & Pixel Radial Gauge (inspired by overview references) */}
            <div className="pixel-card p-5 space-y-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-100">Automatic Area Reasoner</h2>
                <span className={`font-mono text-xs font-semibold ${reasonerLabelColor}`}>
                  {reasoning.label}
                </span>
              </div>

              {/* Centered Pixel Radial Gauge flanked by 500m / 2km live stats */}
              <div className="flex items-center justify-between gap-2 sm:px-2">
                <div className="text-center min-w-[68px]">
                  <div className="text-[10px] text-slate-400">Within 500m</div>
                  <div className="mt-1 font-mono text-base font-bold text-red-400">
                    {nearbySummary.within500mOut}
                  </div>
                  <div className="text-[10px] text-slate-500">dark reports</div>
                </div>

                <PixelRadialGauge
                  valuePct={isPowerOut ? reasoning.outageProbabilityPct : reasoning.gridStabilityPct}
                  label={isPowerOut ? 'Area Cut Risk' : 'Grid Stability'}
                  sublabel={isPowerOut ? reasoning.label : `${nearbySummary.within2kmLit} lit nearby`}
                  tone={gaugeTone}
                  size={156}
                />

                <div className="text-center min-w-[68px]">
                  <div className="text-[10px] text-slate-400">Within 2 km</div>
                  <div className="mt-1 font-mono text-base font-bold text-slate-100">
                    {nearbySummary.within2kmOut}
                  </div>
                  <div className="text-[10px] text-slate-500">dark reports</div>
                </div>
              </div>

              {/* Plain-language Verdict */}
              <div className="space-y-1.5 text-center sm:text-left">
                <h3 className="text-base font-semibold text-slate-100 text-balance">
                  {reasoning.headline}
                </h3>
                <p className="text-xs leading-relaxed text-slate-300">{reasoning.explanation}</p>
              </div>

              {/* 3-Column Divided Strip (inspired by tracker mockups) */}
              <div className="grid grid-cols-3 divide-x divide-slate-800 pixel-inset text-center">
                <div className="py-2.5 px-2">
                  <div className="font-mono text-sm font-semibold text-slate-100">
                    {reasoning.confidencePct}%
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-400">Confidence</div>
                </div>
                <div className="py-2.5 px-2">
                  <div className="font-mono text-sm font-semibold text-[#8fe3ff]">
                    {reasoning.outageProbabilityPct}%
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-400">
                    {isPowerOut ? 'Wider Cut' : '1h Cut Prob.'}
                  </div>
                </div>
                <div className="py-2.5 px-2">
                  <div className="font-mono text-sm font-semibold text-slate-100">
                    {isPowerOut && reasoning.estimatedRestoreMinutes !== null
                      ? `~${reasoning.estimatedRestoreMinutes}m`
                      : medianDuration !== null
                        ? `${medianDuration}m`
                        : '—'}
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-400">
                    {isPowerOut ? 'Est. Back' : 'Median Cut'}
                  </div>
                </div>
              </div>

              {/* Evidence Signals */}
              <div className="space-y-2 border-t border-slate-800/80 pt-3.5">
                <div className="text-[11px] font-medium text-slate-400">Reasoning Signals</div>
                <ul className="space-y-1.5 text-xs text-slate-300">
                  {reasoning.factors.map((factor, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="font-mono text-[10px] text-[#8fe3ff] mt-0.5">
                        0{idx + 1}.
                      </span>
                      <span>{factor}</span>
                    </li>
                  ))}
                </ul>
                <p className="pt-1 text-xs text-slate-400">
                  <span className="text-slate-200 font-medium">Suggestion:</span> {reasoning.actionTip}
                </p>
              </div>
            </div>
          </div>

          {/* Right 7 Columns: Live Google Map with Subtle Green/Red Pixelated Outage Block Shadows */}
          <div id="map" className="lg:col-span-7 pixel-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  Live Outage Map &amp; Pixel Shadow Blocks
                </h2>
                <p className="text-xs text-slate-400">
                  Subtle green and red shadows mark reported power status over actual Google Maps places.
                </p>
              </div>
              {location && (
                <span className="font-mono text-xs text-slate-400">
                  {formatCoords(location.lat, location.lng)}
                </span>
              )}
            </div>

            <GoogleMapEmbed
              location={location}
              isPowerOut={isPowerOut}
              reports={reports}
              ownDeviceId={deviceId}
              onRequestLocation={requestPreciseLocation}
              isLocating={gpsState === 'locating'}
            />
          </div>
        </section>

        {/* AREA ANALYTICAL ENGINE: Outage Graph & Probability */}
        <OutageAnalyticsChart
          areaName={location ? location.placeLabel : 'your area'}
          range={chartRange}
          onChangeRange={setChartRange}
          buckets={analytics.buckets}
          totalIncidents={analytics.totalIncidents}
          totalMinutes={analytics.totalMinutes}
          avgDurationMinutes={analytics.avgDurationMinutes}
          uptimePct={analytics.uptimePct}
          peakLabel={analytics.peakLabel}
          nextHourProbabilityPct={reasoning.outageProbabilityPct}
        />

        {/* LOWER 2-COLUMN SPLIT: Live Nearby Reports + Personal Outage History */}
        <section id="history" className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Live Nearby Reports */}
          <div className="pixel-card p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-100">Nearby Reports (2 km)</h2>
                <p className="text-xs text-slate-400">Live status synced from devices around you.</p>
              </div>
              <Users className="w-4 h-4 text-slate-400" />
            </div>

            {nearbySummary.nearbyReports.length === 0 ? (
              <div className="pixel-inset p-5 text-xs text-slate-400">
                No other user reports within 2 km yet. Nearby confirmed reports will appear here and shade the map blocks automatically.
              </div>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {nearbySummary.nearbyReports.slice(0, 6).map((rep) => (
                  <div
                    key={rep.deviceId}
                    className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-200 truncate">{rep.placeLabel}</div>
                      <div className="text-slate-400 font-mono mt-0.5">
                        {rep.distanceKm < 1
                          ? `${Math.round(rep.distanceKm * 1000)}m away`
                          : `${rep.distanceKm.toFixed(1)}km away`}{' '}
                        ·{' '}
                        {new Date(rep.updatedAt).toLocaleTimeString([], {
                          hour: 'numeric',
                          minute: '2-digit',
                        })}
                      </div>
                    </div>
                    <span
                      className={`font-mono font-semibold whitespace-nowrap ${
                        rep.status === 'out' ? 'text-red-400' : 'text-emerald-400'
                      }`}
                    >
                      {rep.status === 'out' ? 'Light Off' : 'Light On'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Personal Outage Log */}
          <div className="pixel-card p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-100">Your Outage Log</h2>
                <p className="text-xs text-slate-400">
                  Stored locally to refine median restoration estimates and area graphs.
                </p>
              </div>
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLogs([])}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-400 hover:text-red-300 hover:border-red-500/40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear
                </button>
              )}
            </div>

            {logs.length === 0 ? (
              <div className="pixel-inset p-5 text-xs text-slate-400">
                No outages logged yet. Confirm &ldquo;Light&apos;s gone&rdquo; and &ldquo;Light&apos;s back&rdquo; to build your street&apos;s timeline.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2 pr-3 font-medium">Location &amp; Time</th>
                      <th className="py-2 px-3 font-medium">Duration</th>
                      <th className="py-2 pl-3 text-right font-medium">Nearby Out</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {logs.slice(0, 8).map((entry) => (
                      <tr key={entry.id}>
                        <td className="py-2.5 pr-3">
                          <div className="text-slate-200 truncate max-w-[200px]">{entry.placeLabel}</div>
                          <div className="font-mono text-slate-400">
                            {new Date(entry.startedAt).toLocaleDateString([], {
                              month: 'short',
                              day: 'numeric',
                            })}{' '}
                            ·{' '}
                            {new Date(entry.startedAt).toLocaleTimeString([], {
                              hour: 'numeric',
                              minute: '2-digit',
                            })}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-emerald-400 whitespace-nowrap">
                          {entry.durationMinutes} min
                        </td>
                        <td className="py-2.5 pl-3 text-right font-mono text-slate-300">
                          {entry.nearbyOutAtStart}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-800/70 mt-10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <BlinkLogo size="sm" />
          <span>No API keys · Real GPS location · Live neighbourhood power tracker</span>
        </div>
      </footer>

      <ConfirmModal
        open={pendingAction !== null}
        nextAction={pendingAction ?? 'out'}
        placeLabel={location?.placeLabel ?? 'Current Location'}
        coordsLabel={location ? formatCoords(location.lat, location.lng) : ''}
        elapsedText={isPowerOut ? elapsedClock : null}
        onCancel={() => setPendingAction(null)}
        onConfirm={handleConfirmPowerAction}
      />

      <OfflineIndicator />
    </div>
  );
}
