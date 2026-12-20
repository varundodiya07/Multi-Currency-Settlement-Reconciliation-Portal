"use client";

import React, { useMemo, useState } from "react";
import QRCode from "qrcode";
import { Check, Copy, ExternalLink } from "lucide-react";

interface TotpQrCardProps {
  secret: string;
  otpauthUri: string | null;
  secretTestId?: string;
}

/**
 * Renders a scannable vector QR code + copyable Base32 manual setup key for
 * Google Authenticator / Authy pairing with zero external requests.
 */
export function TotpQrCard({
  secret,
  otpauthUri,
  secretTestId = "totp-secret-code",
}: TotpQrCardProps) {
  const [copied, setCopied] = useState(false);

  const qrSvg = useMemo(() => {
    const uri = otpauthUri || `otpauth://totp/SettlementPortal?secret=${encodeURIComponent(secret)}`;
    const qr = QRCode.create(uri, { errorCorrectionLevel: "M" });
    const size = qr.modules.size;
    let d = "";
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (qr.modules.get(r, c)) {
          d += `M${c} ${r}h1v1h-1z`;
        }
      }
    }
    return { size, d };
  }, [otpauthUri, secret]);

  const copySecret = async () => {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center">
      <div className="flex shrink-0 justify-center">
        <svg
          data-no-glass="true"
          role="img"
          aria-label="Authenticator QR Code"
          viewBox={`-2 -2 ${qrSvg.size + 4} ${qrSvg.size + 4}`}
          shapeRendering="crispEdges"
          style={{ backgroundColor: "#ffffff" }}
          className="h-32 w-32 rounded-lg border border-slate-200 bg-white p-1"
        >
          <path d={qrSvg.d} fill="#0F172A" />
        </svg>
      </div>

      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-[11px] font-medium text-slate-600">
          Scan this QR code in <strong>Google Authenticator</strong> (or <strong>Authy</strong>), or enter the setup key manually:
        </p>

        <div className="flex items-center gap-1.5">
          <code
            data-testid={secretTestId}
            className="min-w-0 flex-1 break-all rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] font-bold text-slate-900"
          >
            {secret}
          </code>
          <button
            type="button"
            onClick={copySecret}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>

        {otpauthUri ? (
          <a
            href={otpauthUri}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0B3AE6] hover:underline"
          >
            <ExternalLink className="h-3 w-3" />
            Open in Authenticator App (Mobile)
          </a>
        ) : null}
      </div>
    </div>
  );
}
