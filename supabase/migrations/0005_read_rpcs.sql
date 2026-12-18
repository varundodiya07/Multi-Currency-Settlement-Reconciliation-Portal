-- ============================================================================
-- Migration 0005: Read / Analytics / Reporting RPCs (Role-Projected & Exact)
-- ============================================================================

-- Paginated, searchable transaction feed with strict Staff column projection
CREATE OR REPLACE FUNCTION public.get_transactions_page(
  p_search text DEFAULT '',
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL,
  p_currency text DEFAULT '',
  p_status text DEFAULT '',
  p_reconciliation_tag text DEFAULT '',
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 20,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_search text := btrim(COALESCE(p_search, ''));
  v_curr text := NULLIF(btrim(COALESCE(p_currency, '')), '');
  v_stat text := NULLIF(btrim(COALESCE(p_status, '')), '');
  v_tag text := NULLIF(btrim(COALESCE(p_reconciliation_tag, '')), '');
  v_limit integer := GREATEST(1, LEAST(100, COALESCE(p_page_size, 20)));
  v_offset integer := GREATEST(0, (GREATEST(1, COALESCE(p_page, 1)) - 1) * v_limit);
  v_total integer;
  v_rows jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);

  SELECT COUNT(*)::integer INTO v_total
  FROM public.transactions t
  JOIN public.entities m ON m.id = t.merchant_id
  WHERE (v_curr IS NULL OR t.currency_code = v_curr)
    AND (v_stat IS NULL OR t.status = v_stat)
    AND (v_tag IS NULL OR t.reconciliation_tag = v_tag)
    AND (p_date_from IS NULL OR t.business_date >= p_date_from)
    AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    AND (
      v_search = ''
      OR t.utr ILIKE '%' || v_search || '%'
      OR t.utr_normalized ILIKE '%' || public.normalize_utr(v_search) || '%'
      OR t.sender_name ILIKE '%' || v_search || '%'
      OR t.receiver_name ILIKE '%' || v_search || '%'
      OR t.gross_amount::text ILIKE '%' || v_search || '%'
      OR m.name ILIKE '%' || v_search || '%'
    );

  IF v_actor.role = 'admin' THEN
    SELECT COALESCE(jsonb_agg(row_obj ORDER BY occurred_at DESC, created_at DESC), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT
        t.occurred_at,
        t.created_at,
        jsonb_build_object(
          'id', t.id,
          'occurred_at', t.occurred_at,
          'business_date', t.business_date,
          'currency_code', t.currency_code,
          'account_id', t.account_id,
          'account_name', a.name,
          'merchant_id', t.merchant_id,
          'merchant_name', m.name,
          'trader_id', t.trader_id,
          'trader_name', tr.name,
          'utr', t.utr,
          'sender_name', t.sender_name,
          'receiver_name', t.receiver_name,
          'gross_amount', t.gross_amount::text,
          'merchant_pct', t.merchant_pct::text,
          'merchant_flat_fee', t.merchant_flat_fee::text,
          'merchant_fee', t.merchant_fee::text,
          'trader_pct', t.trader_pct::text,
          'trader_flat_fee', t.trader_flat_fee::text,
          'trader_cost', t.trader_cost::text,
          'local_net_profit', t.local_net_profit::text,
          'net_merchant_settlement', t.net_merchant_settlement::text,
          'indicative_reserve_amount', t.indicative_reserve_amount::text,
          'applied_fx_rate', t.applied_fx_rate::text,
          'fx_source_date', t.fx_source_date,
          'fx_is_fallback', t.fx_is_fallback,
          'fx_is_manual_override', t.fx_is_manual_override,
          'fx_override_reason', t.fx_override_reason,
          'usdt_gross', t.usdt_gross::text,
          'usdt_net_profit', t.usdt_net_profit::text,
          'effective_spread_pct', t.effective_spread_pct::text,
          'status', t.status,
          'reconciliation_tag', t.reconciliation_tag,
          'receipt_file_id', t.receipt_file_id,
          'receipt_can_view', (t.receipt_file_id IS NOT NULL),
          'void_reason', t.void_reason,
          'created_at', t.created_at
        ) AS row_obj
      FROM public.transactions t
      JOIN public.accounts a ON a.id = t.account_id
      JOIN public.entities m ON m.id = t.merchant_id
      JOIN public.entities tr ON tr.id = t.trader_id
      WHERE (v_curr IS NULL OR t.currency_code = v_curr)
        AND (v_stat IS NULL OR t.status = v_stat)
        AND (v_tag IS NULL OR t.reconciliation_tag = v_tag)
        AND (p_date_from IS NULL OR t.business_date >= p_date_from)
        AND (p_date_to IS NULL OR t.business_date <= p_date_to)
        AND (
          v_search = ''
          OR t.utr ILIKE '%' || v_search || '%'
          OR t.utr_normalized ILIKE '%' || public.normalize_utr(v_search) || '%'
          OR t.sender_name ILIKE '%' || v_search || '%'
          OR t.receiver_name ILIKE '%' || v_search || '%'
          OR t.gross_amount::text ILIKE '%' || v_search || '%'
          OR m.name ILIKE '%' || v_search || '%'
        )
      ORDER BY t.occurred_at DESC, t.created_at DESC
      LIMIT v_limit OFFSET v_offset
    ) sub;
  ELSE
    -- Staff projection: strips all trader fee/cost, profit, spread, and manual override details
    SELECT COALESCE(jsonb_agg(row_obj ORDER BY occurred_at DESC, created_at DESC), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT
        t.occurred_at,
        t.created_at,
        jsonb_build_object(
          'id', t.id,
          'occurred_at', t.occurred_at,
          'business_date', t.business_date,
          'currency_code', t.currency_code,
          'account_id', t.account_id,
          'account_name', a.name,
          'merchant_id', t.merchant_id,
          'merchant_name', m.name,
          'trader_id', t.trader_id,
          'trader_name', tr.name,
          'utr', t.utr,
          'sender_name', t.sender_name,
          'receiver_name', t.receiver_name,
          'gross_amount', t.gross_amount::text,
          'merchant_fee', t.merchant_fee::text,
          'net_merchant_settlement', t.net_merchant_settlement::text,
          'applied_fx_rate', t.applied_fx_rate::text,
          'fx_source_date', t.fx_source_date,
          'fx_is_fallback', t.fx_is_fallback,
          'usdt_gross', t.usdt_gross::text,
          'status', t.status,
          'reconciliation_tag', t.reconciliation_tag,
          'receipt_file_id', t.receipt_file_id,
          'receipt_can_view', (fo.id IS NOT NULL AND fo.uploaded_by = v_actor.id),
          'void_reason', t.void_reason,
          'created_at', t.created_at
        ) AS row_obj
      FROM public.transactions t
      JOIN public.accounts a ON a.id = t.account_id
      JOIN public.entities m ON m.id = t.merchant_id
      JOIN public.entities tr ON tr.id = t.trader_id
      LEFT JOIN public.file_objects fo ON fo.id = t.receipt_file_id
      WHERE (v_curr IS NULL OR t.currency_code = v_curr)
        AND (v_stat IS NULL OR t.status = v_stat)
        AND (v_tag IS NULL OR t.reconciliation_tag = v_tag)
        AND (p_date_from IS NULL OR t.business_date >= p_date_from)
        AND (p_date_to IS NULL OR t.business_date <= p_date_to)
        AND (
          v_search = ''
          OR t.utr ILIKE '%' || v_search || '%'
          OR t.utr_normalized ILIKE '%' || public.normalize_utr(v_search) || '%'
          OR t.sender_name ILIKE '%' || v_search || '%'
          OR t.receiver_name ILIKE '%' || v_search || '%'
          OR t.gross_amount::text ILIKE '%' || v_search || '%'
          OR m.name ILIKE '%' || v_search || '%'
        )
      ORDER BY t.occurred_at DESC, t.created_at DESC
      LIMIT v_limit OFFSET v_offset
    ) sub;
  END IF;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'total_count', COALESCE(v_total, 0),
    'page', GREATEST(1, COALESCE(p_page, 1)),
    'page_size', v_limit
  );
