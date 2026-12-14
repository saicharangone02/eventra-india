export const INR_TO_PAISE = 100;
export const BPS_DENOMINATOR = 10000n;

export function toPaise(amountInr) {
  const numeric = Number(amountInr);
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.round((numeric + Number.EPSILON) * INR_TO_PAISE);
}

export function fromPaise(paise) {
  const integer = Math.round(Number(paise) || 0);
  return Number((integer / INR_TO_PAISE).toFixed(2));
}

export function percentToBps(percent) {
  const numeric = Number(percent);
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.round((numeric + Number.EPSILON) * 100);
}

/**
 * Exact BigInt HALF_UP basis-point multiplication with zero IEEE-754 float error.
 * Rounding rule: half-up at 0.5 paisa (>= 5000 / 10000 rounds up).
 */
export function applyBpsHalfUp(amountPaise, bps) {
  const cleanAmount = BigInt(Math.max(0, Math.round(Number(amountPaise) || 0)));
  const cleanBps = BigInt(Math.max(0, Math.round(Number(bps) || 0)));
  if (cleanAmount === 0n || cleanBps === 0n) return 0;
  const result = (cleanAmount * cleanBps + 5000n) / BPS_DENOMINATOR;
  return Number(result);
}

export function divideAndRoundHalfUp(numerator, denominator) {
  const num = BigInt(Math.max(0, Math.round(Number(numerator) || 0)));
  const den = BigInt(Math.max(1, Math.round(Number(denominator) || 1)));
  return Number((num + den / 2n) / den);
}

/**
 * Resolves commission priority strictly:
 * 1) Vendor-specific override
 * 2) Event-specific override
 * 3) Platform default rule / PlatformConfig fallback
 */
export function resolveCommissionRulePriority({ vendorRule = null, eventRule = null, platformRule = null, platformConfig = null } = {}) {
  const chosen =
    (vendorRule && vendorRule.isActive !== false ? vendorRule : null) ||
    (eventRule && eventRule.isActive !== false ? eventRule : null) ||
    (platformRule && platformRule.isActive !== false ? platformRule : null);

  if (chosen) {
    const commissionType = chosen.commissionType === 'fixed' ? 'fixed' : 'percentage';
    const percentageRate = Number(chosen.percentageRate ?? 0);
    const percentageBps =
      chosen.percentageBps !== undefined && chosen.percentageBps !== null
        ? Math.max(0, Math.round(Number(chosen.percentageBps)))
        : percentToBps(percentageRate);
    const fixedAmountPaise = Math.max(0, Math.round(Number(chosen.fixedAmountPaise) || 0));

    return {
      ruleId: chosen._id || null,
      scope: chosen.scope || (chosen.vendor ? 'vendor' : chosen.event ? 'event' : 'platform_default'),
      commissionType,
      percentageRate: commissionType === 'percentage' ? percentageBps / 100 : 0,
      percentageBps: commissionType === 'percentage' ? percentageBps : 0,
      fixedAmountPaise: commissionType === 'fixed' ? fixedAmountPaise : 0
    };
  }

  const defaultType = platformConfig?.vendorCommissionType === 'fixed' ? 'fixed' : 'percentage';
  const defaultRate = Number(platformConfig?.vendorFacilitationFeePercent ?? 4);
  const defaultFixedPaise = Math.max(0, Math.round(Number(platformConfig?.vendorFixedCommissionPaise) || 0));

  return {
    ruleId: null,
    scope: 'platform_default',
    commissionType: defaultType,
    percentageRate: defaultType === 'percentage' ? defaultRate : 0,
    percentageBps: defaultType === 'percentage' ? percentToBps(defaultRate) : 0,
    fixedAmountPaise: defaultType === 'fixed' ? defaultFixedPaise : 0
  };
}

/**
 * Computes exact minor-unit (paise) transaction allocation where:
 * grossAmountPaise === commissionAmountPaise + gatewayFeePaise + vendorNetAmountPaise
 */
export function computeVendorTransactionBreakdown({
  grossAmountPaise,
  rule,
  gatewayFeePercent = 2,
  taxRatePercent = 18
}) {
  const gross = Math.max(0, Math.round(Number(grossAmountPaise) || 0));
  const gatewayFeeBps = percentToBps(gatewayFeePercent);
  const taxRateBps = percentToBps(taxRatePercent);

  const rawGatewayFee = applyBpsHalfUp(gross, gatewayFeeBps);
  const gatewayFeePaise = Math.min(gross, rawGatewayFee);

  const maxCommissionCap = Math.max(0, gross - gatewayFeePaise);
  const rawCommission =
    rule?.commissionType === 'fixed'
      ? Math.max(0, Math.round(Number(rule.fixedAmountPaise) || 0))
      : applyBpsHalfUp(gross, rule?.percentageBps ?? percentToBps(rule?.percentageRate ?? 4));
  const commissionAmountPaise = Math.min(maxCommissionCap, rawCommission);

  const vendorNetAmountPaise = Math.max(0, gross - commissionAmountPaise - gatewayFeePaise);
  const taxAmountPaise = applyBpsHalfUp(commissionAmountPaise, taxRateBps);

  return {
    grossAmountPaise: gross,
    commissionAmountPaise,
    gatewayFeePaise,
    vendorNetAmountPaise,
    taxAmountPaise,
    commissionSnapshot: {
      ruleId: rule?.ruleId || null,
      scope: rule?.scope || 'platform_default',
      commissionType: rule?.commissionType || 'percentage',
      percentageRate: Number(rule?.percentageRate ?? 0),
      percentageBps: Math.round(Number(rule?.percentageBps ?? 0)),
      fixedAmountPaise: Math.round(Number(rule?.fixedAmountPaise ?? 0)),
      gatewayFeeBps,
      taxRateBps,
      roundingMode: 'HALF_UP',
      appliedAt: new Date()
    }
  };
}

