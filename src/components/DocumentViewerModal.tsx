"use client";

import React, { useEffect, useState } from "react";
import { X, ZoomIn, ZoomOut, RotateCw, RefreshCw, ExternalLink, ShieldCheck } from "lucide-react";

interface ViewerMeta {
  signedUrl: string;
  expiresAt: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
}

export function DocumentViewerModal({
  fileId,
  title,
  onClose,
}: {
  fileId: string | null;
  title?: string;
  onClose: () => void;
}) {
  const [meta, setMeta] = useState<ViewerMeta | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState<number>(60);

  const loadSignedUrl = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/files/${encodeURIComponent(id)}/signed-url`, {
        cache: "no-store",
      });
      const json = (await res.json()) as ViewerMeta & { error?: string };
      if (!res.ok) {
        throw new Error(json.error || "Unable to authorize file view");
      }
      setMeta(json);
      setZoom(100);
      setRotation(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load document");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!fileId) {
      setMeta(null);
      return;
    }
    void loadSignedUrl(fileId);
  }, [fileId]);

  useEffect(() => {
    if (!meta?.expiresAt) return;
    const updateTimer = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(meta.expiresAt).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(diff);
    };
    updateTimer();
    const timer = setInterval(updateTimer, 1000);
    return () => clearInterval(timer);
  }, [meta?.expiresAt]);

  if (!fileId) return null;

  const isPdf = meta?.mimeType === "application/pdf";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-3 sm:p-6 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={title || "Private Document Viewer"}
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl md:rounded-2xl bg-white dark:bg-[#121215] border border-slate-200 dark:border-white/10 shadow-2xl">
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-300 dark:bg-zinc-700 md:hidden" aria-hidden="true" />
        <div className="liquid-glass-header flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3 text-white rounded-none">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-cyan-400 shrink-0" />
              <h2 className="truncate text-sm font-semibold">
                {title || meta?.originalFilename || "Private Document"}
              </h2>
            </div>
            {meta ? (
              <p className="mt-0.5 text-xs text-slate-300 tabular-nums">
                {meta.originalFilename} · {(meta.sizeBytes / 1024).toFixed(1)} KB ·{" "}
                {secondsLeft > 0
                  ? `Signed URL expires in ${secondsLeft}s`
                  : "Signed URL expired — click Refresh"}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {!isPdf && meta ? (
              <>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(50, z - 25))}
                  aria-label="Zoom out"
                  className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-white/15 bg-white/10 px-2.5 text-xs hover:bg-white/20"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <span className="px-1.5 text-xs font-medium tabular-nums">{zoom}%</span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(300, z + 25))}
                  aria-label="Zoom in"
                  className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-white/15 bg-white/10 px-2.5 text-xs hover:bg-white/20"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  aria-label="Rotate"
                  className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-white/15 bg-white/10 px-2.5 text-xs hover:bg-white/20"
                >
                  <RotateCw className="h-4 w-4" />
                </button>
              </>
            ) : null}

            <button
              type="button"
              onClick={() => loadSignedUrl(fileId)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-teal-600 px-3 text-xs font-medium hover:bg-teal-700"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh Link
            </button>

            {meta && secondsLeft > 0 ? (
              <a
                href={meta.signedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-3 text-xs font-medium hover:bg-white/20"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open
              </a>
            ) : null}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close viewer"
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-white/15 bg-white/10 hover:bg-white/20"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-slate-100 p-4">
          {loading ? (
            <div className="flex h-64 items-center justify-center text-sm text-slate-600">
              Generating short-lived signed URL...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
              {error}
            </div>
          ) : !meta ? null : secondsLeft <= 0 ? (
            <div className="flex h-64 flex-col items-center justify-center gap-3 text-center">
              <p className="text-sm font-medium text-slate-700">
                This short-lived private link expired for security.
              </p>
              <button
                type="button"
                onClick={() => loadSignedUrl(fileId)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-teal-600 px-4 text-sm font-semibold text-white hover:bg-teal-700"
              >
                <RefreshCw className="h-4 w-4" />
                Issue New Signed URL
              </button>
            </div>
          ) : isPdf ? (
            <iframe
              src={meta.signedUrl}
              title={meta.originalFilename}
              className="h-[70vh] w-full rounded-lg border border-slate-300 bg-white"
            />
          ) : (
            <div className="flex min-h-[55vh] items-center justify-center overflow-auto">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={meta.signedUrl}
                alt={meta.originalFilename}
                onError={() => {
                  setError("Signed document link expired or failed to load. Click Refresh Link above.");
                }}
                style={{
                  width: `${zoom}%`,
                  maxWidth: "none",
                  transform: `rotate(${rotation}deg)`,
                  transition: "transform 0.15s ease",
                }}
                className="rounded-lg border border-slate-300 bg-white shadow-sm"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
