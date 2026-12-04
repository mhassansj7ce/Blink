import express from 'express';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import type { AreaHistoryEvent, GeoReport, ServerWSMessage } from './src/types/blink.ts';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_FILE = path.resolve(DATA_DIR, 'blink-reports.json');

interface PersistedState {
  reports: Record<string, GeoReport>;
  history: AreaHistoryEvent[];
  processedReportIds: string[];
}

function ensureSafeStatePath(targetPath: string): void {
  if (!targetPath.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid storage path');
  }
}

function loadState(): PersistedState {
  try {
    ensureSafeStatePath(STATE_FILE);
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (parsed && typeof parsed.reports === 'object' && parsed.reports !== null) {
        return {
          reports: parsed.reports,
          history: Array.isArray(parsed.history) ? parsed.history.slice(-2000) : [],
          processedReportIds: Array.isArray(parsed.processedReportIds)
            ? parsed.processedReportIds.slice(-500)
            : [],
        };
      }
    }
  } catch (err) {
    console.warn('Initializing fresh Blink report store:', err);
  }
  return { reports: {}, history: [], processedReportIds: [] };
}

let state: PersistedState = loadState();

function persistState(): void {
  try {
    ensureSafeStatePath(STATE_FILE);
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(
      STATE_FILE,
      JSON.stringify({
        reports: state.reports,
        history: state.history.slice(-2000),
        processedReportIds: state.processedReportIds.slice(-500),
      }),
      'utf-8'
    );
  } catch (err) {
    console.error('Failed to persist Blink state:', err);
  }
}

function isValidLat(lat: unknown): lat is number {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90;
}

