import React, { useEffect } from 'react';
import { Lightbulb, LightbulbOff, MapPin, X } from 'lucide-react';

interface ConfirmModalProps {
  open: boolean;
  nextAction: 'out' | 'lit';
  placeLabel: string;
  coordsLabel: string;
  elapsedText?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  nextAction,
  placeLabel,
  coordsLabel,
  elapsedText,
  onCancel,
  onConfirm,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  const isGoingOut = nextAction === 'out';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md pixel-card border-slate-700 p-6 shadow-2xl space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-[4px] border shrink-0 ${
                isGoingOut
                  ? 'border-red-500/40 bg-red-500/15 text-red-400'
                  : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400'
              }`}
            >
              {isGoingOut ? <LightbulbOff className="w-5 h-5" /> : <Lightbulb className="w-5 h-5" />}
            </div>
            <div>
              <h3 id="confirm-modal-title" className="text-lg font-semibold text-slate-100">
                {isGoingOut ? 'Confirm Power Outage' : 'Confirm Power Restored'}
              </h3>
              <p className="text-xs text-slate-400">
                {isGoingOut
                  ? 'Shade your pixel block red and broadcast live to neighbours'
                  : 'Shade your pixel block green and log outage duration'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel confirmation"
            className="flex h-9 w-9 items-center justify-center rounded-[4px] text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="pixel-inset p-4 space-y-1.5 text-xs">
          <div className="flex items-center gap-1.5 text-slate-200 font-medium">
            <MapPin className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="truncate">{placeLabel}</span>
          </div>
          <div className="font-mono text-slate-400 pl-5">{coordsLabel}</div>
          {!isGoingOut && elapsedText && (
            <div className="font-mono text-emerald-400 pl-5 pt-1">Outage duration: {elapsedText}</div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-[4px] border border-slate-700 bg-transparent px-4 py-2.5 text-sm font-medium text-slate-300 hover:bg-slate-800 transition-colors cursor-pointer min-h-[44px]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`pixel-btn px-5 py-2.5 text-sm font-semibold transition-colors cursor-pointer min-h-[44px] ${
              isGoingOut
                ? 'bg-red-500 text-white hover:bg-red-400'
                : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
            }`}
          >
            {isGoingOut ? "Yes, Light's Gone" : "Yes, Light's Back"}
          </button>
        </div>
      </div>
    </div>
  );
};