END;
$$;

-- Admin ONLY: Dashboard Summary (distinguishes period activity vs outstanding balances)
CREATE OR REPLACE FUNCTION public.get_dashboard_summary(
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_tz text;
  v_today date;
  v_currency_cards jsonb;
  v_merchant_rows jsonb;
  v_trader_rows jsonb;
  v_missing_fx jsonb;
  v_low_banks jsonb;
  v_shortfall_banks jsonb;
  v_stuck_pending jsonb;
  v_latest_tx jsonb;
  v_total_gross_usdt numeric := 0;
  v_total_profit_usdt numeric := 0;
  v_total_pending_payable_usdt numeric := 0;
  v_total_cb_loss_usdt numeric := 0;
  v_cb_by_currency jsonb;
  v_gross_by_currency jsonb;
  v_payable_by_currency jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Dashboard is Admin-only' USING ERRCODE = '42501';
  END IF;

  SELECT business_timezone INTO v_tz FROM public.app_settings WHERE id = 1;
  v_today := (now() AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date;

  -- Currency cards (period activity + today's active/fallback FX)
  WITH fx_today AS (
    SELECT
      c.code,
      c.name,
      c.decimal_scale,
      c.sort_order,
      (SELECT r.has_rate FROM public.resolve_fx_rate(v_today, c.code) r) AS has_rate,
      (SELECT r.rate_to_usdt FROM public.resolve_fx_rate(v_today, c.code) r) AS active_fx_rate,
      (SELECT r.source_date FROM public.resolve_fx_rate(v_today, c.code) r) AS fx_source_date,
      (SELECT r.is_fallback FROM public.resolve_fx_rate(v_today, c.code) r) AS fx_is_fallback,
      NOT EXISTS (
        SELECT 1 FROM public.daily_fx_rates d
        WHERE d.currency_code = c.code AND d.rate_date = v_today
      ) AND c.code <> 'USDT' AS missing_today_fx
    FROM public.currencies c
    WHERE c.is_active = true
  ),
  tx_agg AS (
    SELECT
      t.currency_code,
      COALESCE(SUM(t.gross_amount) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS local_gross,
      COALESCE(SUM(t.usdt_gross) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS usdt_gross,
      COALESCE(SUM(t.net_merchant_settlement) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS merchant_payable_period,
      COALESCE(SUM(t.trader_cost) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS trader_cost_period,
      COALESCE(SUM(t.local_net_profit) FILTER (WHERE t.status = 'cleared'), 0) AS local_net_profit,
      COALESCE(SUM(t.usdt_net_profit) FILTER (WHERE t.status = 'cleared'), 0) AS usdt_net_profit
    FROM public.transactions t
    WHERE (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    GROUP BY t.currency_code
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'currency_code', f.code,
        'currency_name', f.name,
        'decimal_scale', f.decimal_scale,
        'has_rate', COALESCE(f.has_rate, false),
        'active_fx_rate', f.active_fx_rate::text,
        'fx_source_date', f.fx_source_date,
        'fx_is_fallback', COALESCE(f.fx_is_fallback, false),
        'missing_today_fx', COALESCE(f.missing_today_fx, false),
        'local_gross', public.round_amount(COALESCE(tx.local_gross, 0), f.decimal_scale)::text,
        'usdt_gross', public.round_amount(COALESCE(tx.usdt_gross, 0), 6)::text,
        'merchant_payable_period', public.round_amount(COALESCE(tx.merchant_payable_period, 0), f.decimal_scale)::text,
        'trader_cost_period', public.round_amount(COALESCE(tx.trader_cost_period, 0), f.decimal_scale)::text,
        'local_net_profit', public.round_amount(COALESCE(tx.local_net_profit, 0), f.decimal_scale)::text,
        'usdt_net_profit', public.round_amount(COALESCE(tx.usdt_net_profit, 0), 6)::text
      )
      ORDER BY f.sort_order
    ),
    '[]'::jsonb
  ),
  COALESCE(SUM(COALESCE(tx.usdt_gross, 0)), 0),
  COALESCE(SUM(COALESCE(tx.usdt_net_profit, 0)), 0)
  INTO v_currency_cards, v_total_gross_usdt, v_total_profit_usdt
  FROM fx_today f
  LEFT JOIN tx_agg tx ON tx.currency_code = f.code;

  -- Gross by currency (nonzero or active)
  SELECT COALESCE(
    jsonb_agg(sub ORDER BY sort_order),
    '[]'::jsonb
  )
  INTO v_gross_by_currency
  FROM (
    SELECT
      c.sort_order,
      jsonb_build_object(
        'currency_code', c.code,
        'decimal_scale', c.decimal_scale,
        'amount', public.round_amount(COALESCE(SUM(t.gross_amount) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0), c.decimal_scale)::text
      ) AS sub
    FROM public.currencies c
    LEFT JOIN public.transactions t
      ON t.currency_code = c.code
     AND (p_date_from IS NULL OR t.business_date >= p_date_from)
     AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    WHERE c.is_active = true
    GROUP BY c.code, c.decimal_scale, c.sort_order
  ) g;

  -- Merchant settlement view: Period activity + Live Outstanding Pending Payable
  WITH tx_m AS (
    SELECT
      t.merchant_id,
      COALESCE(SUM(t.gross_amount) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS period_gross,
      COALESCE(SUM(t.merchant_fee) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS period_commission,
      COALESCE(SUM(t.indicative_reserve_amount) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS period_reserve
    FROM public.transactions t
    WHERE (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    GROUP BY t.merchant_id
  ),
  disp_m AS (
    SELECT
      d.merchant_id,
      COALESCE(SUM(d.total_deduction) FILTER (WHERE d.dispute_type = 'chargeback' AND d.financial_applied = true), 0) AS period_cb,
      COALESCE(SUM(d.total_deduction) FILTER (WHERE d.dispute_type = 'customer_refund' AND d.financial_applied = true), 0) AS period_refunds
    FROM public.disputes d
    WHERE (p_date_from IS NULL OR (d.created_at AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date >= p_date_from)
      AND (p_date_to IS NULL OR (d.created_at AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date <= p_date_to)
    GROUP BY d.merchant_id
  ),
  pay_m AS (
    SELECT
      p.entity_id,
      COALESCE(SUM(p.amount), 0) AS period_paid
    FROM public.payouts p
    WHERE p.recipient_role = 'merchant'
      AND (p_date_from IS NULL OR p.business_date >= p_date_from)
      AND (p_date_to IS NULL OR p.business_date <= p_date_to)
    GROUP BY p.entity_id
  ),
  bal_m AS (
    SELECT
      lp.entity_id,
      COALESCE(SUM(lp.signed_amount), 0) AS live_payable
    FROM public.ledger_postings lp
    WHERE lp.bucket = 'merchant_payable'
    GROUP BY lp.entity_id
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'entity_id', e.id,
        'entity_name', e.name,
        'currency_code', e.currency_code,
        'decimal_scale', c.decimal_scale,
        'rolling_reserve_pct', COALESCE(rs.rolling_reserve_pct, 0)::text,
        'period_gross', public.round_amount(COALESCE(tx.period_gross, 0), c.decimal_scale)::text,
        'period_commission', public.round_amount(COALESCE(tx.period_commission, 0), c.decimal_scale)::text,
        'period_chargebacks_penalties', public.round_amount(COALESCE(d.period_cb, 0) + COALESCE(d.period_refunds, 0), c.decimal_scale)::text,
        'period_paid_out', public.round_amount(COALESCE(pay.period_paid, 0), c.decimal_scale)::text,
        'indicative_reserve_period', public.round_amount(COALESCE(tx.period_reserve, 0), c.decimal_scale)::text,
        'live_net_pending_payable', public.round_amount(COALESCE(b.live_payable, 0), c.decimal_scale)::text
      )
      ORDER BY c.sort_order, e.name
    ),
    '[]'::jsonb
  )
  INTO v_merchant_rows
  FROM public.entities e
  JOIN public.currencies c ON c.code = e.currency_code
  LEFT JOIN public.rate_schedules rs ON rs.entity_id = e.id
  LEFT JOIN tx_m tx ON tx.merchant_id = e.id
  LEFT JOIN disp_m d ON d.merchant_id = e.id
  LEFT JOIN pay_m pay ON pay.entity_id = e.id
  LEFT JOIN bal_m b ON b.entity_id = e.id
  WHERE e.role = 'merchant';

  -- Trader settlement view
  WITH tx_t AS (
    SELECT
      t.trader_id,
      COALESCE(SUM(t.gross_amount) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS period_gross,
      COALESCE(SUM(t.trader_cost) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS period_trader_cost
    FROM public.transactions t
    WHERE (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    GROUP BY t.trader_id
  ),
  pay_t AS (
    SELECT
      p.entity_id,
      COALESCE(SUM(p.amount), 0) AS period_paid
    FROM public.payouts p
    WHERE p.recipient_role = 'trader'
      AND (p_date_from IS NULL OR p.business_date >= p_date_from)
      AND (p_date_to IS NULL OR p.business_date <= p_date_to)
    GROUP BY p.entity_id
  ),
  bal_t AS (
    SELECT
      lp.entity_id,
      COALESCE(SUM(lp.signed_amount), 0) AS live_payable
    FROM public.ledger_postings lp
    WHERE lp.bucket = 'trader_payable'
    GROUP BY lp.entity_id
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'entity_id', e.id,
        'entity_name', e.name,
        'currency_code', e.currency_code,
        'decimal_scale', c.decimal_scale,
        'period_gross', public.round_amount(COALESCE(tx.period_gross, 0), c.decimal_scale)::text,
        'period_trader_cost', public.round_amount(COALESCE(tx.period_trader_cost, 0), c.decimal_scale)::text,
        'period_paid_out', public.round_amount(COALESCE(pay.period_paid, 0), c.decimal_scale)::text,
        'live_net_pending_payable', public.round_amount(COALESCE(b.live_payable, 0), c.decimal_scale)::text
      )
      ORDER BY c.sort_order, e.name
    ),
    '[]'::jsonb
  )
  INTO v_trader_rows
  FROM public.entities e
  JOIN public.currencies c ON c.code = e.currency_code
  LEFT JOIN tx_t tx ON tx.trader_id = e.id
  LEFT JOIN pay_t pay ON pay.entity_id = e.id
  LEFT JOIN bal_t b ON b.entity_id = e.id
  WHERE e.role = 'trader';

  -- Outstanding merchant payable totals by currency + USDT equivalent (using today's active/fallback FX)
  WITH mp AS (
    SELECT
      e.currency_code,
      c.decimal_scale,
      c.sort_order,
      COALESCE(SUM(lp.signed_amount), 0) AS total_payable,
      (SELECT r.rate_to_usdt FROM public.resolve_fx_rate(v_today, e.currency_code) r) AS fx_rate
    FROM public.entities e
    JOIN public.currencies c ON c.code = e.currency_code
    LEFT JOIN public.ledger_postings lp ON lp.entity_id = e.id AND lp.bucket = 'merchant_payable'
    WHERE e.role = 'merchant' AND c.is_active = true
    GROUP BY e.currency_code, c.decimal_scale, c.sort_order
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'currency_code', currency_code,
      'decimal_scale', decimal_scale,
      'amount', public.round_amount(total_payable, decimal_scale)::text
    ) ORDER BY sort_order), '[]'::jsonb),
    COALESCE(SUM(CASE WHEN fx_rate > 0 THEN public.round_amount(total_payable / fx_rate, 6) ELSE 0 END), 0)
  INTO v_payable_by_currency, v_total_pending_payable_usdt
  FROM mp;

  -- Active chargeback & penalty loss (period + currency breakdown + USDT equivalent)
  WITH cb AS (
    SELECT
      c.code AS currency_code,
      c.decimal_scale,
      c.sort_order,
      COALESCE(SUM(d.total_deduction) FILTER (
        WHERE d.dispute_type = 'chargeback'
          AND d.financial_applied = true
          AND (p_date_from IS NULL OR (d.created_at AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date >= p_date_from)
          AND (p_date_to IS NULL OR (d.created_at AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date <= p_date_to)
      ), 0) AS total_loss,
      (SELECT r.rate_to_usdt FROM public.resolve_fx_rate(v_today, c.code) r) AS fx_rate
    FROM public.currencies c
    LEFT JOIN public.disputes d ON d.currency_code = c.code
    WHERE c.is_active = true
    GROUP BY c.code, c.decimal_scale, c.sort_order
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'currency_code', currency_code,
      'decimal_scale', decimal_scale,
      'amount', public.round_amount(total_loss, decimal_scale)::text
    ) ORDER BY sort_order), '[]'::jsonb),
    COALESCE(SUM(CASE WHEN fx_rate > 0 THEN public.round_amount(total_loss / fx_rate, 6) ELSE 0 END), 0)
  INTO v_cb_by_currency, v_total_cb_loss_usdt
  FROM cb;

  -- Alerts
  SELECT COALESCE(jsonb_agg(jsonb_build_object('currency_code', c.code, 'today', v_today)), '[]'::jsonb)
  INTO v_missing_fx
  FROM public.currencies c
  WHERE c.is_active = true
    AND c.code <> 'USDT'
    AND NOT EXISTS (
      SELECT 1 FROM public.daily_fx_rates d
      WHERE d.currency_code = c.code AND d.rate_date = v_today
    );

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', a.id, 'name', a.name, 'currency_code', a.currency_code,
    'live_balance', a.live_balance::text, 'low_balance_threshold', a.low_balance_threshold::text
  ) ORDER BY a.currency_code, a.name), '[]'::jsonb)
  INTO v_low_banks
  FROM public.accounts a
  WHERE a.is_active = true AND a.live_balance <= a.low_balance_threshold;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', a.id, 'name', a.name, 'currency_code', a.currency_code,
    'live_balance', a.live_balance::text
  ) ORDER BY a.currency_code, a.name), '[]'::jsonb)
  INTO v_shortfall_banks
  FROM public.accounts a
  WHERE a.live_balance < 0;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', t.id, 'utr', t.utr, 'currency_code', t.currency_code,
    'gross_amount', t.gross_amount::text, 'merchant_name', m.name,
    'created_at', t.created_at, 'business_date', t.business_date
  ) ORDER BY t.created_at ASC), '[]'::jsonb)
  INTO v_stuck_pending
  FROM public.transactions t
  JOIN public.entities m ON m.id = t.merchant_id
  WHERE t.status = 'pending' AND t.created_at <= (now() - interval '24 hours');

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb)
  INTO v_latest_tx
  FROM (
    SELECT jsonb_build_object(
      'id', t.id,
      'occurred_at', t.occurred_at,
      'business_date', t.business_date,
      'utr', t.utr,
      'currency_code', t.currency_code,
      'gross_amount', t.gross_amount::text,
      'net_merchant_settlement', t.net_merchant_settlement::text,
      'usdt_net_profit', t.usdt_net_profit::text,
      'merchant_name', m.name,
      'trader_name', tr.name,
      'account_name', a.name,
      'status', t.status,
      'reconciliation_tag', t.reconciliation_tag,
      'fx_is_fallback', t.fx_is_fallback
    ) AS row_obj
    FROM public.transactions t
    JOIN public.entities m ON m.id = t.merchant_id
    JOIN public.entities tr ON tr.id = t.trader_id
    JOIN public.accounts a ON a.id = t.account_id
    WHERE t.status <> 'voided'
    ORDER BY t.occurred_at DESC, t.created_at DESC
    LIMIT 10
  ) sub;

  RETURN jsonb_build_object(
    'business_today', v_today,
    'period', jsonb_build_object('date_from', p_date_from, 'date_to', p_date_to),
    'kpis', jsonb_build_object(
      'gross_by_currency', v_gross_by_currency,
      'total_gross_usdt', public.round_amount(v_total_gross_usdt, 6)::text,
      'total_net_profit_usdt', public.round_amount(v_total_profit_usdt, 6)::text,
      'pending_payable_by_currency', v_payable_by_currency,
      'total_pending_payable_usdt', public.round_amount(v_total_pending_payable_usdt, 6)::text,
      'chargeback_loss_by_currency', v_cb_by_currency,
      'total_chargeback_loss_usdt', public.round_amount(v_total_cb_loss_usdt, 6)::text
    ),
    'currency_cards', v_currency_cards,
    'merchant_settlements', v_merchant_rows,
    'trader_settlements', v_trader_rows,
    'alerts', jsonb_build_object(
      'missing_today_fx', v_missing_fx,
      'low_balance_accounts', v_low_banks,
      'shortfall_accounts', v_shortfall_banks,
      'stuck_pending_24h', v_stuck_pending
    ),
    'latest_transactions', v_latest_tx
  );