function isValidLng(lng: unknown): lng is number {
  return typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function upsertReport(params: {
  reportId?: string;
  deviceId: string;
  lat: number;
  lng: number;
  placeLabel: string;
  status: 'lit' | 'out';
}): { updated: boolean; duplicate: boolean; report: GeoReport; event?: AreaHistoryEvent } {
  const { reportId, deviceId, lat, lng, placeLabel, status } = params;

  if (reportId && state.processedReportIds.includes(reportId) && state.reports[deviceId]) {
    return { updated: false, duplicate: true, report: state.reports[deviceId] };
  }

  const now = Date.now();
  const previous = state.reports[deviceId];
  let durationMinutes: number | undefined;

  if (previous && previous.status === 'out' && status === 'lit') {
    durationMinutes = Math.max(1, Math.round((now - previous.updatedAt) / 60_000));
  }

  const cleanLat = Number(lat.toFixed(6));
  const cleanLng = Number(lng.toFixed(6));
  const cleanLabel = placeLabel.slice(0, 120) || 'Current Location';

  const report: GeoReport = {
    deviceId,
    lat: cleanLat,
    lng: cleanLng,
    placeLabel: cleanLabel,
    status,
    updatedAt: now,
  };

  state.reports[deviceId] = report;

  const event: AreaHistoryEvent = {
    id: `evt-${now}-${Math.random().toString(36).slice(2, 6)}`,
    deviceId,
    lat: cleanLat,
    lng: cleanLng,
    placeLabel: cleanLabel,
    status,
    timestamp: now,
    ...(durationMinutes !== undefined ? { durationMinutes } : {}),
  };

  state.history.push(event);
  if (state.history.length > 2000) {
    state.history = state.history.slice(-2000);
  }

  if (reportId) {
    state.processedReportIds.push(reportId);
    if (state.processedReportIds.length > 500) {
      state.processedReportIds = state.processedReportIds.slice(-500);
    }
  }

  persistState();
  return { updated: true, duplicate: false, report, event };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50kb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  function getActiveClientCount(): number {
    let count = 0;
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) count++;
    });
    return count;
  }

  function broadcast(message: ServerWSMessage): void {
    const payload = JSON.stringify(message);
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    });
  }

  wss.on('connection', (ws) => {
    const initMsg: ServerWSMessage = {
      type: 'init',
      reports: Object.values(state.reports),
      history: state.history.slice(-500),
      activeClients: getActiveClientCount(),
      serverTime: Date.now(),
    };
    ws.send(JSON.stringify(initMsg));

    broadcast({
      type: 'presence',
      activeClients: getActiveClientCount(),
    });

    ws.on('message', (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString()) as {
          type?: string;
          reportId?: unknown;
          deviceId?: unknown;
          lat?: unknown;
          lng?: unknown;
          placeLabel?: unknown;
          status?: unknown;
        };

        if (msg.type === 'sync:request') {
          ws.send(
            JSON.stringify({
              type: 'init',
              reports: Object.values(state.reports),
              history: state.history.slice(-500),
              activeClients: getActiveClientCount(),
              serverTime: Date.now(),
            } satisfies ServerWSMessage)
          );
          return;
        }

        if (
          msg.type === 'report:toggle' &&
          typeof msg.deviceId === 'string' &&
          msg.deviceId.trim().length > 0 &&
          msg.deviceId.length <= 64 &&
          isValidLat(msg.lat) &&
          isValidLng(msg.lng) &&
          (msg.status === 'lit' || msg.status === 'out')
        ) {
          const result = upsertReport({
            reportId: typeof msg.reportId === 'string' ? msg.reportId.slice(0, 80) : undefined,
            deviceId: msg.deviceId.trim(),
            lat: msg.lat,
            lng: msg.lng,
            placeLabel: typeof msg.placeLabel === 'string' ? msg.placeLabel.trim() : 'Current Location',
            status: msg.status,
          });

          if (result.updated) {
            broadcast({
              type: 'report:updated',
              report: result.report,
              event: result.event,
              activeClients: getActiveClientCount(),
              serverTime: Date.now(),
            });
          }
        }
      } catch {
        // Ignore malformed WS payloads
      }
    });

    ws.on('close', () => {
      broadcast({
        type: 'presence',
        activeClients: getActiveClientCount(),
      });
    });
  });

  app.get('/api/reports', (_req, res) => {
    res.json({
      reports: Object.values(state.reports),
      history: state.history.slice(-500),
      activeClients: getActiveClientCount(),
      serverTime: Date.now(),
    });
  });

  app.get('/api/analytics', (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const radiusKm = Math.min(15, Math.max(0.5, Number(req.query.radiusKm) || 2.5));

    if (!isValidLat(lat) || !isValidLng(lng)) {
      return res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
    }

    const areaHistory = state.history.filter(
      (evt) => haversineKm(lat, lng, evt.lat, evt.lng) <= radiusKm
    );

    const activeAreaReports = Object.values(state.reports).filter(
      (rep) => haversineKm(lat, lng, rep.lat, rep.lng) <= radiusKm
    );

    return res.json({
      radiusKm,
      events: areaHistory,
      activeReports: activeAreaReports,
      serverTime: Date.now(),
    });
  });

  app.post('/api/report', (req, res) => {
    const body = req.body as {
      reportId?: unknown;
      deviceId?: unknown;
      lat?: unknown;
      lng?: unknown;
      placeLabel?: unknown;
      status?: unknown;
    };

    if (
      typeof body.deviceId !== 'string' ||
      body.deviceId.trim().length === 0 ||
      body.deviceId.length > 64 ||
      !isValidLat(body.lat) ||
      !isValidLng(body.lng) ||
      (body.status !== 'lit' && body.status !== 'out')
    ) {
      return res.status(400).json({ error: 'Invalid location or status report payload.' });
    }

    const result = upsertReport({
      reportId: typeof body.reportId === 'string' ? body.reportId.slice(0, 80) : undefined,
      deviceId: body.deviceId.trim(),
      lat: body.lat,
      lng: body.lng,
      placeLabel: typeof body.placeLabel === 'string' ? body.placeLabel.trim() : 'Current Location',
      status: body.status,
    });

    if (result.updated) {
      broadcast({
        type: 'report:updated',
        report: result.report,
        event: result.event,
        activeClients: getActiveClientCount(),
        serverTime: Date.now(),
      });
    }

    return res.json({
      ok: true,
      duplicate: result.duplicate,
      report: result.report,
      event: result.event,
      serverTime: Date.now(),
    });
  });

  // Keyless reverse geocode via OpenStreetMap Nominatim with safe coordinate bounds & fallback
  app.get('/api/reverse-geocode', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!isValidLat(lat) || !isValidLng(lng)) {
      return res.status(400).json({ error: 'Valid lat and lng query parameters are required.' });
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3500);
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}&zoom=18&addressdetails=1&accept-language=en`;
      const upstream = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'BlinkPowerMap/1.0 (https://blink.local)',
          Accept: 'application/json',
        },
      });
      clearTimeout(timeout);

      if (!upstream.ok) {
        return res.json({
          placeLabel: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          subLabel: 'GPS coordinates locked',
        });
      }

      const data = (await upstream.json()) as {
        name?: string;
        display_name?: string;
        address?: Record<string, string>;
      };

      const addr = data.address ?? {};
      const street = addr.road || addr.pedestrian || addr.neighbourhood || addr.suburb || data.name;
      const area = addr.suburb || addr.neighbourhood || addr.city_district || addr.town || addr.city || addr.state;
      const city = addr.city || addr.town || addr.county || addr.country;

      const primaryParts = [street, area].filter((v, idx, arr) => v && arr.indexOf(v) === idx);
      const placeLabel =
        primaryParts.length > 0
          ? primaryParts.join(', ')
          : data.display_name?.split(',').slice(0, 2).join(',').trim() || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

      const subLabel =
        [city, addr.country].filter((v, idx, arr) => v && arr.indexOf(v) === idx).join(', ') ||
        'Live GPS location';

      return res.json({ placeLabel, subLabel });
    } catch {
      return res.json({
        placeLabel: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        subLabel: 'GPS coordinates locked',
      });
    }
  });

  // Keyless location search fallback when browser geolocation is blocked
  app.get('/api/search-place', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    if (q.length < 2) {
      return res.status(400).json({ error: 'Enter at least 2 characters to search a place.' });
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&addressdetails=1&accept-language=en&q=${encodeURIComponent(q)}`;
      const upstream = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'BlinkPowerMap/1.0 (https://blink.local)',
          Accept: 'application/json',
        },
      });
      clearTimeout(timeout);

      if (!upstream.ok) {
        return res.status(502).json({ error: 'Place search temporarily unavailable.' });
      }

      const items = (await upstream.json()) as Array<{
        lat: string;
        lon: string;
        display_name: string;
      }>;

      const results = items
        .map((item) => ({
          lat: Number(item.lat),
          lng: Number(item.lon),
          displayName: item.display_name,
        }))
        .filter((item) => isValidLat(item.lat) && isValidLng(item.lng));

      return res.json({ results });
    } catch {
      return res.status(504).json({ error: 'Location search timed out. Please try again.' });
    }
  });

  // Real Android APK download endpoint (serves public/downloads/blink.apk or dist/downloads/blink.apk)
  const apkCandidatePaths = [
    {
      dir: path.resolve(process.cwd(), 'public', 'downloads'),
      file: path.resolve(process.cwd(), 'public', 'downloads', 'blink.apk'),
    },
    {
      dir: path.resolve(process.cwd(), 'dist', 'downloads'),
      file: path.resolve(process.cwd(), 'dist', 'downloads', 'blink.apk'),
    },
  ];
  const APK_VERSION = '1.1.0';
  const APK_MIN_ANDROID = '8.0';
  const APK_TARGET_SDK = 35;

  function getApkSource():
    | { mode: 'local'; filePath: string; sizeBytes: number }
    | { mode: 'external'; url: string }
    | { mode: 'none' } {
    for (const candidate of apkCandidatePaths) {
      if (candidate.file.startsWith(candidate.dir + path.sep) && fs.existsSync(candidate.file)) {
        const stat = fs.statSync(candidate.file);
        if (stat.isFile() && stat.size > 0) {
          return { mode: 'local', filePath: candidate.file, sizeBytes: stat.size };
        }
      }
    }
    const rawUrl = (process.env.APK_DOWNLOAD_URL || '').trim();
    if (rawUrl) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === 'https:') {
          return { mode: 'external', url: parsed.toString() };
        }
      } catch {
        // Ignore invalid URL
      }
    }
    return { mode: 'none' };
  }

  function setApkDownloadHeaders(res: express.Response, sizeBytes: number): void {
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="blink.apk"; filename*=UTF-8\'\'blink.apk'
    );
    res.setHeader('Content-Length', String(sizeBytes));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }

  app.get('/api/download/apk-status', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const src = getApkSource();
    if (src.mode === 'local') {
      return res.json({
        available: true,
        mode: 'local',
        filename: 'blink.apk',
        sizeBytes: src.sizeBytes,
        version: APK_VERSION,
        minAndroid: APK_MIN_ANDROID,
        targetSdk: APK_TARGET_SDK,
      });
    }
    if (src.mode === 'external') {
      return res.json({
        available: true,
        mode: 'external',
        filename: 'blink.apk',
        version: APK_VERSION,
        minAndroid: APK_MIN_ANDROID,
        targetSdk: APK_TARGET_SDK,
      });
    }
    return res.json({ available: false, mode: 'none' });
  });

  app.head('/api/download/apk', (_req, res) => {
    const src = getApkSource();
    if (src.mode === 'local') {
      setApkDownloadHeaders(res, src.sizeBytes);
      return res.status(200).end();
    }
    if (src.mode === 'external') {
      return res.redirect(302, src.url);
    }
    return res.status(404).end();
  });

  app.get('/api/download/apk', (_req, res) => {
    const src = getApkSource();
    if (src.mode === 'local') {
      setApkDownloadHeaders(res, src.sizeBytes);
      const stream = fs.createReadStream(src.filePath);
      stream.on('error', () => {
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed to read APK file.' });
        }
      });
      return stream.pipe(res);
    }
    if (src.mode === 'external') {
      return res.redirect(302, src.url);
    }
    return res.status(404).json({
      error: 'No signed APK attached yet. Add public/downloads/blink.apk or set APK_DOWNLOAD_URL.',
    });
  });

  app.get('/downloads/blink.apk', (_req, res) => {
    const src = getApkSource();
    if (src.mode === 'local') {
      setApkDownloadHeaders(res, src.sizeBytes);
      return fs.createReadStream(src.filePath).pipe(res);
    }
    return res.status(404).end();
  });

  if (process.env.NODE_ENV !== 'production') {
    app.use((_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      next();
    });
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Blink server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Blink server:', err);
  process.exit(1);
});
