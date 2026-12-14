import crypto from 'crypto';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Event } from '../models/Event.js';
import { PlatformConfig, getSingletonConfig } from '../models/PlatformConfig.js';
import { CommissionRule } from '../models/CommissionRule.js';
import { VendorPaymentProfile } from '../models/VendorPaymentProfile.js';
import { VendorTransaction } from '../models/VendorTransaction.js';
import { LedgerEntry } from '../models/LedgerEntry.js';
import { VendorPayout } from '../models/VendorPayout.js';
import { VendorRefund } from '../models/VendorRefund.js';
import { AuditLog } from '../models/AuditLog.js';
import { Notification } from '../models/Notification.js';
import { env } from '../config/env.js';
import { ROLES } from '../constants/roles.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { createSafeSearchRegex, safeEqualStrings } from '../utils/security.js';
import { toPaise, fromPaise, percentToBps } from '../utils/vendorFinance.js';
import {
  ensureVendorPaymentProfile,
  resolveEffectiveCommissionRule,
  computeVendorBalancesFromLedger,
  createVendorOrderPayment,
  captureVendorTransaction,
  failOrCancelVendorTransaction,
  requestVendorPayout,
  processVendorPayoutDecision,
  processVendorRefund,
  verifyVendorOrderToken
} from '../services/vendorFinanceService.js';

