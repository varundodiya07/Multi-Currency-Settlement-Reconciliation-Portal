export type AccountTier = "super_admin" | "admin" | "staff";

export interface UserPermissions {
  can_create_super_admin: boolean;
  can_create_admin: boolean;
  can_create_staff: boolean;
  can_manage_invitations: boolean;
  can_manage_roles: boolean;
  can_view_audit: boolean;
  can_manage_settings: boolean;
  can_enter_transactions: boolean;
  can_log_chargebacks: boolean;
}

export const PERMISSION_DEFINITIONS: Array<{
  key: keyof UserPermissions;
  label: string;
  description: string;
  adminOnly?: boolean;
}> = [
  {
    key: "can_create_super_admin",
    label: "Create Super Admins",
    description: "Create additional Super Admin governance accounts",
    adminOnly: true,
  },
  {
    key: "can_create_admin",
    label: "Create Administrators",
    description: "Create or invite Admin accounts (within own authority)",
    adminOnly: true,
  },
  {
    key: "can_create_staff",
    label: "Create Staff Operators",
    description: "Create Staff/Operator accounts and issue invites",
    adminOnly: true,
  },
  {
    key: "can_manage_invitations",
    label: "Manage Invitations",
    description: "Resend, regenerate, set expiry, and revoke pending tokens",
    adminOnly: true,
  },
  {
    key: "can_manage_roles",
    label: "Manage User Roles",
    description: "Assign or update subordinate roles and permissions",
    adminOnly: true,
  },
  {
    key: "can_view_audit",
    label: "View Audit Logs",
    description: "Inspect full ledger and security audit trail",
    adminOnly: true,
  },
  {
    key: "can_manage_settings",
    label: "Portal Settings & Exports",
    description: "Configure operational settings and run selective exports",
    adminOnly: true,
  },
  {
    key: "can_enter_transactions",
    label: "Data Entry & Clearing",
    description: "Submit transactions and clear pending entries",
  },
  {
    key: "can_log_chargebacks",
    label: "Log Disputes & Chargebacks",
    description: "Create chargeback and refund records",
  },
];

export const DEFAULT_TIER_PERMISSIONS: Record<AccountTier, UserPermissions> = {
  super_admin: {
    can_create_super_admin: true,
    can_create_admin: true,
    can_create_staff: true,
    can_manage_invitations: true,
    can_manage_roles: true,
    can_view_audit: true,
    can_manage_settings: true,
    can_enter_transactions: true,
    can_log_chargebacks: true,
  },
  admin: {
    can_create_super_admin: false,
    can_create_admin: false,
    can_create_staff: true,
    can_manage_invitations: true,
    can_manage_roles: false,
    can_view_audit: true,
    can_manage_settings: true,
    can_enter_transactions: true,
    can_log_chargebacks: true,
  },
  staff: {
    can_create_super_admin: false,
    can_create_admin: false,
    can_create_staff: false,
    can_manage_invitations: false,
    can_manage_roles: false,
    can_view_audit: false,
    can_manage_settings: false,
    can_enter_transactions: true,
    can_log_chargebacks: true,
  },
};

export function resolveAccountTier(input: {
  role: "admin" | "staff";
  is_main_admin?: boolean;
  account_tier?: string | null;
}): AccountTier {
  if (input.is_main_admin) return "super_admin";
  if (input.role !== "admin") return "staff";
  if (input.account_tier === "super_admin") return "super_admin";
  return "admin";
}

export function normalizePermissions(
  tier: AccountTier,
  raw?: Partial<UserPermissions> | Record<string, unknown> | null
): UserPermissions {
  const base = { ...DEFAULT_TIER_PERMISSIONS[tier] };
  if (tier === "super_admin") {
    return base;
  }
  const obj = (raw ?? {}) as Record<string, unknown>;
  if (tier === "staff") {
    return {
      ...base,
      can_enter_transactions:
        typeof obj.can_enter_transactions === "boolean"
          ? obj.can_enter_transactions
          : base.can_enter_transactions,
      can_log_chargebacks:
        typeof obj.can_log_chargebacks === "boolean"
          ? obj.can_log_chargebacks
          : base.can_log_chargebacks,
    };
  }
  // Standard Admin can never hold super_admin creation power
  return {
    can_create_super_admin: false,
    can_create_admin:
      typeof obj.can_create_admin === "boolean"
        ? obj.can_create_admin
        : base.can_create_admin,
    can_create_staff:
      typeof obj.can_create_staff === "boolean"
        ? obj.can_create_staff
        : base.can_create_staff,
    can_manage_invitations:
      typeof obj.can_manage_invitations === "boolean"
        ? obj.can_manage_invitations
        : base.can_manage_invitations,
    can_manage_roles:
      typeof obj.can_manage_roles === "boolean"
        ? obj.can_manage_roles
        : base.can_manage_roles,
    can_view_audit:
      typeof obj.can_view_audit === "boolean"
        ? obj.can_view_audit
        : base.can_view_audit,
    can_manage_settings:
      typeof obj.can_manage_settings === "boolean"
        ? obj.can_manage_settings
        : base.can_manage_settings,
    can_enter_transactions:
      typeof obj.can_enter_transactions === "boolean"
        ? obj.can_enter_transactions
        : base.can_enter_transactions,
    can_log_chargebacks:
      typeof obj.can_log_chargebacks === "boolean"
        ? obj.can_log_chargebacks
        : base.can_log_chargebacks,
  };
}

