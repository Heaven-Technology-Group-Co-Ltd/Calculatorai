-- Apply before enabling recurring Checkout. No existing entitlement is migrated.
CREATE TABLE public.stripe_billing_customers (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  customer_id TEXT UNIQUE NOT NULL,
  checkout_plan TEXT CHECK (checkout_plan IN ('monthly', 'yearly', 'lifetime')),
  checkout_until BIGINT
);
CREATE TABLE public.stripe_paid_periods (
  invoice_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES public.stripe_billing_customers(customer_id) ON DELETE CASCADE,
  plan TEXT NOT NULL CHECK (plan IN ('monthly', 'yearly')),
  starts_at TIMESTAMPTZ NOT NULL,
  paid_until TIMESTAMPTZ NOT NULL CHECK (paid_until > starts_at)
);
CREATE INDEX stripe_paid_customer_end_idx ON public.stripe_paid_periods (customer_id, paid_until DESC);
CREATE TABLE public.stripe_refunded_invoices (invoice_id TEXT PRIMARY KEY);

ALTER TABLE public.stripe_billing_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_paid_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_refunded_invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_billing_customers, public.stripe_paid_periods, public.stripe_refunded_invoices FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.stripe_billing_customers TO service_role;
GRANT SELECT, INSERT ON public.stripe_paid_periods, public.stripe_refunded_invoices TO service_role;

CREATE FUNCTION public.reserve_stripe_checkout(p_user_id UUID, p_plan TEXT)
RETURNS TABLE (checkout_plan TEXT, checkout_until BIGINT)
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$
  UPDATE public.stripe_billing_customers AS c
  SET checkout_plan = CASE WHEN c.checkout_until > EXTRACT(EPOCH FROM statement_timestamp())
                           THEN c.checkout_plan ELSE p_plan END,
      checkout_until = CASE WHEN c.checkout_until > EXTRACT(EPOCH FROM statement_timestamp())
                            THEN c.checkout_until ELSE FLOOR(EXTRACT(EPOCH FROM statement_timestamp()))::BIGINT + 3600 END
  WHERE c.user_id = p_user_id
  RETURNING c.checkout_plan, c.checkout_until;
$$;
CREATE FUNCTION public.read_stripe_billing(p_user_id UUID)
RETURNS TABLE (customer_id TEXT, active_plan TEXT)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT c.customer_id, (
    SELECT p.plan
    FROM public.stripe_paid_periods p
    WHERE p.customer_id = c.customer_id
      AND p.starts_at <= statement_timestamp() AND p.paid_until > statement_timestamp()
      AND NOT EXISTS (SELECT 1 FROM public.stripe_refunded_invoices r WHERE r.invoice_id = p.invoice_id)
    ORDER BY CASE p.plan WHEN 'yearly' THEN 0 ELSE 1 END, p.paid_until DESC
    LIMIT 1
  )
  FROM public.stripe_billing_customers c WHERE c.user_id = p_user_id;
$$;
REVOKE ALL ON FUNCTION public.reserve_stripe_checkout(UUID, TEXT), public.read_stripe_billing(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_stripe_checkout(UUID, TEXT), public.read_stripe_billing(UUID) TO service_role;

-- Atomically record entitlement and dashboard revenue; duplicate events are no-ops.
CREATE FUNCTION public.record_stripe_paid_period(
  p_invoice_id TEXT, p_customer_id TEXT, p_plan TEXT,
  p_starts_at TIMESTAMPTZ, p_paid_until TIMESTAMPTZ, p_amount_cents INTEGER
) RETURNS VOID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_invoice_id, 0));
  INSERT INTO public.stripe_paid_periods(invoice_id, customer_id, plan, starts_at, paid_until)
    VALUES (p_invoice_id, p_customer_id, p_plan, p_starts_at, p_paid_until)
    ON CONFLICT (invoice_id) DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;

  INSERT INTO public.payments (user_id, stripe_session_id, amount_cents, currency, status, product_name, metadata)
  SELECT c.user_id, p_invoice_id, p_amount_cents, 'usd',
    CASE WHEN EXISTS (SELECT 1 FROM public.stripe_refunded_invoices WHERE invoice_id = p_invoice_id)
         THEN 'refunded' ELSE 'succeeded' END,
    CASE p_plan WHEN 'monthly' THEN 'Monthly Pro' ELSE 'Yearly Premium' END,
    jsonb_build_object('plan', p_plan, 'source', 'stripe_subscription_invoice')
  FROM public.stripe_billing_customers c WHERE c.customer_id = p_customer_id;
END;
$$;

CREATE FUNCTION public.record_stripe_invoice_refund(p_invoice_id TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_invoice_id, 0));
  INSERT INTO public.stripe_refunded_invoices(invoice_id) VALUES (p_invoice_id) ON CONFLICT DO NOTHING;
  UPDATE public.payments SET status = 'refunded', updated_at = statement_timestamp()
    WHERE stripe_session_id = p_invoice_id AND metadata->>'source' = 'stripe_subscription_invoice';
END;
$$;

REVOKE ALL ON FUNCTION public.record_stripe_paid_period(TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER),
  public.record_stripe_invoice_refund(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_stripe_paid_period(TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER),
  public.record_stripe_invoice_refund(TEXT) TO service_role;
