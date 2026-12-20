import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Multi-Currency Settlement & Reconciliation Portal",
  description:
    "Internal settlement operations ledger with Daily FX engine, profit analytics, chargeback auto-reversals, and private KYC storage.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen portal-glass-bg text-slate-900 font-sans antialiased">
        {children}
      </body>
    </html>
  );
}