function csvSafeCell(val) {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function buildDateFilter(from, to, field = 'createdAt') {
  if (!from && !to) return null;
  const range = {};
  if (from) {
    const f = new Date(from);
    if (!Number.isNaN(f.getTime())) range.$gte = f;
  }
  if (to) {
    const t = new Date(to);
    if (!Number.isNaN(t.getTime())) {
      t.setHours(23, 59, 59, 999);
      range.$lte = t;
    }
  }
  return Object.keys(range).length ? { [field]: range } : null;
}

function formatTransactionRow(tx) {
  return {
    _id: tx._id,
    transactionId: tx.transactionId,
    gatewayProvider: tx.gatewayProvider,
    gatewayOrderId: tx.gatewayOrderId,
    gatewayPaymentId: tx.gatewayPaymentId,
    vendor: tx.vendor,
    event: tx.event,
    orderType: tx.orderType,
    orderReference: tx.orderReference,
    customerName: tx.customerName,
    customerEmail: tx.customerEmail,
    description: tx.description,
    grossAmountPaise: tx.grossAmountPaise,
    grossAmountInr: fromPaise(tx.grossAmountPaise),
    taxAmountPaise: tx.taxAmountPaise,
    taxAmountInr: fromPaise(tx.taxAmountPaise),
    gatewayFeePaise: tx.gatewayFeePaise,
    gatewayFeeInr: fromPaise(tx.gatewayFeePaise),
    commissionAmountPaise: tx.commissionAmountPaise,
    commissionAmountInr: fromPaise(tx.commissionAmountPaise),
    vendorNetAmountPaise: tx.vendorNetAmountPaise,
    vendorNetAmountInr: fromPaise(tx.vendorNetAmountPaise),
    refundedAmountPaise: tx.refundedAmountPaise || 0,
    refundedAmountInr: fromPaise(tx.refundedAmountPaise || 0),
    reversedCommissionPaise: tx.reversedCommissionPaise || 0,
    reversedCommissionInr: fromPaise(tx.reversedCommissionPaise || 0),
    commissionSnapshot: tx.commissionSnapshot,
    paymentStatus: tx.paymentStatus,
    settlementStatus: tx.settlementStatus,
    paymentMethod: tx.paymentMethod,
    cardBrand: tx.cardBrand,
    cardLast4: tx.cardLast4,
    payout: tx.payout,
    capturedAt: tx.capturedAt,
    createdAt: tx.createdAt
  };
}

function summarizeEventsFromTransactions(transactions = []) {
  const byEvent = new Map();
  for (const tx of transactions) {
    const ev = tx.event;
    const evId = String(ev?._id || ev || 'unknown');
    if (!byEvent.has(evId)) {
      byEvent.set(evId, {
        eventId: evId,
        eventTitle: ev?.title || 'Event',
        city: ev?.venue?.city || '',
        startDate: ev?.startDate || null,
        txCount: 0,
        succeededCount: 0,
        grossPaise: 0,
        commissionPaise: 0,
        gatewayFeePaise: 0,
        netEarningsPaise: 0,
        refundedPaise: 0,
        reversedCommissionPaise: 0
      });
    }
    const row = byEvent.get(evId);
    row.txCount += 1;
    if (['succeeded', 'partially_refunded', 'refunded'].includes(tx.paymentStatus)) {
      row.succeededCount += 1;
      row.grossPaise += tx.grossAmountPaise || 0;
      row.commissionPaise += (tx.commissionAmountPaise || 0) - (tx.reversedCommissionPaise || 0);
      row.gatewayFeePaise += (tx.gatewayFeePaise || 0) - (tx.reversedGatewayFeePaise || 0);
      row.refundedPaise += tx.refundedAmountPaise || 0;
      row.reversedCommissionPaise += tx.reversedCommissionPaise || 0;
      const netAfterRefund =
        (tx.vendorNetAmountPaise || 0) -
        ((tx.refundedAmountPaise || 0) - (tx.reversedCommissionPaise || 0) - (tx.reversedGatewayFeePaise || 0));
      row.netEarningsPaise += Math.max(0, netAfterRefund);
    }
  }
  return [...byEvent.values()].map((e) => ({
    ...e,
    grossInr: fromPaise(e.grossPaise),
    commissionInr: fromPaise(e.commissionPaise),
    gatewayFeeInr: fromPaise(e.gatewayFeePaise),
    netEarningsInr: fromPaise(e.netEarningsPaise),
    refundedInr: fromPaise(e.refundedPaise)
  }));
}

export const getVendorFinanceDashboard = asyncHandler(async (req, res) => {
  const targetVendorId =
    req.user.role === ROLES.SUPER_ADMIN && req.query.vendorId
      ? req.query.vendorId
      : req.user._id;

  if (!mongoose.Types.ObjectId.isValid(targetVendorId)) {
    throw new ApiError(400, 'Invalid vendor identifier.');
  }
  if (req.user.role !== ROLES.SUPER_ADMIN && String(targetVendorId) !== String(req.user._id)) {
    throw new ApiError(403, 'Access denied: vendors can only inspect their own financial records.');
  }

  const { eventId, status, from, to, search } = req.query;
  const txFilter = { vendor: targetVendorId };
  if (eventId && eventId !== 'all') {
    if (!mongoose.Types.ObjectId.isValid(eventId)) throw new ApiError(400, 'Invalid eventId filter.');
    txFilter.event = eventId;
  }
  if (status && status !== 'all') {
    txFilter.paymentStatus = status;
  }
  const dateFilter = buildDateFilter(from, to, 'createdAt');
  if (dateFilter) Object.assign(txFilter, dateFilter);

  const safeRegex = createSafeSearchRegex(search);
  if (safeRegex) {
    txFilter.$or = [
      { transactionId: safeRegex },
      { orderReference: safeRegex },
      { customerName: safeRegex },
      { gatewayPaymentId: safeRegex },
      { description: safeRegex }
    ];
  }

  const [profile, balances, transactions, allVendorTxns, payouts, refunds, ledgerEntries, effectiveRuleObj] =
    await Promise.all([
      ensureVendorPaymentProfile(targetVendorId),
      computeVendorBalancesFromLedger(targetVendorId),
      VendorTransaction.find(txFilter)
        .populate('event', 'title startDate venue status')
        .populate('payout', 'payoutReference status utrReference completedAt')
        .sort({ createdAt: -1 })
        .limit(200),
      VendorTransaction.find({ vendor: targetVendorId })
        .populate('event', 'title startDate venue status')
        .select('event grossAmountPaise commissionAmountPaise gatewayFeePaise vendorNetAmountPaise refundedAmountPaise reversedCommissionPaise reversedGatewayFeePaise paymentStatus')
        .lean(),
      VendorPayout.find({ vendor: targetVendorId }).sort({ createdAt: -1 }).limit(100),
      VendorRefund.find({ vendor: targetVendorId })
        .populate('event', 'title')
        .populate('transaction', 'transactionId grossAmountPaise orderReference')
        .sort({ createdAt: -1 })
        .limit(100),
      LedgerEntry.find({ vendor: targetVendorId })
        .populate('event', 'title')
        .sort({ createdAt: -1 })
        .limit(100),
      resolveEffectiveCommissionRule({ vendorId: targetVendorId, eventId: eventId && eventId !== 'all' ? eventId : null })
    ]);

  const eventSummaries = summarizeEventsFromTransactions(allVendorTxns);

  res.json({
    success: true,
    registrationFeeInr: 0,
    profile,
    effectiveCommissionRule: effectiveRuleObj.resolved,
    gatewayFeePercent: effectiveRuleObj.config.vendorGatewayFeePercent ?? 2,
    balances: {
      ...balances,
      grossSalesInr: fromPaise(balances.grossSalesPaise),
      commissionDeductedInr: fromPaise(balances.commissionDeductedPaise),
      gatewayChargesInr: fromPaise(balances.gatewayChargesPaise),
      refundedInr: fromPaise(balances.refundedPaise),
      availableBalanceInr: fromPaise(balances.availableBalancePaise),
      pendingSettlementInr: fromPaise(balances.pendingSettlementPaise),
      completedPayoutInr: fromPaise(balances.completedPayoutPaise),
      recoverableDebtInr: fromPaise(balances.recoverableDebtPaise),
      netEarningsInr: fromPaise(balances.netEarningsPaise)
    },
    eventSummaries,
    transactions: transactions.map(formatTransactionRow),
    payouts,
    refunds,
    ledgerEntries
  });
});

export const updateVendorBankProfile = asyncHandler(async (req, res) => {
  const targetVendorId =
    req.user.role === ROLES.SUPER_ADMIN && req.body.vendorId ? req.body.vendorId : req.user._id;
  if (req.user.role !== ROLES.SUPER_ADMIN && String(targetVendorId) !== String(req.user._id)) {
    throw new ApiError(403, 'You can only update your own payout bank details.');
  }

  const {
    accountHolderName = '',
    bankName = '',
    accountNumber = '',
    accountNumberMasked = '',
    ifscCode = '',
    upiId = '',
    preferredMethod = 'bank_transfer'
  } = req.body || {};

  const cleanIfsc = String(ifscCode || '').trim().toUpperCase();
  if (cleanIfsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
    throw new ApiError(400, 'Please enter a valid 11-character Indian IFSC code (e.g. HDFC0000142).');
  }

  const rawAcct = String(accountNumber || accountNumberMasked || '').trim();
  const maskedAcct = rawAcct
    ? rawAcct.startsWith('XXXXXX')
      ? rawAcct
      : `XXXXXX${rawAcct.replace(/\s+/g, '').slice(-4)}`
    : '';
  const cleanUpi = String(upiId || '').trim().toLowerCase();
  if (!maskedAcct && !cleanUpi) {
    throw new ApiError(400, 'Provide a bank account number (with IFSC) or a verified business UPI ID.');
  }

  const profile = await ensureVendorPaymentProfile(targetVendorId);
  const prevDetails = { ...profile.bankDetails?.toObject?.() || profile.bankDetails };

  profile.bankDetails = {
    accountHolderName: String(accountHolderName || req.user.organization || req.user.name).trim(),
    bankName: String(bankName || '').trim(),
    accountNumberMasked: maskedAcct,
    ifscCode: cleanIfsc,
    upiId: cleanUpi,
    preferredMethod: preferredMethod === 'upi' ? 'upi' : 'bank_transfer'
  };
  profile.bankVerificationStatus =
    req.user.role === ROLES.SUPER_ADMIN ? 'verified' : 'pending_verification';
  if (req.user.role === ROLES.SUPER_ADMIN) {
    profile.bankVerifiedAt = new Date();
    profile.bankVerifiedBy = req.user._id;
  }
  await profile.save();

  await User.updateOne(
    { _id: targetVendorId },
    {
      $set: {
        bankDetails: {
          accountHolderName: profile.bankDetails.accountHolderName,
          bankName: profile.bankDetails.bankName,
          accountNumberMasked: profile.bankDetails.accountNumberMasked,
          ifscCode: profile.bankDetails.ifscCode,
          upiId: profile.bankDetails.upiId
        }
      }
    }
  );

  if (req.user.role !== ROLES.SUPER_ADMIN) {
    const admins = await User.find({ role: ROLES.SUPER_ADMIN }).select('_id');
    if (admins.length) {
      await Notification.insertMany(
        admins.map((a) => ({
          user: a._id,
          title: 'Vendor Bank Account Verification Needed',
          message: `${req.user.organization || req.user.name} submitted payout details (${profile.bankDetails.bankName || profile.bankDetails.upiId}) for verification.`,
          type: 'vendor',
          link: '/dashboard'
        }))
      );
    }
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'VENDOR_BANK_PROFILE_UPDATED',
    targetType: 'VendorPaymentProfile',
    targetId: String(targetVendorId),
    previousValue: prevDetails,
    newValue: profile.bankDetails,
    details: `Updated masked payout bank profile (${profile.bankVerificationStatus})`
  });

  res.json({ success: true, profile });
});

