export type PowerStatus = 'lit' | 'out';

export interface LiveLocation {
  lat: number;
  lng: number;
  accuracyMeters: number | null;
  placeLabel: string;
  subLabel: string;
  source: 'gps' | 'search';
  updatedAt: number;
}

export interface GeoReport {
  deviceId: string;
  lat: number;
  lng: number;
  placeLabel: string;
  status: PowerStatus;
  updatedAt: number;
}

export interface AreaHistoryEvent {
  id: string;
  deviceId: string;
  lat: number;
  lng: number;
  placeLabel: string;
  status: PowerStatus;
  timestamp: number;
  durationMinutes?: number;
}

export interface OutageLogEntry {
  id: string;
  placeLabel: string;
  lat: number;
  lng: number;
  startedAt: number;
  endedAt: number;
  durationMinutes: number;
  nearbyOutAtStart: number;
}

export type ReasonerScope =
  | 'power_normal'
  | 'nearby_warning'
  | 'isolated_house'
  | 'street_outage'
  | 'area_outage'
  | 'awaiting_location';

export interface ReasoningResult {
  scope: ReasonerScope;
  label: string;
  headline: string;
  explanation: string;
  actionTip: string;
  gridStabilityPct: number; // 0-100 for radial gauge
  outageProbabilityPct: number; // 0-100 probability of outage in next hour / ongoing wider cut
  confidencePct: number; // 0-100 based on sample size & nearby reports
  factors: string[];
  estimatedRestoreMinutes: number | null;
}

export interface AnalyticsBucket {
  key: string;
  label: string;
  outageCount: number;
  totalMinutes: number;
  probabilityPct: number;
  isCurrent: boolean;
}

export type ServerWSMessage =
  | {
      type: 'init';
      reports: GeoReport[];
      history: AreaHistoryEvent[];
      activeClients: number;
      serverTime: number;
    }
  | {
      type: 'report:updated';
      report: GeoReport;
      event?: AreaHistoryEvent;
      activeClients: number;
      serverTime: number;
    }
  | {
      type: 'presence';
      activeClients: number;
    };
