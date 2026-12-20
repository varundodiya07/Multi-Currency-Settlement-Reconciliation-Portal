import {
  DEFAULT_TIER_PANELS,
  normalizeAllowedPanels,
  normalizePermissions,
  resolveAccountTier,
} from "@/lib/domain/permissions";
import { DEFAULT_TIMEZONE, dayBoundsUtcIso, todayBusinessDate } from "@/lib/domain/time";
import {
  callRpc,
  callTableRpc,
  getAppSettings,
  queryAdminEntitiesWithRates,
  queryCurrencies,
  queryDailyFxRates,
  queryDailyFxRevisions,
  queryOperationalEntities,
  queryTransfers,
} from "@/lib/server/db";
import { computeEffectiveInviteStatus } from "@/lib/server/invitations";
import { execServiceQuery, queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/server/supabase";
import type { AccountView, SessionUser } from "@/lib/types";

export async function fetchDashboardData(
  actor: SessionUser,
  dateFrom: string | null = null,
  dateTo: string | null = null
) {
  const [summary, accounts, settings] = await Promise.all([
    callRpc<Record<string, unknown>>(actor, "get_dashboard_summary", {
      p_date_from: dateFrom,
      p_date_to: dateTo,
      p_actor_id: actor.id,
    }),
    callTableRpc<AccountView & Record<string, unknown>>(actor, "list_accounts_for_actor", {
      p_actor_id: actor.id,
    }),
    getAppSettings(actor),
  ]);

  return {
    ...summary,
    business_timezone: settings?.business_timezone || "Asia/Kolkata",
    accounts: accounts.filter((a) => a.is_active),
  };
}

export async function fetchBankOverviewData(
  actor: SessionUser,
  opts: {
    fxCurrency?: string;
    fxDateFrom?: string;
    fxDateTo?: string;
    includeArchived?: boolean;
  } = {}
) {
  const [currencies, accounts, dailyFx, settings] = await Promise.all([
    queryCurrencies(actor),
    callTableRpc<AccountView & Record<string, unknown>>(actor, "list_accounts_for_actor", {
      p_actor_id: actor.id,
    }),
    queryDailyFxRates(actor, {
      currency: opts.fxCurrency,
      dateFrom: opts.fxDateFrom,
      dateTo: opts.fxDateTo,
    }),
    getAppSettings(actor),
  ]);

  const today = todayBusinessDate(settings?.business_timezone || "Asia/Kolkata");

  if (actor.role !== "admin") {
    return {
      role: actor.role,
      business_today: today,
      currencies,
      accounts,
      dailyFx,
    };
  }

  const includeArchived = Boolean(opts.includeArchived);

  const [entities, transfers, dailyFxRevisions, reconciliation, extraMeta] = await Promise.all([
    queryAdminEntitiesWithRates(actor),
    queryTransfers(actor, includeArchived),
    queryDailyFxRevisions(actor),
    callTableRpc<Record<string, unknown>>(actor, "reconcile_ledger_balances", {
      p_actor_id: actor.id,
    }),
    (async () => {
      let archivedMap = new Map<string, string | null>();
      let accountLimitHistory: Array<{
        id: string;
        account_id: string;
        limit_date: string;
        previous_limit: string;
        new_limit: string;
        reason: string;
        created_at: string;
      }> = [];
      if (isLocalDevDbMode()) {
        const [archRes, histRes] = await Promise.all([
          queryWithActor<{ id: string; archived_at: string | null }>(
            { pgRole: "authenticated", userId: actor.id, email: actor.email },
            `SELECT id, archived_at FROM public.accounts`
          ),
          queryWithActor<{
            id: string;
            account_id: string;
            limit_date: string;
            previous_limit: string;
            new_limit: string;
            reason: string;
            created_at: string;
          }>(
            { pgRole: "authenticated", userId: actor.id, email: actor.email },
            `SELECT id, account_id, limit_date::text AS limit_date, previous_limit::text AS previous_limit,
                    new_limit::text AS new_limit, reason, created_at::text AS created_at
             FROM public.account_daily_limit_history
             ORDER BY limit_date DESC, created_at DESC
             LIMIT 80`
          ),
        ]);
        archivedMap = new Map(archRes.rows.map((r) => [r.id, r.archived_at]));
        accountLimitHistory = histRes.rows;
      } else {
        const supabase = await createSupabaseServerClient();
        const [{ data: archRows }, { data: histRows }] = await Promise.all([
          supabase.from("accounts").select("id, archived_at"),
          supabase
            .from("account_daily_limit_history")
            .select("id, account_id, limit_date, previous_limit, new_limit, reason, created_at")
            .order("limit_date", { ascending: false })
            .order("created_at", { ascending: false })
            .limit(80),
        ]);
        archivedMap = new Map(
          (archRows ?? []).map((r) => [String(r.id), (r.archived_at as string | null) ?? null])
        );
        accountLimitHistory = (histRows ?? []).map((h) => ({
          id: String(h.id),
          account_id: String(h.account_id),
          limit_date: String(h.limit_date),
          previous_limit: String(h.previous_limit),
          new_limit: String(h.new_limit),
          reason: String(h.reason ?? ""),
          created_at: String(h.created_at),
        }));
      }
      return { archivedMap, accountLimitHistory };
    })(),
  ]);

  const adminAccounts = accounts.map((a) => ({
    ...a,
    archived_at: extraMeta.archivedMap.get(a.id) ?? null,
  }));

  return {
    role: actor.role,
    business_today: today,
    currencies,
    accounts: adminAccounts,
    dailyFx,
    entities,
    transfers,
    dailyFxRevisions,
    reconciliation,
    accountLimitHistory: extraMeta.accountLimitHistory,
  };
}

export async function fetchDataEntryBootstrapData(actor: SessionUser) {
  const [currencies, accounts, settings, entities] = await Promise.all([
    queryCurrencies(actor),
    callTableRpc<AccountView & Record<string, unknown>>(actor, "list_accounts_for_actor", {
      p_actor_id: actor.id,
    }),
    getAppSettings(actor),
    actor.role === "admin"
      ? queryAdminEntitiesWithRates(actor)
      : queryOperationalEntities(actor),
  ]);

  const today = todayBusinessDate(settings?.business_timezone || "Asia/Kolkata");

  return {
    role: actor.role,
    business_today: today,
    timezone: settings?.business_timezone || "Asia/Kolkata",
    currencies: currencies.filter((c) => c.is_active),
    accounts: accounts.filter((a) => a.is_active),
    entities: entities.filter((e) => e.is_active),
  };
}

export async function fetchTransactionsPageData(
  actor: SessionUser,
  opts: {
    search?: string;
    dateFrom?: string | null;
    dateTo?: string | null;
    currency?: string;
    status?: string;
    reconciliationTag?: string;
    page?: number;
    pageSize?: number;
    includeArchived?: boolean;
  } = {}
) {
  const result = await callRpc<Record<string, unknown>>(actor, "get_transactions_page", {
    p_search: opts.search ?? "",
    p_date_from: opts.dateFrom ?? null,
    p_date_to: opts.dateTo ?? null,
    p_currency: opts.currency ?? "",
    p_status: opts.status ?? "",
    p_reconciliation_tag: opts.reconciliationTag ?? "",
    p_page: opts.page ?? 1,
    p_page_size: opts.pageSize ?? 15,
    p_actor_id: actor.id,
    p_include_archived: actor.role === "admin" && Boolean(opts.includeArchived),
  });
  return { ...result, role: actor.role };
}

export async function fetchProfitReportData(
  actor: SessionUser,
  opts: {
    dateFrom?: string | null;
    dateTo?: string | null;
    currency?: string;
    merchantId?: string | null;
    traderId?: string | null;
  } = {}
) {
  const [report, currencies, entities] = await Promise.all([
    callRpc<Record<string, unknown>>(actor, "get_profit_report", {
      p_date_from: opts.dateFrom ?? null,
      p_date_to: opts.dateTo ?? null,
      p_currency: opts.currency ?? "",
      p_merchant_id: opts.merchantId ?? null,
      p_trader_id: opts.traderId ?? null,
      p_actor_id: actor.id,
    }),
    queryCurrencies(actor),
    queryAdminEntitiesWithRates(actor),
  ]);

  return {
    ...report,
    currencies: currencies.filter((c) => c.is_active),
    entities,
  };
}

export async function fetchDisputesPageData(
  actor: SessionUser,
  opts: {
    dateFrom?: string | null;
    dateTo?: string | null;
    disputeType?: string;
    status?: string;
    includeArchived?: boolean;
  } = {}
) {
  const [data, currencies] = await Promise.all([
    callRpc<Record<string, unknown>>(actor, "get_disputes_and_ratios", {
      p_date_from: opts.dateFrom ?? null,
      p_date_to: opts.dateTo ?? null,
      p_dispute_type: opts.disputeType ?? "",
      p_status: opts.status ?? "",
      p_actor_id: actor.id,
      p_include_archived: actor.role === "admin" && Boolean(opts.includeArchived),
    }),
    queryCurrencies(actor),
  ]);

  return {
    ...data,
    currencies: currencies.map((c) => ({ code: c.code, decimal_scale: c.decimal_scale })),
    role: actor.role,
  };
}

export async function fetchAdminSettingsData(actor: SessionUser) {
  const [settings, currencies] = await Promise.all([
    getAppSettings(actor),
    queryCurrencies(actor),
  ]);
  return { settings, currencies };
}

export async function fetchAuditTrailData(
  actor: SessionUser,
  opts: {
    action?: string;
    recordType?: string;
    actorEmail?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    pageSize?: number;
  } = {}
) {
  const action = opts.action?.trim() || "";
  const recordType = opts.recordType?.trim() || "";
  const actorEmail = opts.actorEmail?.trim() || "";
  const dateFrom = opts.dateFrom?.trim() || "";
  const dateTo = opts.dateTo?.trim() || "";
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(100, Math.max(10, opts.pageSize ?? 50));

  const settings = await getAppSettings(actor);
  const tz = settings?.business_timezone || DEFAULT_TIMEZONE;

  let rows: Array<{
    id: string;
    actor_id: string | null;
    actor_email: string;
    actor_role: string;
    action: string;
    record_type: string;
    record_id: string;
    old_value: unknown;
    new_value: unknown;
    created_at: string;
  }> = [];
  let totalCount = 0;
  let userActivity: Array<{
    actor_email: string;
    actor_role: string;
    total_actions: number;
    login_count: number;
    last_active_at: string;
  }> = [];

  if (isLocalDevDbMode()) {
    const clauses: string[] = [];
    const vals: unknown[] = [];
    if (action) {
      vals.push(action);
      clauses.push(`action ILIKE '%' || $${vals.length} || '%'`);
    }
    if (recordType) {
      vals.push(recordType);
      clauses.push(`record_type = $${vals.length}`);
    }
    if (actorEmail) {
      vals.push(actorEmail);
      clauses.push(`actor_email ILIKE '%' || $${vals.length} || '%'`);
    }
    if (dateFrom) {
      vals.push(tz, dateFrom);
      clauses.push(`(created_at AT TIME ZONE $${vals.length - 1})::date >= $${vals.length}::date`);
    }
    if (dateTo) {
      vals.push(tz, dateTo);
      clauses.push(`(created_at AT TIME ZONE $${vals.length - 1})::date <= $${vals.length}::date`);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const offset = (page - 1) * pageSize;

    const [countRes, rowsRes, actRes] = await Promise.all([
      queryWithActor<{ count: string }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT COUNT(*)::text AS count FROM public.audit_events ${where}`,
        vals
      ),
      queryWithActor<(typeof rows)[number]>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, actor_id, actor_email, actor_role, action, record_type, record_id, old_value, new_value, created_at
         FROM public.audit_events ${where}
         ORDER BY created_at DESC
         LIMIT $${vals.length + 1} OFFSET $${vals.length + 2}`,
        [...vals, pageSize, offset]
      ),
      queryWithActor<{
        actor_email: string;
        actor_role: string;
        total_actions: string;
        login_count: string;
        last_active_at: string;
      }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT actor_email, MAX(actor_role) AS actor_role,
                COUNT(*)::text AS total_actions,
                COUNT(*) FILTER (WHERE action LIKE 'auth.%login%')::text AS login_count,
                MAX(created_at)::text AS last_active_at
         FROM public.audit_events
         GROUP BY actor_email
         ORDER BY MAX(created_at) DESC
         LIMIT 20`
      ),
    ]);

    rows = rowsRes.rows;
    totalCount = Number(countRes.rows[0]?.count ?? "0");
    userActivity = actRes.rows.map((u) => ({
      actor_email: u.actor_email,
      actor_role: u.actor_role,
      total_actions: Number(u.total_actions),
      login_count: Number(u.login_count),
      last_active_at: u.last_active_at,
    }));
  } else {
    const supabase = await createSupabaseServerClient();
    let query = supabase
      .from("audit_events")
      .select(
        "id, actor_id, actor_email, actor_role, action, record_type, record_id, old_value, new_value, created_at",
        { count: "exact" }
      )
      .order("created_at", { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);

    if (action) query = query.ilike("action", `%${action}%`);
    if (recordType) query = query.eq("record_type", recordType);
    if (actorEmail) query = query.ilike("actor_email", `%${actorEmail}%`);
    if (dateFrom) {
      const { startIso } = dayBoundsUtcIso(dateFrom, tz);
      query = query.gte("created_at", startIso);
    }
    if (dateTo) {
      const { endIso } = dayBoundsUtcIso(dateTo, tz);
      query = query.lte("created_at", endIso);
    }

    const { data, count, error } = await query;
    if (error) throw new Error(error.message);

    rows = (data ?? []) as typeof rows;
    totalCount = count ?? 0;
  }

  return {
    rows,
    total_count: totalCount,
    page,
    page_size: pageSize,
    business_timezone: tz,
    user_activity: userActivity,
  };
}

export async function fetchStaffGovernanceData(actor: SessionUser) {
  if (isLocalDevDbMode()) {
    const res = await execServiceQuery<{
      id: string;
      email: string;
      personal_email: string;
      full_name: string;
      role: "admin" | "staff";
      account_tier: string | null;
      permissions: Record<string, unknown> | null;
      allowed_panels: unknown;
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
      created_by: string | null;
      creator_name: string | null;
      creator_staff_code: string | null;
      creator_role: string | null;
      creator_tier: string | null;
      modifier_name: string | null;
      invite_pending: boolean;
      totp_enabled: boolean;
      totp_enforced: boolean;
      inv_status: string | null;
      inv_expires_at: string | null;
      inv_resent_count: number | null;
      inv_creator_name: string | null;
      last_login_at: string | null;
      last_login_ip: string | null;
    }>(
      `SELECT p.id, p.email, COALESCE(p.personal_email, '') AS personal_email, p.full_name, p.role,
              p.account_tier, p.permissions, p.allowed_panels, p.is_active,
              COALESCE(p.is_main_admin, false) AS is_main_admin,
              p.staff_code, p.phone_number, p.address, p.govt_id_masked,
              p.birth_date::text AS birth_date, p.disabled_at::text AS disabled_at,
              p.created_at::text AS created_at, p.activated_at::text AS activated_at,
              p.updated_at::text AS updated_at,
              COALESCE(p.created_by, p.invited_by) AS created_by,
              cr.full_name AS creator_name, cr.staff_code AS creator_staff_code,
              cr.role AS creator_role, cr.account_tier AS creator_tier,
              md.full_name AS modifier_name,
              (COALESCE(u.encrypted_password, '') = '' OR (li.status = 'pending')) AS invite_pending,
              COALESCE(us.totp_enabled, false) AS totp_enabled,
              COALESCE(us.totp_enforced, false) AS totp_enforced,
              li.status AS inv_status,
              li.expires_at::text AS inv_expires_at,
              li.resent_count AS inv_resent_count,
              icr.full_name AS inv_creator_name,
              ls.created_at::text AS last_login_at,
              ls.ip_address AS last_login_ip
       FROM public.profiles p
       JOIN auth.users u ON u.id = p.id
       LEFT JOIN public.user_security us ON us.user_id = p.id
       LEFT JOIN public.profiles cr ON cr.id = COALESCE(p.created_by, p.invited_by)
       LEFT JOIN public.profiles md ON md.id = p.last_modified_by
       LEFT JOIN LATERAL (
         SELECT status, expires_at, resent_count, created_by
         FROM public.user_invitations
         WHERE user_id = p.id
         ORDER BY created_at DESC LIMIT 1
       ) li ON true
       LEFT JOIN public.profiles icr ON icr.id = li.created_by
       LEFT JOIN LATERAL (
         SELECT created_at, ip_address
         FROM public.user_sessions
         WHERE user_id = p.id
         ORDER BY created_at DESC LIMIT 1
       ) ls ON true
       ORDER BY p.is_main_admin DESC, p.created_at ASC`
    );

    const mapped = res.rows.map((u) => {
      const tier = resolveAccountTier({
        role: u.role,
        is_main_admin: u.is_main_admin,
        account_tier: u.account_tier,
      });
      const effInvite = u.inv_status
        ? computeEffectiveInviteStatus(u.inv_status, u.inv_expires_at)
        : u.invite_pending
        ? "pending"
        : u.activated_at
        ? "activated"
        : "none";
      return {
        ...u,
        account_tier: tier,
        permissions: normalizePermissions(tier, u.permissions),
        allowed_panels: u.is_main_admin
          ? [...DEFAULT_TIER_PANELS.super_admin]
          : normalizeAllowedPanels(tier, u.allowed_panels),
        inv_resent_count: Number(u.inv_resent_count ?? 0),
        invite_status: effInvite,
        invite_pending:
          effInvite === "pending" ||
          (u.invite_pending && effInvite !== "revoked" && effInvite !== "activated"),
      };
    });

    const mainAdminTotpEnabled = mapped.some((u) => u.is_main_admin && u.totp_enabled);
    return {
      users: mapped,
      mainAdminTotpEnabled,
      actorCapabilities: {
        isMainAdmin: actor.isMainAdmin,
        isSuperAdmin: Boolean(actor.isSuperAdmin || actor.isMainAdmin),
        accountTier: actor.accountTier ?? (actor.isMainAdmin ? "super_admin" : "admin"),
        permissions: actor.permissions,
        allowedPanels:
          actor.isMainAdmin || actor.isSuperAdmin
            ? [...DEFAULT_TIER_PANELS.super_admin]
            : normalizeAllowedPanels(actor.accountTier ?? "admin", actor.allowedPanels),
      },
    };
  }

  const admin = createSupabaseAdminClient();
  const [{ data, error }, { data: secRows }, { data: invRows }, { data: sessRows }] =
    await Promise.all([
      admin
        .from("profiles")
        .select(
          "id, email, personal_email, full_name, role, account_tier, permissions, allowed_panels, is_active, is_main_admin, staff_code, phone_number, address, govt_id_masked, birth_date, disabled_at, created_at, activated_at, updated_at, created_by, invited_by, last_modified_by"
        )
        .order("is_main_admin", { ascending: false })
        .order("created_at", { ascending: true }),
      admin.from("user_security").select("user_id, totp_enabled, totp_enforced"),
      admin
        .from("user_invitations")
        .select("user_id, status, expires_at, resent_count, created_by, created_at")
        .order("created_at", { ascending: false })
        .limit(300),
      admin
        .from("user_sessions")
        .select("user_id, created_at, ip_address")
        .order("created_at", { ascending: false })
        .limit(300),
    ]);
  if (error) throw new Error(error.message);

  const profMap = new Map((data ?? []).map((p) => [String(p.id), p]));
  const secMap = new Map(
    (secRows ?? []).map((s) => [
      String(s.user_id),
      { totp_enabled: Boolean(s.totp_enabled), totp_enforced: Boolean(s.totp_enforced) },
    ])
  );
  const latestInvMap = new Map<
    string,
    (typeof invRows extends Array<infer T> | null ? T : never)
  >();
  for (const inv of invRows ?? []) {
    const uid = String(inv.user_id);
    if (!latestInvMap.has(uid)) latestInvMap.set(uid, inv);
  }
  const latestSessMap = new Map<string, { created_at: string; ip_address: string }>();
  for (const s of sessRows ?? []) {
    const uid = String(s.user_id);
    if (!latestSessMap.has(uid)) {
      latestSessMap.set(uid, {
        created_at: String(s.created_at),
        ip_address: String(s.ip_address ?? ""),
      });
    }
  }

  const mapped = (data ?? []).map((u) => {
    const sec = secMap.get(String(u.id));
    const inv = latestInvMap.get(String(u.id));
    const sess = latestSessMap.get(String(u.id));
    const creatorId = u.created_by ?? u.invited_by;
    const creator = creatorId ? profMap.get(String(creatorId)) : undefined;
    const modifier = u.last_modified_by ? profMap.get(String(u.last_modified_by)) : undefined;
    const invCreator = inv?.created_by ? profMap.get(String(inv.created_by)) : undefined;
    const tier = resolveAccountTier({
      role: u.role as "admin" | "staff",
      is_main_admin: Boolean(u.is_main_admin),
      account_tier: (u.account_tier as string | null) ?? null,
    });
    const effInvite = inv
      ? computeEffectiveInviteStatus(String(inv.status), String(inv.expires_at))
      : u.activated_at
      ? "activated"
      : "none";

    return {
      ...u,
      account_tier: tier,
      permissions: normalizePermissions(tier, u.permissions as Record<string, unknown>),
      allowed_panels: Boolean(u.is_main_admin)
        ? [...DEFAULT_TIER_PANELS.super_admin]
        : normalizeAllowedPanels(tier, (u as { allowed_panels?: unknown }).allowed_panels),
      created_by: creatorId ? String(creatorId) : null,
      creator_name: creator ? String(creator.full_name) : null,
      creator_staff_code: creator?.staff_code ? String(creator.staff_code) : null,
      creator_role: creator ? String(creator.role) : null,
      creator_tier: creator?.account_tier ? String(creator.account_tier) : null,
      modifier_name: modifier ? String(modifier.full_name) : null,
      inv_status: inv ? String(inv.status) : null,
      invite_status: effInvite,
      inv_expires_at: inv ? String(inv.expires_at) : null,
      inv_resent_count: inv ? Number(inv.resent_count ?? 0) : 0,
      inv_creator_name: invCreator ? String(invCreator.full_name) : null,
      last_login_at: sess?.created_at ?? null,
      last_login_ip: sess?.ip_address ?? null,
      invite_pending: effInvite === "pending" || (!u.activated_at && effInvite !== "revoked"),
      totp_enabled: sec?.totp_enabled ?? false,
      totp_enforced: sec?.totp_enforced ?? false,
    };
  });
  const mainAdminTotpEnabled = mapped.some((u) => Boolean(u.is_main_admin) && u.totp_enabled);

  return {
    users: mapped,
    mainAdminTotpEnabled,
    actorCapabilities: {
      isMainAdmin: actor.isMainAdmin,
      isSuperAdmin: Boolean(actor.isSuperAdmin || actor.isMainAdmin),
      accountTier: actor.accountTier ?? (actor.isMainAdmin ? "super_admin" : "admin"),
      permissions: actor.permissions,
      allowedPanels:
        actor.isMainAdmin || actor.isSuperAdmin
          ? [...DEFAULT_TIER_PANELS.super_admin]
          : normalizeAllowedPanels(actor.accountTier ?? "admin", actor.allowedPanels),
    },
  };
}
