import type { AccountTier, PortalPanelId, UserPermissions } from "./domain/permissions";

export type UserRole = "admin" | "staff";
export type { AccountTier, PortalPanelId, UserPermissions };

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  isMainAdmin: boolean;
  isSuperAdmin?: boolean;
  accountTier?: AccountTier;
  permissions?: UserPermissions;
  allowedPanels?: PortalPanelId[];
  staffCode?: string | null;
}

export interface CurrencyConfig {
  code: string;
  name: string;
  symbol: string;
  decimal_scale: number;
  is_active: boolean;
  is_settlement_base: boolean;
  sort_order: number;
}

export interface AccountView {
  id: string;
  name: string;
  account_type: "bank" | "wallet";
  account_holder_name?: string;
  bank_name?: string;
  ifsc_code?: string;
  account_category?: "current" | "savings" | "corporate" | "escrow" | "crypto_wallet" | "other";
  account_identifier: string;
  masked_identifier: string;
  currency_code: string;
  opening_balance?: string | null;
  live_balance: string;
  low_balance_threshold: string;
  daily_limit?: string;
  daily_limit_date?: string | null;
  daily_used_today?: string;
  is_active: boolean;
  is_low_balance: boolean;
  archived_at?: string | null;
  notes?: string;
}

export interface EntityOperational {
  id: string;
  name: string;
  role: "merchant" | "trader";
  currency_code: string;
  is_active: boolean;
  notes?: string;
}

export interface EntityAdmin extends EntityOperational {
  commission_pct: string;
  flat_fee: string;
  rolling_reserve_pct: string;
  archived_at?: string | null;
}

export interface DailyFxRateRow {
  id: string;
  rate_date: string;
  currency_code: string;
  rate_to_usdt: string;
  notes: string;
  updated_at: string;
}

export interface StaffTransactionRow {
  id: string;
  occurred_at: string;
  business_date: string;
  currency_code: string;
  account_id: string;
  account_name: string;
  merchant_id: string;
  merchant_name: string;
  trader_id: string;
  trader_name: string;
  utr: string;
  sender_name: string;
  receiver_name: string;
  gross_amount: string;
  merchant_fee: string;
  net_merchant_settlement: string;
  applied_fx_rate: string;
  fx_source_date: string | null;
  fx_is_fallback: boolean;
  usdt_gross: string;
  status: "pending" | "cleared" | "chargeback" | "voided";
  reconciliation_tag: "matched" | "unmatched";
  receipt_file_id: string | null;
  receipt_can_view?: boolean;
  void_reason: string | null;
  created_at: string;
}

export interface AdminTransactionRow extends StaffTransactionRow {
  merchant_pct: string;
  merchant_flat_fee: string;
  trader_pct: string;
  trader_flat_fee: string;
  trader_cost: string;
  local_net_profit: string;
  usdt_net_profit: string;
  effective_spread_pct: string;
  fx_is_manual_override: boolean;
  fx_override_reason: string | null;
  indicative_reserve_amount: string;
  archived_at?: string | null;
}

export interface DisputeRow {
  id: string;
  transaction_id: string;
  dispute_type: "chargeback" | "customer_refund";
  original_utr: string;
  merchant_id: string;
  merchant_name: string;
  trader_id: string;
  trader_name: string;
  account_id: string;
  account_name: string;
  currency_code: string;
  amount: string;
  penalty_fee: string;
  total_deduction: string;
  proof_file_id: string | null;
  proof_can_view: boolean;
  response_deadline: string | null;
  notes: string;
  status: "open" | "deducted_from_merchant" | "won_reversed" | "closed";
  financial_applied: boolean;
  reversed_at: string | null;
  archived_at?: string | null;
  created_at: string;
}

export interface RiskRatioRow {
  entity_id: string;
  entity_name: string;
  role: "merchant" | "trader";
  currency_code: string;
  chargeback_count: number;
  eligible_count: number;
  ratio_pct: string | null;
}

export interface AuditEventRow {
  id: string;
  actor_id: string | null;
  actor_email: string;
  actor_role: string;
  action: string;
  record_type: string;
  record_id: string;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  created_at: string;
}