/**
 * Computes proportional refund reversal so repeated partial refunds sum to 100% of original split
 * with zero 1-paisa drift.
 */
export function computeProportionalRefundSplit({ transaction, refundAmountPaise }) {
  const gross = Math.max(0, Math.round(Number(transaction.grossAmountPaise) || 0));
  const alreadyRefunded = Math.max(0, Math.round(Number(transaction.refundedAmountPaise) || 0));
  const remainingGross = Math.max(0, gross - alreadyRefunded);

  const requested = Math.max(0, Math.round(Number(refundAmountPaise) || 0));
  if (requested <= 0 || requested > remainingGross) {
    throw new Error(`Refund amount (${requested} paise) must be between 1 and ${remainingGross} paise.`);
  }

  const remainingCommission = Math.max(
    0,
    Math.round(Number(transaction.commissionAmountPaise) || 0) - Math.round(Number(transaction.reversedCommissionPaise) || 0)
  );
  const remainingGatewayFee = Math.max(
    0,
    Math.round(Number(transaction.gatewayFeePaise) || 0) - Math.round(Number(transaction.reversedGatewayFeePaise) || 0)
  );

  const isFinalOrFull = requested === remainingGross;
  const commissionReversedPaise = isFinalOrFull
    ? remainingCommission
    : Math.min(remainingCommission, divideAndRoundHalfUp(requested * remainingCommission, remainingGross));

  const gatewayFeeAdjustedPaise = isFinalOrFull
    ? remainingGatewayFee
    : Math.min(remainingGatewayFee, divideAndRoundHalfUp(requested * remainingGatewayFee, remainingGross));

  const vendorNetReversalPaise = Math.max(0, requested - commissionReversedPaise - gatewayFeeAdjustedPaise);

  return {
    refundType: requested === gross && alreadyRefunded === 0 ? 'full' : 'partial',
    refundAmountPaise: requested,
    commissionReversedPaise,
    gatewayFeeAdjustedPaise,
    vendorNetReversalPaise,
    newCumulativeRefundedPaise: alreadyRefunded + requested,
    isFullyRefunded: alreadyRefunded + requested >= gross
  };
}

export function sanitizeCardMeta(raw = {}) {
  const digits = String(raw.cardLast4 || '').replace(/\D/g, '').slice(-4);
  const brand = String(raw.cardBrand || '').replace(/[^a-zA-Z0-9 _-]/g, '').trim().slice(0, 24);
  return {
    cardLast4: digits,
    cardBrand: brand
  };
}

export function computeNetLedgerBalances(entries = []) {
  const totals = {
    PLATFORM_CLEARING: { debit: 0, credit: 0 },
    VENDOR_AVAILABLE: { debit: 0, credit: 0 },
    VENDOR_PENDING_PAYOUT: { debit: 0, credit: 0 },
    VENDOR_PAID_OUT: { debit: 0, credit: 0 },
    VENDOR_RECOVERABLE: { debit: 0, credit: 0 },
    PLATFORM_COMMISSION: { debit: 0, credit: 0 },
    GATEWAY_CHARGES: { debit: 0, credit: 0 },
    REFUND_LIABILITY: { debit: 0, credit: 0 }
  };

  for (const e of entries) {
    const bucket = totals[e.account];
    if (!bucket) continue;
    const amt = Math.max(0, Math.round(Number(e.amountPaise) || 0));
    if (e.direction === 'DEBIT') bucket.debit += amt;
    else if (e.direction === 'CREDIT') bucket.credit += amt;
  }

  const availableRawPaise = Math.max(0, totals.VENDOR_AVAILABLE.credit - totals.VENDOR_AVAILABLE.debit);
  const recoverableDebtPaise = Math.max(0, totals.VENDOR_RECOVERABLE.debit - totals.VENDOR_RECOVERABLE.credit);
  const netWithdrawablePaise = Math.max(0, availableRawPaise - recoverableDebtPaise);
  const pendingSettlementPaise = Math.max(0, totals.VENDOR_PENDING_PAYOUT.credit - totals.VENDOR_PENDING_PAYOUT.debit);
  const completedPayoutPaise = Math.max(0, totals.VENDOR_PAID_OUT.credit - totals.VENDOR_PAID_OUT.debit);
  const commissionDeductedPaise = Math.max(0, totals.PLATFORM_COMMISSION.credit - totals.PLATFORM_COMMISSION.debit);
  const gatewayChargesPaise = Math.max(0, totals.GATEWAY_CHARGES.credit - totals.GATEWAY_CHARGES.debit);
  const refundedPaise = Math.max(0, totals.REFUND_LIABILITY.credit - totals.REFUND_LIABILITY.debit);
  const grossSalesPaise = totals.PLATFORM_CLEARING.debit;
  const netEarningsPaise = Math.max(0, grossSalesPaise - commissionDeductedPaise - gatewayChargesPaise - refundedPaise + (
    entries
      .filter((e) => e.entryType === 'COMMISSION_REVERSAL' || e.entryType === 'GATEWAY_FEE_ADJUSTMENT')
      .reduce((s, e) => s + (Number(e.amountPaise) || 0), 0)
  ));

  return {
    grossSalesPaise,
    commissionDeductedPaise,
    gatewayChargesPaise,
    refundedPaise,
    availableBalancePaise: netWithdrawablePaise,
    availableBeforeRecoveryPaise: availableRawPaise,
    pendingSettlementPaise,
    completedPayoutPaise,
    recoverableDebtPaise,
    netEarningsPaise: Math.max(0, availableRawPaise + pendingSettlementPaise + completedPayoutPaise - recoverableDebtPaise)
  };
}