export const createVendorCheckoutOrder = asyncHandler(async (req, res) => {
  const {
    vendorId,
    eventId,
    amountInr,
    orderType = 'vendor_order',
    orderReference = '',
    description = '',
    customerName = '',
    customerEmail = '',
    paymentMethod = 'razorpay',
    idempotencyKey = '',
    vendorTaskId = null
  } = req.body || {};

  if (!vendorId || !eventId || !amountInr) {
    throw new ApiError(400, 'vendorId, eventId, and positive amountInr are required.');
  }

  if (req.user.role === ROLES.ORGANIZER) {
    const ev = await Event.findById(eventId).select('organizer');
    if (!ev) throw new ApiError(404, 'Event not found.');
    if (String(ev.organizer) !== String(req.user._id)) {
      throw new ApiError(403, 'Organisers can only initiate vendor orders for their own events.');
    }
  } else if (req.user.role === ROLES.STAFF) {
    throw new ApiError(403, 'Ground staff cannot initiate vendor commercial payment orders.');
  }

  const result = await createVendorOrderPayment({
    vendorId,
    eventId,
    payerUser: req.user,
    amountInr,
    orderType,
    orderReference,
    description,
    customerName,
    customerEmail,
    paymentMethod,
    idempotencyKey,
    vendorTaskId
  });

  res.status(result.replayed ? 200 : 201).json({
    success: true,
    replayed: result.replayed,
    ...result.order,
    transaction: formatTransactionRow(result.transaction)
  });
});

export const verifyVendorCheckoutPayment = asyncHandler(async (req, res) => {
  const {
    paymentId,
    transactionId,
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
    orderToken,
    paymentMethod = 'razorpay',
    cardBrand = '',
    cardLast4 = ''
  } = req.body || {};

  const txLookup = paymentId
    ? await VendorTransaction.findById(paymentId)
    : transactionId
      ? await VendorTransaction.findOne({ transactionId })
      : razorpay_order_id
        ? await VendorTransaction.findOne({ gatewayOrderId: razorpay_order_id })
        : null;

  if (!txLookup) throw new ApiError(404, 'Vendor transaction order not found.');

  if (
    req.user.role !== ROLES.SUPER_ADMIN &&
    txLookup.payer &&
    String(txLookup.payer) !== String(req.user._id) &&
    String(txLookup.organizer) !== String(req.user._id)
  ) {
    throw new ApiError(403, 'Unauthorized payment verification for this order.');
  }

  if (txLookup.gatewayProvider === 'razorpay' && env.razorpayKeySecret && !orderToken) {
    const expectedSig = crypto
      .createHmac('sha256', env.razorpayKeySecret)
      .update(`${razorpay_order_id || txLookup.gatewayOrderId}|${razorpay_payment_id || ''}`)
      .digest('hex');
    if (!razorpay_payment_id || !razorpay_signature || !safeEqualStrings(expectedSig, razorpay_signature)) {
      throw new ApiError(400, 'Invalid Razorpay signature verification failed.');
    }
  } else {
    if (!orderToken || !verifyVendorOrderToken(txLookup.gatewayOrderId, txLookup.grossAmountPaise, orderToken)) {
      throw new ApiError(400, 'Invalid server-signed payment order token.');
    }
  }

  const captured = await captureVendorTransaction({
    transactionId: txLookup._id,
    gatewayOrderId: txLookup.gatewayOrderId,
    gatewayPaymentId: razorpay_payment_id,
    gatewaySignature: razorpay_signature,
    paymentMethod,
    cardMeta: { cardBrand, cardLast4 },
    actorUser: req.user,
    sourceLabel: 'Verified Server Checkout'
  });

  res.json({
    success: true,
    idempotentReplay: captured.idempotentReplay,
    transaction: formatTransactionRow(captured.transaction)
  });
});