END;
$$;

-- Admin ONLY: Entity Drilldown
CREATE OR REPLACE FUNCTION public.get_entity_drilldown(
  p_entity_id uuid,
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_ent public.entities;
  v_txs jsonb;
  v_payouts jsonb;
  v_disputes jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_ent FROM public.entities WHERE id = p_entity_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Entity not found';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', t.id, 'business_date', t.business_date, 'utr', t.utr, 'currency_code', t.currency_code,
    'gross_amount', t.gross_amount::text, 'merchant_fee', t.merchant_fee::text,
    'trader_cost', t.trader_cost::text, 'net_merchant_settlement', t.net_merchant_settlement::text,
    'local_net_profit', t.local_net_profit::text, 'usdt_net_profit', t.usdt_net_profit::text,
    'status', t.status
  ) ORDER BY t.occurred_at DESC), '[]'::jsonb)
  INTO v_txs
  FROM public.transactions t
  WHERE (t.merchant_id = p_entity_id OR t.trader_id = p_entity_id)
    AND (p_date_from IS NULL OR t.business_date >= p_date_from)
    AND (p_date_to IS NULL OR t.business_date <= p_date_to);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', p.id, 'business_date', p.business_date, 'paid_at', p.paid_at,
    'amount', p.amount::text, 'currency_code', p.currency_code,
    'account_name', a.name, 'reference', p.reference, 'notes', p.notes
  ) ORDER BY p.paid_at DESC), '[]'::jsonb)
  INTO v_payouts
  FROM public.payouts p
  JOIN public.accounts a ON a.id = p.account_id
  WHERE p.entity_id = p_entity_id
    AND (p_date_from IS NULL OR p.business_date >= p_date_from)
    AND (p_date_to IS NULL OR p.business_date <= p_date_to);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', d.id, 'dispute_type', d.dispute_type, 'original_utr', d.original_utr,
    'amount', d.amount::text, 'penalty_fee', d.penalty_fee::text,
    'total_deduction', d.total_deduction::text, 'status', d.status, 'created_at', d.created_at
  ) ORDER BY d.created_at DESC), '[]'::jsonb)
  INTO v_disputes
  FROM public.disputes d
  WHERE d.merchant_id = p_entity_id OR d.trader_id = p_entity_id;

  RETURN jsonb_build_object(
    'entity', to_jsonb(v_ent),
    'transactions', v_txs,
    'payouts', v_payouts,
    'disputes', v_disputes
  );
