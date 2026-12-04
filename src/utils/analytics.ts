import type {
  AnalyticsBucket,
  AreaHistoryEvent,
  GeoReport,
  LiveLocation,
  OutageLogEntry,
  ReasoningResult,
} from '../types/blink';
import { computeMedianMinutes, computeNearbySummary, haversineKm } from './geo';

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function formatHourShort(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12a';
  if (h < 12) return `${h}a`;
  if (h === 12) return '12p';
  return `${h - 12}p`;
}

/**
 * Filters server history events to the user's current geographic area (default 2.5 km).
 */
export function filterAreaHistory(
  history: AreaHistoryEvent[],
  location: LiveLocation | null,
  radiusKm = 2.5
): AreaHistoryEvent[] {
  if (!location) return [];
  return history.filter((evt) => haversineKm(location.lat, location.lng, evt.lat, evt.lng) <= radiusKm);
}

/**
 * Deterministic local analytical reasoner (zero external API keys).
 * Infers whether an outage is isolated to the user's house, their street, or the wider area,
 * alongside restoration estimate, grid stability score, and next-hour outage probability.
 */
export function computeAutoReasoning(params: {
  location: LiveLocation | null;
  isPowerOut: boolean;
  activeOutageStart: number | null;
  reports: GeoReport[];
  areaHistory: AreaHistoryEvent[];
  localLogs: OutageLogEntry[];
  ownDeviceId: string;
  now?: number;
}): ReasoningResult {
  const {
    location,
    isPowerOut,
    activeOutageStart,
    reports,
    areaHistory,
    localLogs,
    ownDeviceId,
    now = Date.now(),
  } = params;

  if (!location) {
    return {
      scope: 'awaiting_location',
      label: 'Awaiting GPS',
      headline: 'Share your precise location to diagnose your street.',
      explanation: 'Once coordinates are locked, Blink compares nearby live reports and local area history automatically.',
      actionTip: 'Enable GPS access or search your street above to begin.',
      gridStabilityPct: 100,
      outageProbabilityPct: 0,
      confidencePct: 0,
      factors: ['No active location coordinates yet'],
      estimatedRestoreMinutes: null,
    };
  }

  const nearby = computeNearbySummary(reports, location.lat, location.lng, ownDeviceId);
  const currentHour = new Date(now).getHours();

  // Merge area completed durations (server events + local logs)
  const serverDurations = areaHistory
    .filter((e) => e.status === 'lit' && typeof e.durationMinutes === 'number' && e.durationMinutes > 0)
    .map((e) => e.durationMinutes as number);

  const areaLogs = localLogs.filter(
    (l) => haversineKm(location.lat, location.lng, l.lat, l.lng) <= 3.5
  );
  const localMedian = computeMedianMinutes(areaLogs.length > 0 ? areaLogs : localLogs);
  const combinedDurations = [...serverDurations, ...areaLogs.map((l) => l.durationMinutes)];

  let medianMinutes: number | null = localMedian;
  if (combinedDurations.length > 0) {
    const sorted = [...combinedDurations].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    medianMinutes =
      sorted.length % 2 === 0
        ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
        : Math.round(sorted[mid]);
  }

  // Historical hourly frequency in current hour ±1h window
  const allOutageStarts: number[] = [
    ...areaHistory.filter((e) => e.status === 'out').map((e) => e.timestamp),
    ...areaLogs.map((l) => l.startedAt),
  ];

  const matchingHourOutages = allOutageStarts.filter((ts) => {
    const h = new Date(ts).getHours();
    const diff = Math.min(Math.abs(h - currentHour), 24 - Math.abs(h - currentHour));
    return diff <= 1;
  }).length;

  const recent24hOutages = allOutageStarts.filter((ts) => now - ts <= 24 * 3600_000).length;

  const totalNearbyReports = nearby.within2kmOut + nearby.within2kmLit;
  const totalSamples = totalNearbyReports + allOutageStarts.length;

  // Transparent confidence percentage based on evidence volume
  const confidencePct = clamp(
    28 + Math.min(42, totalNearbyReports * 12) + Math.min(30, allOutageStarts.length * 5),
    28,
    96
  );

  // Elapsed & estimated remaining restoration
  const elapsedMinutes =
    isPowerOut && activeOutageStart !== null
      ? Math.max(0, Math.round((now - activeOutageStart) / 60_000))
      : null;

  const estimatedRestoreMinutes =
    isPowerOut && medianMinutes !== null && elapsedMinutes !== null
      ? Math.max(1, medianMinutes - elapsedMinutes)
      : isPowerOut
        ? medianMinutes
        : null;

  // Base historical outage probability for the next 60 min
  const historicalRiskBase =
    allOutageStarts.length > 0
      ? Math.min(48, (matchingHourOutages / Math.max(1, allOutageStarts.length)) * 42 + recent24hOutages * 6)
      : 10;

  const factors: string[] = [
    `${nearby.within500mOut} dark and ${nearby.within500mLit} lit report${nearby.within500mLit === 1 ? '' : 's'} within 500m`,
    `${nearby.within2kmOut} dark report${nearby.within2kmOut === 1 ? '' : 's'} within 2 km sector`,
    allOutageStarts.length > 0
      ? `${matchingHourOutages} of ${allOutageStarts.length} recorded area outage${allOutageStarts.length === 1 ? '' : 's'} occurred around ${formatHourShort(currentHour)}`
      : 'No historical outages logged for this area yet',
  ];

  if (isPowerOut) {
    // 1. Area / Feeder-wide outage
    if (nearby.within2kmOut >= 3 || (nearby.within500mOut >= 2 && nearby.within2kmOut >= 2)) {
      const ratioOut = nearby.within2kmOut / Math.max(1, totalNearbyReports);
      const prob = clamp(72 + ratioOut * 24, 72, 98);
      const stability = clamp(100 - prob, 8, 30);
      factors.push('Spatial cluster extends across multiple neighbouring blocks');
      return {
        scope: 'area_outage',
        label: 'Surrounding Area Out',
        headline: 'Your surrounding area is also without power.',
        explanation: `${nearby.within2kmOut} nearby users within 2 km (${nearby.within500mOut} within 500m) are also reporting an outage. This pattern indicates a wider feeder trip or scheduled load-shedding.`,
        actionTip: 'Conserve inverter/UPS charge and avoid toggling your main breaker repeatedly.',
        gridStabilityPct: stability,
        outageProbabilityPct: prob,
        confidencePct,
        factors,
        estimatedRestoreMinutes,
      };
    }

    // 2. Street / Adjacent block outage
    if (nearby.within500mOut >= 1 || nearby.within2kmOut >= 1) {
      const prob = clamp(58 + nearby.within500mOut * 14 + nearby.within2kmOut * 7, 58, 86);
      const stability = clamp(100 - prob, 18, 44);
      factors.push('Adjacent reports confirm the fault is outside your house wiring');
      return {
        scope: 'street_outage',
        label: 'Street / Block Out',
        headline: 'It is not just your house — nearby neighbours are dark too.',
        explanation: `${nearby.within500mOut > 0 ? `${nearby.within500mOut} neighbour within 500m` : `${nearby.within2kmOut} report within 2 km`} matches your outage report. Likely a street transformer or shared phase cut.`,
        actionTip: 'Check back in a few minutes as additional street reports confirm whether the whole feeder is down.',
        gridStabilityPct: stability,
        outageProbabilityPct: prob,
        confidencePct,
        factors,
        estimatedRestoreMinutes,
      };
    }

    // 3. Isolated to user's house
    const litNeighborsExist = nearby.within500mLit > 0;
    const isolatedProb = litNeighborsExist ? 18 : 34;
    const stability = litNeighborsExist ? 82 : 66;
    factors.push(
      litNeighborsExist
        ? `${nearby.within500mLit} close neighbour reports power ON — strong isolated-house signal`
        : 'Zero other outage reports nearby — could be your fuse or first report on the street'
    );
    return {
      scope: 'isolated_house',
      label: 'Likely Just Your House',
      headline: litNeighborsExist
        ? 'Only your location reports no power — neighbours are lit.'
        : 'Only your report is dark so far.',
      explanation: litNeighborsExist
        ? `${nearby.within500mLit} user${nearby.within500mLit === 1 ? '' : 's'} within 500m confirm power is ON. Inspect your main breaker, RCD, meter, or house phase selector.`
        : 'No surrounding users have reported an outage yet. Either check your main breaker/phase, or you are the first on your street to log a fresh cut.',
      actionTip: 'Check your DB box / main breaker and confirm if street lights outside are on.',
      gridStabilityPct: stability,
      outageProbabilityPct: isolatedProb,
      confidencePct: litNeighborsExist ? Math.max(confidencePct, 62) : Math.min(confidencePct, 52),
      factors,
      estimatedRestoreMinutes,
    };
  }

  // Power is currently ON for user
  if (nearby.within500mOut >= 1 || nearby.within2kmOut >= 2) {
    const prob = clamp(historicalRiskBase + nearby.within500mOut * 22 + nearby.within2kmOut * 10, 35, 84);
    const stability = clamp(100 - prob, 22, 65);
    factors.push('Active outage reports adjacent to your powered block');
    return {
      scope: 'nearby_warning',
      label: 'Nearby Outage Detected',
      headline: 'You have power, but surrounding blocks are out.',
      explanation: `${nearby.within2kmOut} user${nearby.within2kmOut === 1 ? '' : 's'} within 2 km (${nearby.within500mOut} within 500m) currently report no power. Adjacent feeder switching increases cut probability.`,
      actionTip: 'Top up phone, laptop, and backup battery now in case the outage spreads to your block.',
      gridStabilityPct: stability,
      outageProbabilityPct: prob,
      confidencePct,
      factors,
      estimatedRestoreMinutes: null,
    };
  }

  // Normal grid operation
  const normalProb = clamp(historicalRiskBase + nearby.within2kmOut * 8, 6, 45);
  const stability = clamp(100 - normalProb, 55, 96);
  return {
    scope: 'power_normal',
    label: 'Grid Stable',
    headline: 'Power is on for you and your surrounding area.',
    explanation:
      nearby.within2kmLit > 0
        ? `No nearby outages reported, with ${nearby.within2kmLit} lit neighbour report${nearby.within2kmLit === 1 ? '' : 's'} confirming steady supply.`
        : 'No active outage reports around your coordinates. Historical logging will sharpen next-hour probability.',
    actionTip: 'You are all clear. Confirm "Light\'s gone" only if your supply actually cuts.',
    gridStabilityPct: stability,
    outageProbabilityPct: normalProb,
    confidencePct,
    factors,
    estimatedRestoreMinutes: null,
  };
}