export const failVendorCheckoutPayment = asyncHandler(async (req, res) => {
  const { status = 'failed', reason = 'Payment cancelled or failed before gateway capture.' } = req.body || {};
  const tx = await VendorTransaction.findById(req.params.id);
  if (!tx) throw new ApiError(404, 'Vendor transaction not found.');

  if (
    req.user.role !== ROLES.SUPER_ADMIN &&
    tx.payer &&
    String(tx.payer) !== String(req.user._id) &&
    String(tx.vendor) !== String(req.user._id)
  ) {
    throw new ApiError(403, 'Not authorized to update this transaction.');
  }

  const updated = await failOrCancelVendorTransaction({
    transactionId: tx._id,
    status: status === 'cancelled' ? 'cancelled' : 'failed',
    reason,
    actorUser: req.user
  });

  res.json({ success: true, transaction: formatTransactionRow(updated) });
});

export const getVendorTransactionDetail = asyncHandler(async (req, res) => {
  const filter = mongoose.Types.ObjectId.isValid(req.params.id)
    ? { _id: req.params.id }
    : { transactionId: req.params.id };
  const tx = await VendorTransaction.findOne(filter)
    .populate('vendor', 'name email organization')
    .populate('event', 'title startDate venue organizer')
    .populate('payout', 'payoutReference status utrReference completedAt');
  if (!tx) throw new ApiError(404, 'Vendor transaction not found.');

  const isSuperAdmin = req.user.role === ROLES.SUPER_ADMIN;
  const isOwnerVendor = req.user.role === ROLES.VENDOR && String(tx.vendor?._id || tx.vendor) === String(req.user._id);
  const isAuthorizedPayer = tx.payer && String(tx.payer) === String(req.user._id);
  const isEventOrganizer =
    req.user.role === ROLES.ORGANIZER &&
    tx.event?.organizer &&
    String(tx.event.organizer) === String(req.user._id) &&
    ['rfp_escrow', 'work_order'].includes(tx.orderType);

  if (!isSuperAdmin && !isOwnerVendor && !isAuthorizedPayer && !isEventOrganizer) {
    throw new ApiError(403, 'Access denied: you do not have permission to view this financial transaction.');
  }

  const [ledgerEntries, refunds] = await Promise.all([
    LedgerEntry.find({ transaction: tx._id }).sort({ createdAt: 1 }),
    VendorRefund.find({ transaction: tx._id }).sort({ createdAt: -1 })
  ]);

  res.json({
    success: true,
    transaction: formatTransactionRow(tx),
    ledgerEntries,
    refunds
  });
});

export const requestVendorPayoutEndpoint = asyncHandler(async (req, res) => {
  const { amountInr = null, notes = '', idempotencyKey = '' } = req.body || {};
  const targetVendorId =
    req.user.role === ROLES.SUPER_ADMIN && req.body.vendorId ? req.body.vendorId : req.user._id;
  if (req.user.role !== ROLES.SUPER_ADMIN && String(targetVendorId) !== String(req.user._id)) {
    throw new ApiError(403, 'Vendors can only request payouts for their own ledger balance.');
  }

  const payout = await requestVendorPayout({
    vendorId: targetVendorId,
    requestedByUser: req.user,
    amountInr,
    idempotencyKey,
    notes
  });

  res.status(201).json({
    success: true,
    payout: {
      ...payout.toObject(),
      netPayoutInr: fromPaise(payout.netPayoutPaise)
    }
  });
});