export function formatTierLabel(tier: AccountTier, isMainAdmin = false): string {
  if (isMainAdmin) return "Main Super Admin (Owner)";
  if (tier === "super_admin") return "Super Admin";
  if (tier === "admin") return "Administrator";
  return "Staff / Operator";
}

export interface RoleAssignmentEvaluation {
  allowed: boolean;
  reason?: string;
  resolvedRole: "admin" | "staff";
  resolvedTier: AccountTier;
  resolvedPermissions: UserPermissions;
}

/**
 * Strictly enforces hierarchical role & permission assignment rules so no Admin
 * can create or assign a role or permission above their own authority.
 */
export function evaluateRoleAssignment(
  actor: {
    role: "admin" | "staff";
    isMainAdmin?: boolean;
    accountTier?: AccountTier;
    permissions?: Partial<UserPermissions> | null;
  },
  targetTier: AccountTier,
  requestedPermissions?: Partial<UserPermissions> | null
): RoleAssignmentEvaluation {
  const actorTier: AccountTier = actor.isMainAdmin
    ? "super_admin"
    : actor.accountTier ?? resolveAccountTier({ role: actor.role, is_main_admin: actor.isMainAdmin });
  const actorPerms = normalizePermissions(actorTier, actor.permissions ?? null);

  if (actor.role !== "admin") {
    return {
      allowed: false,
      reason: "Forbidden: Only Administrators can create or manage portal accounts.",
      resolvedRole: "staff",
      resolvedTier: "staff",
      resolvedPermissions: DEFAULT_TIER_PERMISSIONS.staff,
    };
  }

  const actorIsSuper = actor.isMainAdmin || actorTier === "super_admin";

  if (targetTier === "super_admin" && !actorIsSuper) {
    return {
      allowed: false,
      reason: "Forbidden: Only a Super Admin can create or assign the Super Admin role.",
      resolvedRole: "staff",
      resolvedTier: "staff",
      resolvedPermissions: DEFAULT_TIER_PERMISSIONS.staff,
    };
  }

  if (targetTier === "admin" && !actorIsSuper && !actorPerms.can_create_admin) {
    return {
      allowed: false,
      reason:
        "Forbidden: Your assigned permissions only permit Staff creation, not Administrator creation.",
      resolvedRole: "staff",
      resolvedTier: "staff",
      resolvedPermissions: DEFAULT_TIER_PERMISSIONS.staff,
    };
  }

  if (targetTier === "staff" && !actorIsSuper && !actorPerms.can_create_staff) {
    return {
      allowed: false,
      reason: "Forbidden: Your account does not have permission to create Staff accounts.",
      resolvedRole: "staff",
      resolvedTier: "staff",
      resolvedPermissions: DEFAULT_TIER_PERMISSIONS.staff,
    };
  }

  const resolvedPermissions = normalizePermissions(targetTier, requestedPermissions ?? null);

  // Prevent delegating any permission the acting Admin does not hold
  if (!actorIsSuper && targetTier !== "staff") {
    for (const def of PERMISSION_DEFINITIONS) {
      if (resolvedPermissions[def.key] && !actorPerms[def.key]) {
        return {
          allowed: false,
          reason: `Forbidden: Cannot grant permission "${def.label}" above your own assigned authority.`,
          resolvedRole: "staff",
          resolvedTier: "staff",
          resolvedPermissions: DEFAULT_TIER_PERMISSIONS.staff,
        };
      }
    }
  }

  return {
    allowed: true,
    resolvedRole: targetTier === "staff" ? "staff" : "admin",
    resolvedTier: targetTier,
    resolvedPermissions,
  };
}