/**
 * Builds time-series buckets for the pixel-stepped outage graph over 24h, 7d, or 30d.
 */
export function buildAnalyticsSeries(params: {
  range: '24h' | '7d' | '30d';
  areaHistory: AreaHistoryEvent[];
  localLogs: OutageLogEntry[];
  location: LiveLocation | null;
  activeOutageStart: number | null;
  now?: number;
}): {
  buckets: AnalyticsBucket[];
  totalIncidents: number;
  totalMinutes: number;
  avgDurationMinutes: number;
  uptimePct: number;
  peakLabel: string;
} {
  const { range, areaHistory, localLogs, location, activeOutageStart, now = Date.now() } = params;

  const areaLogs = location
    ? localLogs.filter((l) => haversineKm(location.lat, location.lng, l.lat, l.lng) <= 3.5)
    : localLogs;

  // Deduplicate outage occurrences by approximate timestamp window
  const incidents: Array<{ startedAt: number; durationMinutes: number }> = [];

  for (const log of areaLogs) {
    incidents.push({ startedAt: log.startedAt, durationMinutes: Math.max(1, log.durationMinutes) });
  }

  for (const evt of areaHistory) {
    if (evt.status === 'out') {
      const alreadyCaptured = incidents.some((inc) => Math.abs(inc.startedAt - evt.timestamp) < 90_000);
      if (!alreadyCaptured) {
        // Pair with next lit event from same device if present
        const nextLit = areaHistory.find(
          (e) => e.deviceId === evt.deviceId && e.status === 'lit' && e.timestamp > evt.timestamp
        );
        const dur = nextLit
          ? Math.max(1, Math.round((nextLit.timestamp - evt.timestamp) / 60_000))
          : Math.min(180, Math.max(1, Math.round((now - evt.timestamp) / 60_000)));
        incidents.push({ startedAt: evt.timestamp, durationMinutes: dur });
      }
    }
  }

  if (activeOutageStart !== null) {
    const already = incidents.some((inc) => Math.abs(inc.startedAt - activeOutageStart) < 90_000);
    if (!already) {
      incidents.push({
        startedAt: activeOutageStart,
        durationMinutes: Math.max(1, Math.round((now - activeOutageStart) / 60_000)),
      });
    }
  }

  const buckets: AnalyticsBucket[] = [];
  const rangeTotalMinutes = range === '24h' ? 24 * 60 : range === '7d' ? 7 * 24 * 60 : 30 * 24 * 60;

  if (range === '24h') {
    // 12 two-hour buckets across the last 24 hours
    const bucketMs = 2 * 3600_000;
    const endAligned = new Date(now);
    endAligned.setMinutes(0, 0, 0);
    const baseMs = endAligned.getTime() - 11 * bucketMs;

    for (let i = 0; i < 12; i++) {
      const start = baseMs + i * bucketMs;
      const end = start + bucketMs;
      const d = new Date(start);
      const matching = incidents.filter((inc) => inc.startedAt >= start && inc.startedAt < end);
      const mins = matching.reduce((sum, m) => sum + Math.min(120, m.durationMinutes), 0);
      buckets.push({
        key: `h-${i}`,
        label: formatHourShort(d.getHours()),
        outageCount: matching.length,
        totalMinutes: mins,
        probabilityPct: clamp(matching.length > 0 ? 22 + matching.length * 24 + mins * 0.25 : 6, 4, 96),
        isCurrent: i === 11,
      });
    }
  } else if (range === '7d') {
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);

    for (let i = 6; i >= 0; i--) {
      const start = today.getTime() - i * 86_400_000;
      const end = start + 86_400_000;
      const d = new Date(start);
      const matching = incidents.filter((inc) => inc.startedAt >= start && inc.startedAt < end);
      const mins = matching.reduce((sum, m) => sum + m.durationMinutes, 0);
      buckets.push({
        key: `d-${i}`,
        label: i === 0 ? 'Today' : dayNames[d.getDay()],
        outageCount: matching.length,
        totalMinutes: mins,
        probabilityPct: clamp(matching.length > 0 ? 20 + matching.length * 20 + mins * 0.12 : 8, 5, 95),
        isCurrent: i === 0,
      });
    }
  } else {
    // 10 three-day buckets across last 30 days
    const stepDays = 3;
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);

    for (let i = 9; i >= 0; i--) {
      const end = today.getTime() + 86_400_000 - i * stepDays * 86_400_000;
      const start = end - stepDays * 86_400_000;
      const d = new Date(start);
      const matching = incidents.filter((inc) => inc.startedAt >= start && inc.startedAt < end);
      const mins = matching.reduce((sum, m) => sum + m.durationMinutes, 0);
      buckets.push({
        key: `m-${i}`,
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        outageCount: matching.length,
        totalMinutes: mins,
        probabilityPct: clamp(matching.length > 0 ? 18 + matching.length * 16 + mins * 0.08 : 7, 5, 95),
        isCurrent: i === 0,
      });
    }
  }

  const totalIncidents = buckets.reduce((s, b) => s + b.outageCount, 0);
  const totalMinutes = buckets.reduce((s, b) => s + b.totalMinutes, 0);
  const avgDurationMinutes = totalIncidents > 0 ? Math.round(totalMinutes / totalIncidents) : 0;
  const uptimePct =
    totalMinutes === 0
      ? 100
      : Number(Math.max(0, 100 - (totalMinutes / rangeTotalMinutes) * 100).toFixed(1));

  let peakBucket = buckets[0];
  for (const b of buckets) {
    if (b.totalMinutes > (peakBucket?.totalMinutes ?? 0) || b.outageCount > (peakBucket?.outageCount ?? 0)) {
      peakBucket = b;
    }
  }

  const peakLabel =
    peakBucket && (peakBucket.outageCount > 0 || peakBucket.totalMinutes > 0)
      ? `${peakBucket.label} (${peakBucket.totalMinutes}m)`
      : 'None recorded';

  return {
    buckets,
    totalIncidents,
    totalMinutes,
    avgDurationMinutes,
    uptimePct,
    peakLabel,
  };
}
