import React from "react";

function SkeletonHeader() {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="space-y-2">
        <div className="skeleton-block h-3.5 w-44 rounded-full" />
        <div className="skeleton-block h-8 w-72 max-w-full rounded-xl" />
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="skeleton-block h-10 w-32 rounded-xl" />
        <div className="skeleton-block h-10 w-36 rounded-xl" />
      </div>
    </div>
  );
}

function SkeletonTableRows({ rows = 6 }: { rows?: number }) {
  return (
    <div className="rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-white/8">
        <div className="skeleton-block h-4 w-48 rounded-lg" />
        <div className="skeleton-block h-4 w-24 rounded-lg" />
      </div>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="grid grid-cols-12 items-center gap-3 py-1.5">
          <div className="skeleton-block col-span-3 h-4 rounded-md" />
          <div className="skeleton-block col-span-2 h-4 rounded-md" />
          <div className="skeleton-block col-span-3 h-4 rounded-md" />
          <div className="skeleton-block col-span-2 h-4 rounded-md" />
          <div className="skeleton-block col-span-2 h-6 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="space-y-6 skeleton-deferred" role="status" aria-busy="true" aria-label="Loading dashboard">
      <SkeletonHeader />
      <div className="rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-6 space-y-4">
        <div className="skeleton-block h-4 w-36 rounded-md" />
        <div className="skeleton-block h-10 w-64 rounded-xl" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 pt-2">
          <div className="skeleton-block h-24 rounded-xl" />
          <div className="skeleton-block h-24 rounded-xl" />
          <div className="skeleton-block h-24 rounded-xl" />
          <div className="skeleton-block h-24 rounded-xl" />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-8 rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-5 space-y-3">
          <div className="skeleton-block h-5 w-48 rounded-md" />
          <div className="skeleton-block h-48 w-full rounded-xl" />
        </div>
        <div className="lg:col-span-4 rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-5 space-y-3">
          <div className="skeleton-block h-5 w-36 rounded-md" />
          <div className="skeleton-block h-12 w-full rounded-xl" />
          <div className="skeleton-block h-32 w-full rounded-xl" />
        </div>
      </div>
      <SkeletonTableRows rows={6} />
    </div>
  );
}

export function BankSkeleton() {
  return (
    <div className="space-y-5 skeleton-deferred" role="status" aria-busy="true" aria-label="Loading bank workspace">
      <SkeletonHeader />
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="skeleton-block h-11 w-36 rounded-xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-1.5">
                <div className="skeleton-block h-5 w-36 rounded-md" />
                <div className="skeleton-block h-3.5 w-28 rounded-md" />
                <div className="skeleton-block h-3 w-44 rounded-md" />
              </div>
              <div className="skeleton-block h-5 w-14 rounded-full" />
            </div>
            <div className="skeleton-block h-9 w-full rounded-lg" />
            <div className="flex items-end justify-between pt-2 border-t border-slate-200 dark:border-white/8">
              <div className="skeleton-block h-6 w-28 rounded-lg" />
              <div className="skeleton-block h-4 w-24 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DataEntrySkeleton() {
  return (
    <div className="space-y-6 skeleton-deferred" role="status" aria-busy="true" aria-label="Loading data entry">
      <SkeletonHeader />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-5 space-y-4 xl:col-span-8">
          <div className="skeleton-block h-5 w-44 rounded-lg" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="skeleton-block h-11 rounded-xl" />
            <div className="skeleton-block h-11 rounded-xl" />
            <div className="skeleton-block h-11 rounded-xl" />
          </div>
          <div className="skeleton-block h-10 w-full rounded-xl" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="skeleton-block h-11 rounded-xl" />
            <div className="skeleton-block h-11 rounded-xl" />
            <div className="skeleton-block h-11 rounded-xl" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="skeleton-block h-11 rounded-xl" />
            <div className="skeleton-block h-11 rounded-xl" />
          </div>
          <div className="skeleton-block h-12 w-full rounded-xl" />
        </div>
        <div className="rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-5 space-y-3 xl:col-span-4">
          <div className="skeleton-block h-5 w-40 rounded-lg" />
          <div className="skeleton-block h-20 w-full rounded-xl" />
          <div className="skeleton-block h-14 w-full rounded-xl" />
          <div className="skeleton-block h-14 w-full rounded-xl" />
        </div>
      </div>
      <SkeletonTableRows rows={6} />
    </div>
  );
}

export function ProfitSkeleton() {
  return (
    <div className="space-y-6 skeleton-deferred" role="status" aria-busy="true" aria-label="Loading profit analytics">
      <SkeletonHeader />
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-4 sm:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="skeleton-block h-10 rounded-lg" />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="skeleton-block h-10 w-28 rounded-xl" />
        ))}
      </div>
      <SkeletonTableRows rows={8} />
    </div>
  );
}

export function ChargebackSkeleton() {
  return (
    <div className="space-y-6 skeleton-deferred" role="status" aria-busy="true" aria-label="Loading chargebacks">
      <SkeletonHeader />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-4 space-y-2">
            <div className="skeleton-block h-3.5 w-28 rounded-md" />
            <div className="skeleton-block h-7 w-20 rounded-lg" />
          </div>
        ))}
      </div>
      <SkeletonTableRows rows={6} />
    </div>
  );
}

export function AdminTableSkeleton() {
  return (
    <div className="space-y-6 skeleton-deferred" role="status" aria-busy="true" aria-label="Loading workspace">
      <SkeletonHeader />
      <div className="rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="skeleton-block h-11 rounded-xl" />
        <div className="skeleton-block h-11 rounded-xl" />
        <div className="skeleton-block h-11 rounded-xl" />
      </div>
      <SkeletonTableRows rows={7} />
    </div>
  );
}

export function PortalWorkspaceSkeleton() {
  return <DashboardSkeleton />;
}