export const exportVendorFinancialReport = asyncHandler(async (req, res) => {
  const { vendorId, eventId, status, from, to, format = 'csv' } = req.query;
  const isAdmin = req.user.role === ROLES.SUPER_ADMIN;

  if (!isAdmin && req.user.role !== ROLES.VENDOR) {
    throw new ApiError(403, 'Access denied to vendor financial reports.');
  }

  const filter = {};
  if (isAdmin) {
    if (vendorId && vendorId !== 'all') {
      if (!mongoose.Types.ObjectId.isValid(vendorId)) throw new ApiError(400, 'Invalid vendorId filter.');
      filter.vendor = vendorId;
    }
  } else {
    filter.vendor = req.user._id;
  }
  if (eventId && eventId !== 'all') {
    if (!mongoose.Types.ObjectId.isValid(eventId)) throw new ApiError(400, 'Invalid eventId filter.');
    filter.event = eventId;
  }
  if (status && status !== 'all') {
    filter.paymentStatus = status;
  }
  const dateFilter = buildDateFilter(from, to, 'createdAt');
  if (dateFilter) Object.assign(filter, dateFilter);

  const txns = await VendorTransaction.find(filter)
    .populate('vendor', 'name email organization')
    .populate('event', 'title')
    .sort({ createdAt: -1 })
    .limit(1000);

  if (format === 'json') {
    return res.json({ success: true, count: txns.length, transactions: txns.map(formatTransactionRow) });
  }

  const headers = [
    'Transaction ID',
    'Date (IST)',
    'Vendor',
    'Event',
    'Order Ref',
    'Customer',
    'Payment Status',
    'Settlement Status',
    'Commission Scope',
    'Commission Config',
    'Gross (INR)',
    'Commission (INR)',
    'Gateway Fee (INR)',
    'Tax on Commission (INR)',
    'Vendor Net (INR)',
    'Refunded (INR)',
    'Gateway Payment ID'
  ];

  const rows = txns.map((tx) => {
    const snap = tx.commissionSnapshot || {};
    const cfgLabel =
      snap.commissionType === 'fixed'
        ? `Fixed Rs ${fromPaise(snap.fixedAmountPaise)}`
        : `${snap.percentageRate ?? 0}%`;
    return [
      tx.transactionId,
      new Date(tx.capturedAt || tx.createdAt).toLocaleString('en-IN'),
      tx.vendor?.organization || tx.vendor?.name || '',
      tx.event?.title || '',
      tx.orderReference || '',
      tx.customerName || '',
      tx.paymentStatus,
      tx.settlementStatus,
      snap.scope || 'platform_default',
      cfgLabel,
      fromPaise(tx.grossAmountPaise).toFixed(2),
      fromPaise(tx.commissionAmountPaise).toFixed(2),
      fromPaise(tx.gatewayFeePaise).toFixed(2),
      fromPaise(tx.taxAmountPaise).toFixed(2),
      fromPaise(tx.vendorNetAmountPaise).toFixed(2),
      fromPaise(tx.refundedAmountPaise || 0).toFixed(2),
      tx.gatewayPaymentId || ''
    ]
      .map(csvSafeCell)
      .join(',');
  });

  const csv = [headers.map(csvSafeCell).join(','), ...rows].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="eventra-vendor-transactions-${Date.now()}.csv"`);
  res.send(csv);
});

export const adminGetVendorFinanceOverview = asyncHandler(async (req, res) => {
  const { vendorId, eventId, status, from, to, search } = req.query;
  const txFilter = {};
  if (vendorId && vendorId !== 'all') {
    if (!mongoose.Types.ObjectId.isValid(vendorId)) throw new ApiError(400, 'Invalid vendorId.');
    txFilter.vendor = vendorId;
  }
  if (eventId && eventId !== 'all') {
    if (!mongoose.Types.ObjectId.isValid(eventId)) throw new ApiError(400, 'Invalid eventId.');
    txFilter.event = eventId;
  }
  if (status && status !== 'all') txFilter.paymentStatus = status;
  const dateFilter = buildDateFilter(from, to, 'createdAt');
  if (dateFilter) Object.assign(txFilter, dateFilter);
  const safeRegex = createSafeSearchRegex(search);
  if (safeRegex) {
    txFilter.$or = [
      { transactionId: safeRegex },
      { orderReference: safeRegex },
      { customerName: safeRegex },
      { gatewayPaymentId: safeRegex }
    ];
  }

  const [config, rules, vendors, events, transactions, allLedgerEntries, payouts, refunds, auditLogs] =
    await Promise.all([
      getSingletonConfig(),
      CommissionRule.find({ isActive: true })
        .populate('vendor', 'name email organization')
        .populate('event', 'title venue startDate')
        .populate('updatedBy', 'name email')
        .sort({ scope: 1, updatedAt: -1 }),
      User.find({ role: ROLES.VENDOR })
        .select('name email organization verificationStatus status bankDetails createdAt')
        .sort({ createdAt: -1 }),
      Event.find({ status: { $ne: 'cancelled' } })
        .select('title venue startDate status')
        .sort({ startDate: -1 })
        .limit(150),
      VendorTransaction.find(txFilter)
        .populate('vendor', 'name email organization')
        .populate('event', 'title startDate venue')
        .populate('payout', 'payoutReference status utrReference')
        .sort({ createdAt: -1 })
        .limit(250),
      LedgerEntry.find().select('vendor event account direction amountPaise entryType').lean(),
      VendorPayout.find()
        .populate('vendor', 'name email organization bankDetails')
        .sort({ createdAt: -1 })
        .limit(150),
      VendorRefund.find()
        .populate('vendor', 'name email organization')
        .populate('event', 'title')
        .populate('transaction', 'transactionId grossAmountPaise commissionAmountPaise')
        .sort({ createdAt: -1 })
        .limit(150),
      AuditLog.find({
        action: {
          $in: [
            'COMMISSION_RULE_UPDATED',
            'COMMISSION_RULE_DELETED',
            'VENDOR_PAYOUT_ELIGIBILITY_UPDATED',
            'VENDOR_BANK_VERIFIED',
            'VENDOR_PAYOUT_COMPLETED',
            'VENDOR_PAYOUT_FAILED',
            'VENDOR_PAYOUT_REJECTED',
            'VENDOR_REFUND_PROCESSED',
            'VENDOR_DISPUTE_UPDATED'
          ]
        }
      })
        .sort({ createdAt: -1 })
        .limit(100)
    ]);

  const entriesByVendor = new Map();
  for (const e of allLedgerEntries) {
    const vid = String(e.vendor);
    if (!entriesByVendor.has(vid)) entriesByVendor.set(vid, []);
    entriesByVendor.get(vid).push(e);
  }

  const profiles = await VendorPaymentProfile.find({
    vendor: { $in: vendors.map((v) => v._id) }
  }).lean();
  const profileByVendor = new Map(profiles.map((p) => [String(p.vendor), p]));

  let grossVolumePaise = 0;
  let totalCommissionsEarnedPaise = 0;
  let totalGatewayFeesPaise = 0;
  let totalRefundedPaise = 0;
  let pendingSettlementsPaise = 0;
  let completedPayoutsPaise = 0;
  let recoverableDebtPaise = 0;

  const vendorSummaries = vendors.map((v) => {
    const vid = String(v._id);
    const bal = computeNetLedgerBalances(entriesByVendor.get(vid) || []);
    const prof = profileByVendor.get(vid) || {};
    grossVolumePaise += bal.grossSalesPaise;
    totalCommissionsEarnedPaise += bal.commissionDeductedPaise;
    totalGatewayFeesPaise += bal.gatewayChargesPaise;
    totalRefundedPaise += bal.refundedPaise;
    pendingSettlementsPaise += bal.pendingSettlementPaise;
    completedPayoutsPaise += bal.completedPayoutPaise;
    recoverableDebtPaise += bal.recoverableDebtPaise;

    return {
      vendorId: vid,
      name: v.name,
      email: v.email,
      organization: v.organization || v.name,
      verificationStatus: v.verificationStatus,
      registrationFeeInr: 0,
      payoutEligible: prof.payoutEligible !== false,
      suspensionReason: prof.suspensionReason || '',
      bankVerificationStatus: prof.bankVerificationStatus || 'unverified',
      bankDetails: prof.bankDetails || v.bankDetails || {},
      balances: {
        ...bal,
        grossSalesInr: fromPaise(bal.grossSalesPaise),
        commissionDeductedInr: fromPaise(bal.commissionDeductedPaise),
        availableBalanceInr: fromPaise(bal.availableBalancePaise),
        pendingSettlementInr: fromPaise(bal.pendingSettlementPaise),
        completedPayoutInr: fromPaise(bal.completedPayoutPaise),
        recoverableDebtInr: fromPaise(bal.recoverableDebtPaise),
        refundedInr: fromPaise(bal.refundedPaise)
      }
    };
  });

  const allSucceededTxns = await VendorTransaction.find({
    paymentStatus: { $in: ['succeeded', 'partially_refunded', 'refunded'] }
  })
    .populate('event', 'title venue startDate')
    .lean();

  const eventSummaries = summarizeEventsFromTransactions(allSucceededTxns);

  const defaultRule = rules.find((r) => r.scope === 'platform_default') || {
    scope: 'platform_default',
    commissionType: config.vendorCommissionType || 'percentage',
    percentageRate: config.vendorFacilitationFeePercent ?? 4,
    percentageBps: percentToBps(config.vendorFacilitationFeePercent ?? 4),
    fixedAmountPaise: config.vendorFixedCommissionPaise || 0,
    isActive: true
  };

  res.json({
    success: true,
    summary: {
      grossVolumePaise,
      grossVolumeInr: fromPaise(grossVolumePaise),
      totalCommissionsEarnedPaise,
      totalCommissionsEarnedInr: fromPaise(totalCommissionsEarnedPaise),
      totalGatewayFeesPaise,
      totalGatewayFeesInr: fromPaise(totalGatewayFeesPaise),
      totalRefundedPaise,
      totalRefundedInr: fromPaise(totalRefundedPaise),
      pendingSettlementsPaise,
      pendingSettlementsInr: fromPaise(pendingSettlementsPaise),
      completedPayoutsPaise,
      completedPayoutsInr: fromPaise(completedPayoutsPaise),
      recoverableDebtPaise,
      recoverableDebtInr: fromPaise(recoverableDebtPaise),
      txCount: transactions.length,
      openDisputesCount: refunds.filter((r) => r.isDispute && !['resolved_refunded', 'resolved_won'].includes(r.disputeStatus)).length
    },
    platformConfig: {
      vendorCommissionType: config.vendorCommissionType || 'percentage',
      vendorFacilitationFeePercent: config.vendorFacilitationFeePercent ?? 4,
      vendorFixedCommissionInr: fromPaise(config.vendorFixedCommissionPaise || 0),
      vendorGatewayFeePercent: config.vendorGatewayFeePercent ?? 2,
      vendorMinPayoutInr: config.vendorMinPayoutInr ?? 100
    },
    defaultRule,
    commissionRules: rules,
    vendorSummaries,
    eventSummaries,
    events,
    transactions: transactions.map(formatTransactionRow),
    payouts,
    refunds,
    auditLogs
  });
});

export const adminUpsertCommissionRule = asyncHandler(async (req, res) => {
  const {
    scope = 'platform_default',
    vendorId = null,
    eventId = null,
    commissionType = 'percentage',
    percentageRate = 4,
    fixedAmountInr = 0,
    notes = '',
    gatewayFeePercent,
    minPayoutInr
  } = req.body || {};

  if (!['platform_default', 'event', 'vendor'].includes(scope)) {
    throw new ApiError(400, 'Scope must be platform_default, event, or vendor.');
  }
  if (!['percentage', 'fixed'].includes(commissionType)) {
    throw new ApiError(400, 'Commission type must be percentage or fixed.');
  }
  const cleanRate = Number(percentageRate);
  if (commissionType === 'percentage' && (!Number.isFinite(cleanRate) || cleanRate < 0 || cleanRate > 50)) {
    throw new ApiError(400, 'Percentage commission must be between 0% and 50%.');
  }
  const fixedPaise = commissionType === 'fixed' ? toPaise(fixedAmountInr) : 0;
  if (commissionType === 'fixed' && fixedPaise < 0) {
    throw new ApiError(400, 'Fixed commission amount must be ₹0 or greater.');
  }

  let vendorDoc = null;
  let eventDoc = null;
  if (scope === 'vendor') {
    if (!vendorId || !mongoose.Types.ObjectId.isValid(vendorId)) {
      throw new ApiError(400, 'Valid vendorId is required for vendor-specific commission.');
    }
    vendorDoc = await User.findById(vendorId).select('role name organization');
    if (!vendorDoc || vendorDoc.role !== ROLES.VENDOR) throw new ApiError(404, 'Vendor account not found.');
  }
  if (scope === 'event') {
    if (!eventId || !mongoose.Types.ObjectId.isValid(eventId)) {
      throw new ApiError(400, 'Valid eventId is required for event-specific commission.');
    }
    eventDoc = await Event.findById(eventId).select('title');
    if (!eventDoc) throw new ApiError(404, 'Event not found.');
  }

  const lookup = { scope, isActive: true };
  if (scope === 'vendor') lookup.vendor = vendorDoc._id;
  if (scope === 'event') lookup.event = eventDoc._id;

  const prevRule = await CommissionRule.findOne(lookup).lean();
  const previousValue = prevRule
    ? {
        commissionType: prevRule.commissionType,
        percentageRate: prevRule.percentageRate,
        fixedAmountPaise: prevRule.fixedAmountPaise,
        notes: prevRule.notes
      }
    : null;

  const updatedRule = await CommissionRule.findOneAndUpdate(
    lookup,
    {
      $set: {
        scope,
        vendor: scope === 'vendor' ? vendorDoc._id : null,
        event: scope === 'event' ? eventDoc._id : null,
        commissionType,
        percentageRate: commissionType === 'percentage' ? cleanRate : 0,
        percentageBps: commissionType === 'percentage' ? percentToBps(cleanRate) : 0,
        fixedAmountPaise: fixedPaise,
        isActive: true,
        notes: String(notes || '').trim(),
        updatedBy: req.user._id
      },
      $setOnInsert: { createdBy: req.user._id }
    },
    { new: true, upsert: true }
  )
    .populate('vendor', 'name email organization')
    .populate('event', 'title');

  if (scope === 'platform_default') {
    const cfg = await getSingletonConfig();
    cfg.vendorCommissionType = commissionType;
    if (commissionType === 'percentage') cfg.vendorFacilitationFeePercent = cleanRate;
    cfg.vendorFixedCommissionPaise = fixedPaise;
    if (gatewayFeePercent !== undefined) cfg.vendorGatewayFeePercent = Math.min(10, Math.max(0, Number(gatewayFeePercent) || 0));
    if (minPayoutInr !== undefined) cfg.vendorMinPayoutInr = Math.max(1, Number(minPayoutInr) || 100);
    await cfg.save();
  }

  const targetDesc =
    scope === 'vendor'
      ? `Vendor ${vendorDoc.organization || vendorDoc.name}`
      : scope === 'event'
        ? `Event ${eventDoc.title}`
        : 'Platform Default';

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'COMMISSION_RULE_UPDATED',
    targetType: 'CommissionRule',
    targetId: String(updatedRule._id),
    previousValue,
    newValue: {
      scope,
      commissionType: updatedRule.commissionType,
      percentageRate: updatedRule.percentageRate,
      fixedAmountPaise: updatedRule.fixedAmountPaise
    },
    details: `${targetDesc}: set ${commissionType === 'fixed' ? `₹${fromPaise(fixedPaise)} fixed` : `${cleanRate}%`}`
  });

  res.json({ success: true, rule: updatedRule });
});

export const adminDeleteCommissionRule = asyncHandler(async (req, res) => {
  const rule = await CommissionRule.findById(req.params.ruleId);
  if (!rule) throw new ApiError(404, 'Commission rule not found.');
  if (rule.scope === 'platform_default') {
    throw new ApiError(400, 'Platform default commission rule cannot be deleted; update its rate instead.');
  }

  const prev = {
    scope: rule.scope,
    commissionType: rule.commissionType,
    percentageRate: rule.percentageRate,
    fixedAmountPaise: rule.fixedAmountPaise,
    isActive: rule.isActive
  };
  rule.isActive = false;
  rule.updatedBy = req.user._id;
  await rule.save();

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'COMMISSION_RULE_DELETED',
    targetType: 'CommissionRule',
    targetId: String(rule._id),
    previousValue: prev,
    newValue: { isActive: false },
    details: `Removed ${rule.scope} commission override (${rule._id})`
  });

  res.json({ success: true, rule });
});

export const adminToggleVendorPayoutEligibility = asyncHandler(async (req, res) => {
  const { payoutEligible, reason = '' } = req.body || {};
  if (typeof payoutEligible !== 'boolean') {
    throw new ApiError(400, 'payoutEligible boolean is required.');
  }

  const profile = await ensureVendorPaymentProfile(req.params.vendorId);
  const prev = { payoutEligible: profile.payoutEligible, suspensionReason: profile.suspensionReason };

  profile.payoutEligible = payoutEligible;
  if (!payoutEligible) {
    profile.suspensionReason = String(reason || 'Suspended by Super Admin compliance review').trim();
    profile.suspendedAt = new Date();
    profile.suspendedBy = req.user._id;
  } else {
    profile.suspensionReason = '';
    profile.reactivatedAt = new Date();
    profile.reactivatedBy = req.user._id;
  }
  await profile.save();

  await Notification.create({
    user: profile.vendor,
    title: payoutEligible ? 'Vendor Payout Eligibility Reactivated' : 'Vendor Payout Eligibility Suspended',
    message: payoutEligible
      ? 'Super Admin restored your payout eligibility. You may withdraw available earnings.'
      : `Your vendor payout withdrawals have been paused by Super Admin. ${profile.suspensionReason}`,
    type: 'vendor',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'VENDOR_PAYOUT_ELIGIBILITY_UPDATED',
    targetType: 'VendorPaymentProfile',
    targetId: String(profile.vendor),
    previousValue: prev,
    newValue: { payoutEligible, suspensionReason: profile.suspensionReason },
    details: `${payoutEligible ? 'Reactivated' : 'Suspended'} payout eligibility for vendor ${profile.vendor}`
  });

  res.json({ success: true, profile });
});

export const adminVerifyVendorBankProfile = asyncHandler(async (req, res) => {
  const { status = 'verified', notes = '' } = req.body || {};
  if (!['verified', 'rejected'].includes(status)) {
    throw new ApiError(400, 'Verification status must be verified or rejected.');
  }

  const profile = await ensureVendorPaymentProfile(req.params.vendorId);
  const prev = { bankVerificationStatus: profile.bankVerificationStatus };

  profile.bankVerificationStatus = status;
  profile.bankVerificationNotes = String(notes || '').trim();
  profile.bankVerifiedBy = req.user._id;
  profile.bankVerifiedAt = new Date();
  await profile.save();

  await Notification.create({
    user: profile.vendor,
    title: status === 'verified' ? 'Payout Bank Details Verified' : 'Payout Bank Verification Rejected',
    message:
      status === 'verified'
        ? 'Your corporate bank/UPI payout details are verified. Withdrawals are now enabled.'
        : `Bank verification rejected: ${profile.bankVerificationNotes || 'Please update IFSC/account proof.'}`,
    type: 'vendor',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'VENDOR_BANK_VERIFIED',
    targetType: 'VendorPaymentProfile',
    targetId: String(profile.vendor),
    previousValue: prev,
    newValue: { bankVerificationStatus: status, notes: profile.bankVerificationNotes },
    details: `Marked vendor bank verification as ${status}`
  });

  res.json({ success: true, profile });
});

export const adminProcessVendorPayout = asyncHandler(async (req, res) => {
  const { action = 'complete', utrReference = '', failureReason = '', notes = '' } = req.body || {};
  const payout = await processVendorPayoutDecision({
    payoutId: req.params.payoutId,
    action,
    utrReference,
    failureReason,
    notes,
    adminUser: req.user
  });
  res.json({
    success: true,
    payout: {
      ...payout.toObject(),
      netPayoutInr: fromPaise(payout.netPayoutPaise)
    }
  });
});

export const adminIssueVendorRefund = asyncHandler(async (req, res) => {
  const {
    refundAmountInr = null,
    reason = 'Super Admin issued refund',
    isDispute = false,
    idempotencyKey = ''
  } = req.body || {};

  const result = await processVendorRefund({
    transactionId: req.params.id,
    refundAmountInr,
    reason,
    isDispute,
    idempotencyKey,
    actorUser: req.user
  });

  res.json({
    success: true,
    idempotentReplay: result.idempotentReplay,
    refund: result.refund,
    transaction: formatTransactionRow(result.transaction)
  });
});

export const adminUpdateDisputeStatus = asyncHandler(async (req, res) => {
  const { disputeStatus, reason = '' } = req.body || {};
  if (!['open', 'under_review', 'resolved_refunded', 'resolved_won'].includes(disputeStatus)) {
    throw new ApiError(400, 'Invalid dispute status.');
  }

  const refund = await VendorRefund.findById(req.params.refundId);
  if (!refund) throw new ApiError(404, 'Refund / dispute record not found.');

  const prev = { disputeStatus: refund.disputeStatus };
  refund.isDispute = true;
  refund.disputeStatus = disputeStatus;
  if (reason) refund.reason = String(reason).trim();
  await refund.save();

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'VENDOR_DISPUTE_UPDATED',
    targetType: 'VendorRefund',
    targetId: refund.refundReference,
    previousValue: prev,
    newValue: { disputeStatus },
    details: `Updated dispute ${refund.refundReference} -> ${disputeStatus}`
  });

  res.json({ success: true, refund });
});
