import React, { useEffect, useState } from 'react';
import { Check, Download, ExternalLink, Loader2, Smartphone, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface ApkStatus {
  available: boolean;
  mode: 'local' | 'external' | 'none';
  filename?: string;
  sizeBytes?: number;
  version?: string;
  minAndroid?: string;
  targetSdk?: number;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showModal, setShowModal] = useState(false);
  const [apkStatus, setApkStatus] = useState<ApkStatus>({ available: false, mode: 'none' });
  const [downloadState, setDownloadState] = useState<'idle' | 'downloading' | 'done' | 'error'>('idle');

  useEffect(() => {
    let active = true;
    fetch('/api/download/apk-status', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ApkStatus | null) => {
        if (active && data && typeof data.available === 'boolean') {
          setApkStatus(data);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const apkFilename = apkStatus.filename || 'blink.apk';
  const apkUrl = `/api/download/apk?v=${encodeURIComponent(apkStatus.version || '1.1.0')}&s=${apkStatus.sizeBytes || 0}`;

  const handleApkClick = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (apkStatus.mode === 'external') return;
    if (downloadState === 'downloading') {
      e.preventDefault();
      return;
    }

    // On top-level mobile Android browsers, let native DownloadManager handle the direct link
    const isAndroid = typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent);
    const isEmbedded = typeof window !== 'undefined' && window.self !== window.top;
    if (isAndroid && !isEmbedded) {
      setDownloadState('done');
      window.setTimeout(() => setDownloadState('idle'), 3000);
      return;
    }

    // In embedded iframes or desktop browsers, fetch as verified binary Blob to avoid blocked/HTML downloads
    e.preventDefault();
    setDownloadState('downloading');
    try {
      const res = await fetch(apkUrl, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buffer = await res.arrayBuffer();
      const header = new Uint8Array(buffer.slice(0, 4));
      const isZipApk =
        buffer.byteLength > 1024 &&
        header[0] === 0x50 &&
        header[1] === 0x4b &&
        header[2] === 0x03 &&
        header[3] === 0x04;
      if (!isZipApk) {
        throw new Error('Invalid APK payload');
      }

      const blob = new Blob([buffer], { type: 'application/vnd.android.package-archive' });
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = apkFilename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15_000);

      setDownloadState('done');
      window.setTimeout(() => setDownloadState('idle'), 3000);
    } catch {
      setDownloadState('error');
      // Fallback to direct anchor navigation
      const fallback = document.createElement('a');
      fallback.href = apkUrl;
      fallback.download = apkFilename;
      document.body.appendChild(fallback);
      fallback.click();
      document.body.removeChild(fallback);
      window.setTimeout(() => setDownloadState('idle'), 3500);
    }
  };

  // Direct one-click download when a real signed APK is attached (non-iOS)
  if (apkStatus.available && !isIOS) {
    const metaTitle = `Download blink v${apkStatus.version || '1.1.0'} · Android ${apkStatus.minAndroid || '8.0'}–15+ (API ${apkStatus.targetSdk || 35})`;
    return (
      <a
        href={apkUrl}
        download={apkFilename}
        onClick={handleApkClick}
        title={metaTitle}
        aria-label={metaTitle}
        className="inline-flex items-center gap-2 pixel-btn bg-[#2b8cff] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3b96ff] transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
      >
        {downloadState === 'downloading' ? (
          <>
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Downloading…
          </>
        ) : downloadState === 'done' ? (
          <>
            <Check className="w-3.5 h-3.5" />
            Downloaded
          </>
        ) : (
          <>
            <Download className="w-3.5 h-3.5" />
            Install APK{apkStatus.sizeBytes ? ` (${formatBytes(apkStatus.sizeBytes)})` : ''}
          </>
        )}
      </a>
    );
  }

  if (isInstalled) {
    return null;
  }

  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const pwaBuilderUrl = `https://www.pwabuilder.com/reportcard?site=${encodeURIComponent(currentOrigin)}`;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (isInstallable) {
            install();
          } else {
            setShowModal(true);
          }
        }}
        className="inline-flex items-center gap-2 pixel-btn bg-[#2b8cff] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3b96ff] transition-colors whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        Install App
      </button>

      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-app-title"
          onClick={() => setShowModal(false)}
        >
          <div
            className="w-full max-w-md pixel-card border-slate-700 p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-[4px] border border-sky-500/40 bg-sky-500/15 text-[#8fe3ff] shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 id="install-app-title" className="text-base font-semibold text-slate-100">
                    Install blink
                  </h3>
                  <p className="text-xs text-slate-400">Android APK &amp; instant home-screen app</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close install dialog"
                className="flex h-9 w-9 items-center justify-center rounded-[4px] text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="pixel-inset p-4 text-xs leading-relaxed text-slate-300 space-y-1.5">
                <div className="font-semibold text-slate-100">Install on iPhone / iPad</div>
                <p>
                  1. Tap the <strong className="text-white">Share</strong> button in Safari&apos;s toolbar.
                  <br />
                  2. Scroll down and select <strong className="text-white">Add to Home Screen</strong>.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="pixel-inset p-4 space-y-2 text-xs">
                  <div className="font-semibold text-slate-100">Install Instantly (No APK needed)</div>
                  <p className="text-slate-300 leading-relaxed">
                    Open your browser menu (<strong className="text-white">⋮</strong>) and tap{' '}
                    <strong className="text-white">Install app</strong> or{' '}
                    <strong className="text-white">Add to Home screen</strong> to install blink as a standalone app.
                  </p>
                </div>

                <div className="pixel-inset p-4 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">Signed Android APK</span>
                    <span className="font-mono text-[11px] text-amber-400">Not attached yet</span>
                  </div>
                  <p className="text-slate-400 leading-relaxed">
                    To enable direct one-click <span className="font-mono text-slate-200">blink.apk</span> downloads, generate a signed APK for this URL and place it at{' '}
                    <span className="font-mono text-slate-200">public/downloads/blink.apk</span> (or set{' '}
                    <span className="font-mono text-slate-200">APK_DOWNLOAD_URL</span> in Secrets).
                  </p>
                  <a
                    href={pwaBuilderUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-medium text-[#8fe3ff] hover:text-sky-300"
                  >
                    Build signed APK with PWABuilder
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="w-full rounded-[4px] border border-slate-700 bg-slate-800 py-2.5 text-xs font-semibold text-slate-100 hover:bg-slate-700 transition-colors cursor-pointer min-h-[42px]"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 rounded-[4px] border border-amber-400/40 bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 shadow-lg">
      Offline Mode · Using local history
    </div>
  );
};
