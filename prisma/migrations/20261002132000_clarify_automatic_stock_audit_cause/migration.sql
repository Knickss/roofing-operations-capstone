-- Phase 8: accept the accurate automatic stock-clearing label, retaining earlier Phase 8 payload compatibility.
-- Supplier stock preserved by import can be cleared by editing without a fulfillment-mode transition.
-- Function replacement preserves ownership/ACLs, history, protections and grants; no table/data rewrite.

CREATE OR REPLACE FUNCTION public.roofing_validate_audit_event(p_event JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  definition JSONB := public.roofing_audit_contract()->'actions'->(p_event->>'action');
  actor JSONB := p_event->'actor';
  target JSONB := p_event->'target';
  stock JSONB;
  reason TEXT;
  expected_label TEXT;
  delta DOUBLE PRECISION;
BEGIN
  IF jsonb_typeof(p_event) IS DISTINCT FROM 'object' OR definition IS NULL THEN
    RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.roofing_validate_audit_value(p_event - 'details', public.roofing_audit_contract()->'envelope');
  PERFORM public.roofing_validate_audit_value(p_event->'details', definition->'details');
  IF octet_length((p_event->'details')::text) > 16384
    OR target->>'type' IS DISTINCT FROM definition->>'targetType'
    OR (target->>'type' IN ('MATERIAL', 'CATALOG') AND (target->>'id' IS NULL OR target->>'name' IS NULL)) THEN
    RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
  END IF;

  IF actor->>'type' = 'USER' THEN
    IF actor->>'id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR actor->>'role' IS NULL THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF actor->>'type' = 'UNAUTHENTICATED' THEN
    IF actor->>'id' <> 'unauthenticated' OR actor->>'name' IS NOT NULL OR actor->>'role' IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    IF actor->>'id' !~ '^system:[a-z0-9][a-z0-9:_-]*$' OR actor->>'name' IS NULL OR actor->>'role' IS NOT NULL THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF target->>'accountUserId' IS NOT NULL AND (
    target->>'type' <> 'ACCOUNT' OR lower(target->>'id') IS DISTINCT FROM lower(target->>'accountUserId')
    OR lower(p_event->'subject'->>'id') IS DISTINCT FROM lower(target->>'accountUserId')) THEN
    RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
  END IF;

  stock := CASE WHEN p_event->>'action' = 'STOCK_ADJUSTED' THEN p_event->'details'
    WHEN p_event->>'action' = 'MATERIAL_UPDATED' THEN p_event->'details'->'stockChange' END;
  IF stock IS NOT NULL THEN
    reason := stock->>'reasonCode';
    delta := (stock->>'quantityDelta')::double precision;
    IF delta = 0 OR delta <> (stock->>'newQuantity')::double precision - (stock->>'oldQuantity')::double precision THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
    IF reason = 'FULFILLMENT_CHANGED' THEN
      IF p_event->>'action' <> 'MATERIAL_UPDATED' OR p_event->'details'->'after'->>'fulfillmentMode' <> 'MADE_TO_ORDER'
        OR (stock->>'newQuantity')::double precision <> 0 OR stock ? 'otherReason'
        OR stock->>'reasonLabel' NOT IN ('Fulfillment changed to order from supplier', 'Stock cleared for supplier-order fulfillment') THEN
        RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      expected_label := CASE reason
        WHEN 'STOCK_RECEIVED' THEN 'Stock received' WHEN 'CUSTOMER_RETURN' THEN 'Customer return/restock'
        WHEN 'DAMAGED' THEN 'Damaged stock' WHEN 'THEFT' THEN 'Theft' WHEN 'MISSING' THEN 'Missing/lost stock'
        WHEN 'WASTE' THEN 'Waste/offcuts' WHEN 'INTERNAL_USE' THEN 'Internal use' WHEN 'SUPPLIER_RETURN' THEN 'Returned to supplier'
        WHEN 'SAMPLES' THEN 'Samples/testing' WHEN 'RECOUNT' THEN 'Recount correction' WHEN 'OTHER' THEN 'Other' END;
      IF expected_label IS NULL OR stock->>'reasonLabel' IS DISTINCT FROM expected_label
        OR (reason IN ('STOCK_RECEIVED', 'CUSTOMER_RETURN') AND delta < 0)
        OR (reason IN ('DAMAGED', 'THEFT', 'MISSING', 'WASTE', 'INTERNAL_USE', 'SUPPLIER_RETURN', 'SAMPLES') AND delta > 0)
        OR (reason <> 'OTHER' AND stock ? 'otherReason')
        OR (reason = 'OTHER' AND (stock->>'otherReason' IS NULL
          OR stock->>'otherReason' IS DISTINCT FROM btrim(stock->>'otherReason', ' ' || U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'))) THEN
        RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    IF p_event->>'action' = 'MATERIAL_UPDATED' AND (
      (stock->>'oldQuantity')::double precision <> (p_event->'details'->'before'->>'stockQuantity')::double precision
      OR (stock->>'newQuantity')::double precision <> (p_event->'details'->'after'->>'stockQuantity')::double precision
      OR stock->>'unitType' IS DISTINCT FROM p_event->'details'->'before'->>'unitType') THEN
      RAISE EXCEPTION 'Invalid audit event payload.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
END;
$$;

