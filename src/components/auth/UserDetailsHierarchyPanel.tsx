"use client";

import React from "react";
import {
  Activity,
  ArrowRight,
  Clock,
  GitBranch,
  KeyRound,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import {
  DEFAULT_TIER_PANELS,
  PERMISSION_DEFINITIONS,
  PORTAL_PANEL_DEFINITIONS,
  normalizeAllowedPanels,
  type AccountTier,
  type PortalPanelId,
  type UserPermissions,
} from "@/lib/domain/permissions";
import { formatDisplayDateTime } from "@/lib/domain/time";

export interface HierarchyUserRef {
  id: string;
  full_name: string;
  email: string;
  staff_code: string | null;
  role: "admin" | "staff";
  account_tier: AccountTier;
  is_main_admin: boolean;
}

export interface HierarchyTreeNode extends HierarchyUserRef {
  created_at: string;
  activated_at: string | null;
  is_active: boolean;
  depth: number;
  children: HierarchyTreeNode[];
}

export interface InvitationHistoryItem {
  id: string;
  email: string;
  assigned_role: AccountTier;
  status: string;
  effective_status: "pending" | "activated" | "revoked" | "expired";
  expiry_hours: number;
  expires_at: string;
  created_by: string | null;
  creator_name: string | null;
  creator_staff_code: string | null;
  creator_role: string | null;
  creator_tier: string | null;
  resent_count: number;
  last_sent_at: string;
  activated_at: string | null;
  revoked_at: string | null;
  revoke_reason: string;
  created_at: string;
}

export interface UserAuditEventItem {
  id: string;
  actor_id: string | null;
  actor_email: string;
  actor_role: string;
  action: string;
  record_type: string;
  record_id: string;
  new_value: Record<string, unknown> | null;
  created_at: string;
}

export interface UserHierarchyDetailsPayload {
  profile: {
    id: string;
    email: string;
    personal_email: string;
    full_name: string;
    role: "admin" | "staff";
    account_tier: AccountTier;
    account_tier_label: string;
    permissions: UserPermissions;
    allowed_panels?: PortalPanelId[];
    is_active: boolean;
    is_main_admin: boolean;
    staff_code: string | null;
    phone_number: string;
    address: string;
    govt_id_masked: string;
    birth_date: string | null;
    disabled_at: string | null;
    created_at: string;
    activated_at: string | null;
    updated_at: string;
  };
  createdBy: HierarchyUserRef | null;
  lastModifiedBy: HierarchyUserRef | null;
  latestInvitation: InvitationHistoryItem | null;
  invitationHistory?: InvitationHistoryItem[];
  lastLogin: {
    at: string;
    ip_address: string;
    user_agent: string;
    mfa_verified: boolean;
  } | null;
  creationAncestors: HierarchyUserRef[];
  createdDescendants: HierarchyTreeNode[];
  auditEvents?: UserAuditEventItem[];
}

function inviteStatusBadgeCls(status: string): string {
  switch (status) {
    case "activated":
      return "bg-emerald-100 text-emerald-900 border-emerald-200";
    case "pending":
      return "bg-amber-100 text-amber-900 border-amber-200";
    case "revoked":
      return "bg-rose-100 text-rose-900 border-rose-200";
    case "expired":
      return "bg-slate-200 text-slate-800 border-slate-300";
    default:
      return "bg-slate-100 text-slate-700 border-slate-200";
  }
}

function formatActorRef(ref: HierarchyUserRef | null): string {
  if (!ref) return "Initial Portal Bootstrap";
  const tierText = ref.is_main_admin
    ? "Main Super Admin"
    : ref.account_tier === "super_admin"
    ? "Super Admin"
    : ref.account_tier === "admin"
    ? "Admin"
    : "Staff";
  return `${ref.full_name} (${ref.staff_code || ref.id.slice(0, 8)} · ${tierText})`;
}

function HierarchyTreeBranch({ nodes }: { nodes: HierarchyTreeNode[] }) {
  if (!nodes.length) return null;
  return (
    <ul className="space-y-1.5 border-l border-slate-300 pl-3 ml-1.5">
      {nodes.map((node) => (
        <li key={node.id} className="space-y-1 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
            <span className="font-semibold text-slate-900">{node.full_name}</span>
            <span className="font-mono text-[10px] text-slate-600">
              {node.staff_code || node.id.slice(0, 8)}
            </span>
            <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[9px] font-bold uppercase text-teal-300">
              {node.account_tier === "super_admin"
                ? "Super Admin"
                : node.account_tier === "admin"
                ? "Admin"
                : "Staff"}
            </span>
            <span
              className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                node.is_active
                  ? "bg-emerald-50 text-emerald-800"
                  : "bg-rose-50 text-rose-800"
              }`}
            >
              {node.is_active ? "Active" : "Disabled"}
            </span>
          </div>
          {node.children.length > 0 ? <HierarchyTreeBranch nodes={node.children} /> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * Shared User Creation History, Role & Permission Matrix, Invitation Status,
 * Last Login Details, Hierarchy Tree, and Audit Trail viewer used across both
 * Admin User Details Drawer and User's Self Profile.
 */
export function UserDetailsHierarchyPanel({
  details,
  showAuditTrail = false,
}: {
  details: UserHierarchyDetailsPayload;
  showAuditTrail?: boolean;
}) {
  const {
    profile,
    createdBy,
    lastModifiedBy,
    latestInvitation,
    invitationHistory = [],
    lastLogin,
    creationAncestors,
    createdDescendants,
    auditEvents = [],
  } = details;

  const accountStatusLabel = !profile.is_active
    ? "Disabled"
    : !profile.activated_at && latestInvitation?.effective_status === "pending"
    ? "Active (Invite Pending)"
    : "Active & Verified";

  const invitationStatusLabel = latestInvitation
    ? latestInvitation.effective_status.toUpperCase()
    : profile.activated_at
    ? "ACTIVATED"
    : "SYSTEM CREATED";

  return (
    <div className="space-y-4 text-xs">
      {/* Core Creation, Activation, Status & Modification Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
        <div>
          <p className="text-[11px] text-slate-500">Created By (Name · ID · Role)</p>
          <p className="font-semibold text-slate-900">{formatActorRef(createdBy)}</p>
        </div>
        <div>
          <p className="text-[11px] text-slate-500">Account Creation Date &amp; Time</p>
          <p className="font-semibold text-slate-900 tabular-nums">
            {formatDisplayDateTime(profile.created_at)}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-slate-500">Invitation Generated By</p>
          <p className="font-semibold text-slate-900">
            {latestInvitation?.creator_name
              ? `${latestInvitation.creator_name} (${latestInvitation.creator_staff_code || latestInvitation.creator_role || "admin"})`
              : createdBy
              ? formatActorRef(createdBy)
              : "Direct Initial Setup"}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-slate-500">Invitation Status</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            <span
              className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${inviteStatusBadgeCls(
                latestInvitation?.effective_status ?? (profile.activated_at ? "activated" : "none")
              )}`}
            >
              {invitationStatusLabel}
            </span>
            {latestInvitation && latestInvitation.resent_count > 0 ? (
              <span className="text-[10px] text-slate-500">
                Resent {latestInvitation.resent_count}x
              </span>
            ) : null}
          </div>
        </div>
        <div>
          <p className="text-[11px] text-slate-500">Account Activation Date &amp; Time</p>
          <p className="font-semibold text-slate-900 tabular-nums">
            {profile.activated_at
              ? formatDisplayDateTime(profile.activated_at)
              : "Pending initial activation"}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-slate-500">Account Status</p>
          <p className="font-semibold text-slate-900">{accountStatusLabel}</p>
        </div>
        <div>
          <p className="text-[11px] text-slate-500">Last Modified By</p>
          <p className="font-semibold text-slate-900">
            {lastModifiedBy ? formatActorRef(lastModifiedBy) : "—"}
          </p>
          <p className="text-[10px] text-slate-500 tabular-nums">
            Updated {formatDisplayDateTime(profile.updated_at)}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-slate-500">Last Login Details</p>
          {lastLogin ? (
            <>
              <p className="font-semibold text-slate-900 tabular-nums">
                {formatDisplayDateTime(lastLogin.at)}
              </p>
              <p className="text-[10px] text-slate-600 truncate">
                IP: {lastLogin.ip_address || "unknown"} · MFA:{" "}
                {lastLogin.mfa_verified ? "Verified" : "Password"}
              </p>
            </>
          ) : (
            <p className="font-semibold text-slate-700">No session recorded yet</p>
          )}
        </div>
      </div>

      {/* Assigned Role & Explicit Permissions */}
      <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="inline-flex items-center gap-1.5 font-bold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-teal-600" />
            Assigned Role &amp; Permissions
          </h4>
          <span className="rounded-full bg-[#0B1324] px-2.5 py-0.5 text-[10px] font-bold uppercase text-teal-300">
            {profile.account_tier_label}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {PERMISSION_DEFINITIONS.map((def) => {
            const enabled = Boolean(profile.permissions[def.key]);
            return (
              <div
                key={def.key}
                className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] ${
                  enabled
                    ? "border-emerald-200 bg-emerald-50/70 text-emerald-950"
                    : "border-slate-200 bg-slate-50 text-slate-500"
                }`}
              >
                <span className="font-medium">{def.label}</span>
                <span className="font-bold text-[10px] uppercase">
                  {enabled ? "Allowed" : "Restricted"}
                </span>
              </div>
            );
          })}
        </div>
        <div className="border-t border-slate-100 pt-2">
          <p className="text-[11px] font-semibold text-slate-600 mb-1.5">Visible Navigation Panels</p>
          <div className="flex flex-wrap gap-1.5">
            {PORTAL_PANEL_DEFINITIONS.map((panel) => {
              const panels = profile.is_main_admin
                ? DEFAULT_TIER_PANELS.super_admin
                : normalizeAllowedPanels(profile.account_tier, profile.allowed_panels);
              const enabled = panels.includes(panel.id);
              return (
                <span
                  key={panel.id}
                  className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                    enabled
                      ? "border-teal-200 bg-teal-50 text-teal-800"
                      : "border-slate-200 bg-slate-100 text-slate-400 line-through"
                  }`}
                >
                  {panel.label}
                </span>
              );
            })}
          </div>
        </div>
      </div>

      {/* Complete User Creation Hierarchy */}
      <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
        <h4 className="inline-flex items-center gap-1.5 font-bold text-slate-900">
          <GitBranch className="h-4 w-4 text-teal-600" />
          User Creation Hierarchy
        </h4>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {creationAncestors.map((anc) => (
            <React.Fragment key={anc.id}>
              <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-medium text-slate-800">
                {formatActorRef(anc)}
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
            </React.Fragment>
          ))}
          <span className="rounded-lg bg-[#0B1324] px-2.5 py-1 font-semibold text-teal-300">
            {profile.full_name} ({profile.staff_code || profile.id.slice(0, 8)} ·{" "}
            {profile.account_tier_label})
          </span>
        </div>

        <div className="pt-1">
          <p className="text-[11px] font-semibold text-slate-600 mb-1.5 flex items-center gap-1">
            <Users className="h-3.5 w-3.5 text-slate-500" />
            Accounts Created Downstream ({createdDescendants.length})
          </p>
          {createdDescendants.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              No subordinate accounts have been created by this user.
            </p>
          ) : (
            <HierarchyTreeBranch nodes={createdDescendants} />
          )}
        </div>
      </div>

      {/* Invitation History */}
      {invitationHistory.length > 0 ? (
        <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
          <h4 className="inline-flex items-center gap-1.5 font-bold text-slate-900">
            <KeyRound className="h-4 w-4 text-teal-600" />
            Invitation Token History ({invitationHistory.length})
          </h4>
          <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50/50">
            {invitationHistory.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${inviteStatusBadgeCls(
                        inv.effective_status
                      )}`}
                    >
                      {inv.effective_status}
                    </span>
                    <span className="font-semibold text-slate-800">
                      Issued by {inv.creator_name || "Admin"} ({inv.expiry_hours}h expiry)
                    </span>
                    {inv.resent_count > 0 ? (
                      <span className="text-slate-500">· Resent {inv.resent_count}x</span>
                    ) : null}
                  </div>
                  {inv.revoke_reason ? (
                    <p className="text-[10px] text-rose-700">Note: {inv.revoke_reason}</p>
                  ) : null}
                </div>
                <div className="text-right font-mono text-[10px] text-slate-500">
                  <p>Created: {formatDisplayDateTime(inv.created_at)}</p>
                  <p>Expires: {formatDisplayDateTime(inv.expires_at)}</p>
                  {inv.activated_at ? (
                    <p className="text-emerald-700">
                      Activated: {formatDisplayDateTime(inv.activated_at)}
                    </p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Complete Audit Log & Activity History (Admin view) */}
      {showAuditTrail ? (
        <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
          <h4 className="inline-flex items-center gap-1.5 font-bold text-slate-900">
            <Activity className="h-4 w-4 text-teal-600" />
            Complete Audit Log &amp; Activity History ({auditEvents.length})
          </h4>
          {auditEvents.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              No audit events recorded for this account yet.
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200">
              {auditEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-[11px]"
                >
                  <div className="space-y-0.5">
                    <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                      <UserCheck className="h-3 w-3 text-teal-600" />
                      <span>{ev.action}</span>
                    </p>
                    <p className="text-[10px] text-slate-600">
                      Actor: {ev.actor_email || "system"} ({ev.actor_role}) · Record:{" "}
                      {ev.record_type}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-500">
                    <Clock className="h-3 w-3" />
                    {formatDisplayDateTime(ev.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