END;
$$;

-- Admin ONLY: Profit Analytics & Groupings (guaranteed consistent with Dashboard)
CREATE OR REPLACE FUNCTION public.get_profit_report(
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL,
  p_currency text DEFAULT '',
  p_merchant_id uuid DEFAULT NULL,
  p_trader_id uuid DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_curr text := NULLIF(btrim(COALESCE(p_currency, '')), '');
  v_rows jsonb;
  v_daily jsonb;
  v_monthly jsonb;
  v_currency_groups jsonb;
  v_merchant_groups jsonb;
  v_trader_groups jsonb;
  v_total_usdt_profit numeric := 0;
  v_total_count integer := 0;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Profit analytics is Admin-only' USING ERRCODE = '42501';
  END IF;

  WITH base AS (
    SELECT
      t.*,
      c.decimal_scale,
      c.sort_order,
      m.name AS merchant_name,
      tr.name AS trader_name
    FROM public.transactions t
    JOIN public.currencies c ON c.code = t.currency_code
    JOIN public.entities m ON m.id = t.merchant_id
    JOIN public.entities tr ON tr.id = t.trader_id
    WHERE t.status = 'cleared'
      AND (v_curr IS NULL OR t.currency_code = v_curr)
      AND (p_merchant_id IS NULL OR t.merchant_id = p_merchant_id)
      AND (p_trader_id IS NULL OR t.trader_id = p_trader_id)
      AND (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
  )
  SELECT
    COUNT(*)::integer,
    COALESCE(SUM(usdt_net_profit), 0),
    COALESCE(jsonb_agg(jsonb_build_object(
      'id', id,
      'business_date', business_date,
      'utr', utr,
      'currency_code', currency_code,
      'decimal_scale', decimal_scale,
      'merchant_id', merchant_id,
      'merchant_name', merchant_name,
      'trader_id', trader_id,
      'trader_name', trader_name,
      'gross_amount', gross_amount::text,
      'merchant_pct', merchant_pct::text,
      'merchant_flat_fee', merchant_flat_fee::text,
      'trader_pct', trader_pct::text,
      'trader_flat_fee', trader_flat_fee::text,
      'effective_spread_pct', effective_spread_pct::text,
      'local_net_profit', local_net_profit::text,
      'applied_fx_rate', applied_fx_rate::text,
      'fx_is_fallback', fx_is_fallback,
      'fx_is_manual_override', fx_is_manual_override,
      'usdt_net_profit', usdt_net_profit::text
    ) ORDER BY business_date DESC, occurred_at DESC), '[]'::jsonb)
  INTO v_total_count, v_total_usdt_profit, v_rows
  FROM base;

  -- Daily grouping (per date + currency so unrelated currencies are never summed locally)
  SELECT COALESCE(jsonb_agg(sub ORDER BY business_date DESC, sort_order), '[]'::jsonb)
  INTO v_daily
  FROM (
    SELECT
      t.business_date,
      c.sort_order,
      jsonb_build_object(
        'group_key', t.business_date::text || ' · ' || t.currency_code,
        'business_date', t.business_date,
        'currency_code', t.currency_code,
        'decimal_scale', c.decimal_scale,
        'tx_count', COUNT(*)::integer,
        'gross_amount', public.round_amount(SUM(t.gross_amount), c.decimal_scale)::text,
        'local_net_profit', public.round_amount(SUM(t.local_net_profit), c.decimal_scale)::text,
        'usdt_net_profit', public.round_amount(SUM(t.usdt_net_profit), 6)::text
      ) AS sub
    FROM public.transactions t
    JOIN public.currencies c ON c.code = t.currency_code
    WHERE t.status = 'cleared'
      AND (v_curr IS NULL OR t.currency_code = v_curr)
      AND (p_merchant_id IS NULL OR t.merchant_id = p_merchant_id)
      AND (p_trader_id IS NULL OR t.trader_id = p_trader_id)
      AND (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    GROUP BY t.business_date, t.currency_code, c.decimal_scale, c.sort_order
  ) s;

  -- Monthly grouping
  SELECT COALESCE(jsonb_agg(sub ORDER BY month_key DESC, sort_order), '[]'::jsonb)
  INTO v_monthly
  FROM (
    SELECT
      to_char(t.business_date, 'YYYY-MM') AS month_key,
      c.sort_order,
      jsonb_build_object(
        'group_key', to_char(t.business_date, 'YYYY-MM') || ' · ' || t.currency_code,
        'month_key', to_char(t.business_date, 'YYYY-MM'),
        'currency_code', t.currency_code,
        'decimal_scale', c.decimal_scale,
        'tx_count', COUNT(*)::integer,
        'gross_amount', public.round_amount(SUM(t.gross_amount), c.decimal_scale)::text,
        'local_net_profit', public.round_amount(SUM(t.local_net_profit), c.decimal_scale)::text,
        'usdt_net_profit', public.round_amount(SUM(t.usdt_net_profit), 6)::text
      ) AS sub
    FROM public.transactions t
    JOIN public.currencies c ON c.code = t.currency_code
    WHERE t.status = 'cleared'
      AND (v_curr IS NULL OR t.currency_code = v_curr)
      AND (p_merchant_id IS NULL OR t.merchant_id = p_merchant_id)
      AND (p_trader_id IS NULL OR t.trader_id = p_trader_id)
      AND (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    GROUP BY to_char(t.business_date, 'YYYY-MM'), t.currency_code, c.decimal_scale, c.sort_order
  ) s;

  -- Currency-wise grouping
  SELECT COALESCE(jsonb_agg(sub ORDER BY sort_order), '[]'::jsonb)
  INTO v_currency_groups
  FROM (
    SELECT
      c.sort_order,
      jsonb_build_object(
        'group_key', t.currency_code,
        'currency_code', t.currency_code,
        'decimal_scale', c.decimal_scale,
        'tx_count', COUNT(*)::integer,
        'gross_amount', public.round_amount(SUM(t.gross_amount), c.decimal_scale)::text,
        'merchant_fee', public.round_amount(SUM(t.merchant_fee), c.decimal_scale)::text,
        'trader_cost', public.round_amount(SUM(t.trader_cost), c.decimal_scale)::text,
        'local_net_profit', public.round_amount(SUM(t.local_net_profit), c.decimal_scale)::text,
        'usdt_net_profit', public.round_amount(SUM(t.usdt_net_profit), 6)::text
      ) AS sub
    FROM public.transactions t
    JOIN public.currencies c ON c.code = t.currency_code
    WHERE t.status = 'cleared'
      AND (v_curr IS NULL OR t.currency_code = v_curr)
      AND (p_merchant_id IS NULL OR t.merchant_id = p_merchant_id)
      AND (p_trader_id IS NULL OR t.trader_id = p_trader_id)
      AND (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    GROUP BY t.currency_code, c.decimal_scale, c.sort_order
  ) s;

  -- Merchant-wise grouping
  SELECT COALESCE(jsonb_agg(sub ORDER BY usdt_num DESC), '[]'::jsonb)
  INTO v_merchant_groups
  FROM (
    SELECT
      SUM(t.usdt_net_profit) AS usdt_num,
      jsonb_build_object(
        'entity_id', m.id,
        'group_key', m.name || ' (' || t.currency_code || ')',
        'entity_name', m.name,
        'currency_code', t.currency_code,
        'decimal_scale', c.decimal_scale,
        'tx_count', COUNT(*)::integer,
        'gross_amount', public.round_amount(SUM(t.gross_amount), c.decimal_scale)::text,
        'local_net_profit', public.round_amount(SUM(t.local_net_profit), c.decimal_scale)::text,
        'usdt_net_profit', public.round_amount(SUM(t.usdt_net_profit), 6)::text
      ) AS sub
    FROM public.transactions t
    JOIN public.entities m ON m.id = t.merchant_id
    JOIN public.currencies c ON c.code = t.currency_code
    WHERE t.status = 'cleared'
      AND (v_curr IS NULL OR t.currency_code = v_curr)
      AND (p_merchant_id IS NULL OR t.merchant_id = p_merchant_id)
      AND (p_trader_id IS NULL OR t.trader_id = p_trader_id)
      AND (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    GROUP BY m.id, m.name, t.currency_code, c.decimal_scale
  ) s;

  -- Trader-wise grouping
  SELECT COALESCE(jsonb_agg(sub ORDER BY usdt_num DESC), '[]'::jsonb)
  INTO v_trader_groups
  FROM (
    SELECT
      SUM(t.usdt_net_profit) AS usdt_num,
      jsonb_build_object(
        'entity_id', tr.id,
        'group_key', tr.name || ' (' || t.currency_code || ')',
        'entity_name', tr.name,
        'currency_code', t.currency_code,
        'decimal_scale', c.decimal_scale,
        'tx_count', COUNT(*)::integer,
        'gross_amount', public.round_amount(SUM(t.gross_amount), c.decimal_scale)::text,
        'local_net_profit', public.round_amount(SUM(t.local_net_profit), c.decimal_scale)::text,
        'usdt_net_profit', public.round_amount(SUM(t.usdt_net_profit), 6)::text
      ) AS sub
    FROM public.transactions t
    JOIN public.entities tr ON tr.id = t.trader_id
    JOIN public.currencies c ON c.code = t.currency_code
    WHERE t.status = 'cleared'
      AND (v_curr IS NULL OR t.currency_code = v_curr)
      AND (p_merchant_id IS NULL OR t.merchant_id = p_merchant_id)
      AND (p_trader_id IS NULL OR t.trader_id = p_trader_id)
      AND (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    GROUP BY tr.id, tr.name, t.currency_code, c.decimal_scale
  ) s;

  RETURN jsonb_build_object(
    'total_transactions', COALESCE(v_total_count, 0),
    'total_usdt_profit', public.round_amount(v_total_usdt_profit, 6)::text,
    'rows', v_rows,
    'groupings', jsonb_build_object(
      'daily', v_daily,
      'monthly', v_monthly,
      'currency', v_currency_groups,
      'merchant', v_merchant_groups,
      'trader', v_trader_groups
    )
  );
END;
$$;

-- Admin or Staff: Disputes List, Deadlines & Chargeback Risk Ratios
CREATE OR REPLACE FUNCTION public.get_disputes_and_ratios(
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL,
  p_dispute_type text DEFAULT '',
  p_status text DEFAULT '',
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_tz text;
  v_today date;
  v_dtype text := NULLIF(btrim(COALESCE(p_dispute_type, '')), '');
  v_dstat text := NULLIF(btrim(COALESCE(p_status, '')), '');
  v_disputes jsonb;
  v_ratios jsonb;
  v_overdue integer := 0;
  v_upcoming integer := 0;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  SELECT business_timezone INTO v_tz FROM public.app_settings WHERE id = 1;
  v_today := (now() AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', d.id,
    'transaction_id', d.transaction_id,
    'dispute_type', d.dispute_type,
    'original_utr', d.original_utr,
    'merchant_id', d.merchant_id,
    'merchant_name', m.name,
    'trader_id', d.trader_id,
    'trader_name', tr.name,
    'account_id', d.account_id,
    'account_name', a.name,
    'currency_code', d.currency_code,
    'amount', d.amount::text,
    'penalty_fee', d.penalty_fee::text,
    'total_deduction', d.total_deduction::text,
    'proof_file_id', d.proof_file_id,
    'proof_can_view', (d.proof_file_id IS NOT NULL AND (v_actor.role = 'admin' OR fo.uploaded_by = v_actor.id)),
    'response_deadline', d.response_deadline,
    'notes', d.notes,
    'status', d.status,
    'financial_applied', d.financial_applied,
    'reversed_at', d.reversed_at,
    'created_at', d.created_at
  ) ORDER BY d.created_at DESC), '[]'::jsonb)
  INTO v_disputes
  FROM public.disputes d
  JOIN public.entities m ON m.id = d.merchant_id
  JOIN public.entities tr ON tr.id = d.trader_id
  JOIN public.accounts a ON a.id = d.account_id
  LEFT JOIN public.file_objects fo ON fo.id = d.proof_file_id
  WHERE (v_dtype IS NULL OR d.dispute_type = v_dtype)
    AND (v_dstat IS NULL OR d.status = v_dstat);

  SELECT
    COUNT(*) FILTER (WHERE status IN ('open', 'deducted_from_merchant') AND response_deadline IS NOT NULL AND response_deadline < v_today)::integer,
    COUNT(*) FILTER (WHERE status IN ('open', 'deducted_from_merchant') AND response_deadline IS NOT NULL AND response_deadline >= v_today AND response_deadline <= v_today + 3)::integer
  INTO v_overdue, v_upcoming
  FROM public.disputes;

  -- Risk Ratio: distinct originally cleared, non-void transactions with a non-reversed chargeback
  -- divided by all originally cleared, non-void transactions in same original-date cohort * 100.
  -- Customer refunds excluded from numerator. Each UTR counted once.
  WITH cohort AS (
    SELECT
      t.id,
      t.merchant_id,
      t.trader_id,
      EXISTS (
        SELECT 1 FROM public.disputes d
        WHERE d.transaction_id = t.id
          AND d.dispute_type = 'chargeback'
          AND d.status <> 'won_reversed'
      ) AS has_active_cb
    FROM public.transactions t
    WHERE t.status <> 'voided'
      AND t.originally_cleared_at IS NOT NULL
      AND (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
  ),
  merchant_stats AS (
    SELECT
      e.id AS entity_id,
      e.name AS entity_name,
      'merchant'::text AS role,
      e.currency_code,
      COUNT(c.id) FILTER (WHERE c.has_active_cb)::integer AS cb_count,
      COUNT(c.id)::integer AS eligible_count
    FROM public.entities e
    LEFT JOIN cohort c ON c.merchant_id = e.id
    WHERE e.role = 'merchant'
    GROUP BY e.id, e.name, e.currency_code
  ),
  trader_stats AS (
    SELECT
      e.id AS entity_id,
      e.name AS entity_name,
      'trader'::text AS role,
      e.currency_code,
      COUNT(c.id) FILTER (WHERE c.has_active_cb)::integer AS cb_count,
      COUNT(c.id)::integer AS eligible_count
    FROM public.entities e
    LEFT JOIN cohort c ON c.trader_id = e.id
    WHERE e.role = 'trader'
    GROUP BY e.id, e.name, e.currency_code
  ),
  combined AS (
    SELECT * FROM merchant_stats
    UNION ALL
    SELECT * FROM trader_stats
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'entity_id', entity_id,
    'entity_name', entity_name,
    'role', role,
    'currency_code', currency_code,
    'chargeback_count', cb_count,
    'eligible_count', eligible_count,
    'ratio_pct', CASE WHEN eligible_count = 0 THEN NULL ELSE public.round_amount((cb_count::numeric * 100.0) / eligible_count::numeric, 2)::text END
  ) ORDER BY role, currency_code, entity_name), '[]'::jsonb)
  INTO v_ratios
  FROM combined;

  RETURN jsonb_build_object(
    'business_today', v_today,
    'disputes', v_disputes,
    'deadlines', jsonb_build_object('overdue_count', COALESCE(v_overdue, 0), 'upcoming_count', COALESCE(v_upcoming, 0)),
    'risk_ratios', v_ratios
  );
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.get_transactions_page(text, date, date, text, text, text, integer, integer, uuid),
  public.get_dashboard_summary(date, date, uuid),
  public.get_entity_drilldown(uuid, date, date, uuid),
  public.get_profit_report(date, date, text, uuid, uuid, uuid),
  public.get_disputes_and_ratios(date, date, text, text, uuid)
TO authenticated;
