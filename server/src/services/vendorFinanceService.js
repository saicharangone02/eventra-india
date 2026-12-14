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
import { Notification } from '../models/Notification.js';
import { AuditLog } from '../models/AuditLog.js';
import { env } from '../config/env.js';
import { ROLES } from '../constants/roles.js';
import { ApiError } from '../middleware/errorHandler.js';
import { runWithTransaction } from '../utils/dbTransaction.js';
import {
  toPaise,
  fromPaise,
  percentToBps,
  resolveCommissionRulePriority,
  computeVendorTransactionBreakdown,
  computeProportionalRefundSplit,
  sanitizeCardMeta,
  computeNetLedgerBalances
} from '../utils/vendorFinance.js';

function genRef(prefix) {
  return `${prefix}-${Date.now().toString().slice(-6)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function signVendorGatewayOrder(orderId, amountPaise) {
  return crypto
    .createHmac('sha256', env.jwtAccessSecret)
    .update(`vtx|${orderId}|${amountPaise}`)
    .digest('hex');
}

export function verifyVendorOrderToken(orderId, amountPaise, orderToken) {
  const expected = signVendorGatewayOrder(orderId, amountPaise);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(orderToken || ''), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function tryCreateRazorpayOrder(amountPaise, receiptId, notes = {}) {
  if (!env.razorpayKeyId || !env.razorpayKeySecret) return null;
  const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: receiptId,
        notes
      })
    });
    if (res.ok) return res.json();
    if (res.status === 429 && attempt < 2) {
      await new Promise((r) => setTimeout(r, 750 * (attempt + 1)));
      continue;
    }
    const err = await res.json().catch(() => ({}));
    throw new ApiError(502, `Razorpay order creation failed: ${err?.error?.description || res.statusText}`);
  }
  return null;
}

export async function postBalancedJournal({
  vendor,
  event = null,
  transaction = null,
  payout = null,
  refund = null,
  lines = [],
  idempotencyPrefix = '',
  session = null
}) {
  const cleanLines = lines.filter((l) => Math.round(Number(l.amountPaise) || 0) > 0);
  if (!cleanLines.length) return [];

  let debitSum = 0;
  let creditSum = 0;
  for (const line of cleanLines) {
    const amt = Math.round(Number(line.amountPaise));
    if (line.direction === 'DEBIT') debitSum += amt;
    else if (line.direction === 'CREDIT') creditSum += amt;
    else throw new ApiError(500, `Invalid ledger direction: ${line.direction}`);
  }
  if (debitSum !== creditSum) {
    throw new ApiError(500, `Unbalanced double-entry journal (${debitSum} DEBIT vs ${creditSum} CREDIT).`);
  }

  const batchId = genRef('JRNL');
  const docs = cleanLines.map((line, idx) => ({
    entryId: `${batchId}-${idx + 1}`,
    journalBatchId: batchId,
    idempotencyKey: idempotencyPrefix ? `${idempotencyPrefix}::${idx + 1}` : undefined,
    vendor,
    event: event || undefined,
    transaction: transaction || undefined,
    payout: payout || undefined,
    refund: refund || undefined,
    account: line.account,
    direction: line.direction,
    amountPaise: Math.round(Number(line.amountPaise)),
    entryType: line.entryType,
    description: line.description
  }));

  const opts = session ? { session } : {};
  return LedgerEntry.insertMany(docs, opts);
}

export async function ensureVendorPaymentProfile(vendorId, session = null) {
  const query = VendorPaymentProfile.findOne({ vendor: vendorId });
  if (session) query.session(session);
  let profile = await query;
  if (profile) return profile;

  const userQuery = User.findById(vendorId).select('role verificationStatus bankDetails organization name');
  if (session) userQuery.session(session);
  const vendorUser = await userQuery;
  if (!vendorUser || vendorUser.role !== ROLES.VENDOR) {
    throw new ApiError(404, 'Vendor account not found.');
  }

  const hasBankInfo = Boolean(
    vendorUser.bankDetails?.ifscCode &&
      (vendorUser.bankDetails?.accountNumberMasked || vendorUser.bankDetails?.upiId)
  );
  const initialVerification =
    hasBankInfo && vendorUser.verificationStatus === 'approved'
      ? 'verified'
      : hasBankInfo
        ? 'pending_verification'
        : 'unverified';

  const created = await VendorPaymentProfile.create(
    [
      {
        vendor: vendorUser._id,
        registrationFeePaise: 0,
        payoutEligible: true,
        bankVerificationStatus: initialVerification,
        bankVerifiedAt: initialVerification === 'verified' ? new Date() : undefined,
        bankDetails: {
          accountHolderName: vendorUser.bankDetails?.accountHolderName || vendorUser.organization || vendorUser.name,
          bankName: vendorUser.bankDetails?.bankName || '',
          accountNumberMasked: vendorUser.bankDetails?.accountNumberMasked || '',
          ifscCode: vendorUser.bankDetails?.ifscCode || '',
          upiId: vendorUser.bankDetails?.upiId || '',
          preferredMethod: vendorUser.bankDetails?.upiId && !vendorUser.bankDetails?.ifscCode ? 'upi' : 'bank_transfer'
        }
      }
    ],
    session ? { session } : {}
  );
  return created[0];
}

export async function resolveEffectiveCommissionRule({ vendorId, eventId, session = null }) {
  const [vendorRule, eventRule, platformRule, config] = await Promise.all([
    vendorId
      ? CommissionRule.findOne({ scope: 'vendor', vendor: vendorId, isActive: true }).session(session || null)
      : null,
    eventId
      ? CommissionRule.findOne({ scope: 'event', event: eventId, isActive: true }).session(session || null)
      : null,
    CommissionRule.findOne({ scope: 'platform_default', isActive: true }).session(session || null),
    getSingletonConfig()
  ]);

  return {
    resolved: resolveCommissionRulePriority({ vendorRule, eventRule, platformRule, platformConfig: config }),
    config
  };
}

export async function computeVendorBalancesFromLedger(vendorId, session = null) {
  const vendorObjectId = new mongoose.Types.ObjectId(vendorId);
  const q = LedgerEntry.find({ vendor: vendorObjectId }).select('account direction amountPaise entryType').lean();
  if (session) q.session(session);
  const entries = await q;
  return computeNetLedgerBalances(entries);
}

export async function createVendorOrderPayment({
  vendorId,
  eventId,
  payerUser,
  amountInr,
  orderType = 'vendor_order',
  orderReference = '',
  description = '',
  customerName = '',
  customerEmail = '',
  paymentMethod = 'razorpay',
  idempotencyKey = '',
  vendorTaskId = null
}) {
  const cleanIdem = String(idempotencyKey || '').trim();
  if (cleanIdem) {
    const existing = await VendorTransaction.findOne({ idempotencyKey: cleanIdem })
      .populate('vendor', 'name email organization')
      .populate('event', 'title startDate venue');
    if (existing) {
      const amountPaise = existing.grossAmountPaise;
      const orderToken = signVendorGatewayOrder(existing.gatewayOrderId, amountPaise);
      return {
        replayed: true,
        transaction: existing,
        order: {
          mode: existing.gatewayProvider === 'razorpay' ? 'razorpay_live' : 'eventra_gateway',
          keyId: env.razorpayKeyId || null,
          orderId: existing.gatewayOrderId,
          orderToken,
          paymentId: existing._id,
          transactionId: existing.transactionId,
          amount: fromPaise(amountPaise),
          amountPaise,
          currency: 'INR'
        }
      };
    }
  }

  const [vendorUser, event] = await Promise.all([
    User.findById(vendorId).select('role status verificationStatus name email organization'),
    Event.findById(eventId).select('title organizer status endDate')
  ]);
  if (!vendorUser || vendorUser.role !== ROLES.VENDOR) {
    throw new ApiError(404, 'Target vendor not found.');
  }
  if (!event) throw new ApiError(404, 'Event not found.');
  if (event.status === 'cancelled') {
    throw new ApiError(400, 'Cannot create vendor payment order for a cancelled event.');
  }

  const grossAmountPaise = toPaise(amountInr);
  if (grossAmountPaise < 100) {
    throw new ApiError(400, 'Transaction amount must be at least ₹1.00.');
  }

  const txnId = genRef('VTX');
  const rzpOrder = await tryCreateRazorpayOrder(grossAmountPaise, txnId, {
    vendorId: String(vendorUser._id),
    eventId: String(event._id),
    transactionId: txnId
  });
  const gatewayOrderId = rzpOrder?.id || `order_vtx_${crypto.randomBytes(6).toString('hex')}`;
  const orderToken = signVendorGatewayOrder(gatewayOrderId, grossAmountPaise);

  const tx = await VendorTransaction.create({
    transactionId: txnId,
    ...(cleanIdem ? { idempotencyKey: cleanIdem } : {}),
    gatewayProvider: rzpOrder ? 'razorpay' : 'eventra_gateway',
    gatewayOrderId,
    vendor: vendorUser._id,
    event: event._id,
    organizer: event.organizer,
    payer: payerUser?._id || null,
    vendorTask: vendorTaskId || undefined,
    orderType,
    orderReference: String(orderReference || txnId).trim(),
    customerName: String(customerName || payerUser?.name || '').trim(),
    customerEmail: String(customerEmail || payerUser?.email || '').trim().toLowerCase(),
    description: String(description || `${event.title} vendor order`).trim(),
    grossAmountPaise,
    paymentStatus: 'pending',
    settlementStatus: 'not_applicable',
    paymentMethod,
    statusTimeline: [
      {
        stage: 'order_created',
        label: 'Vendor Payment Order Created',
        note: `Pending capture of ₹${fromPaise(grossAmountPaise).toLocaleString('en-IN')} (${gatewayOrderId}). Commission ₹0 while pending.`,
        status: 'completed',
        timestamp: new Date()
      }
    ]
  });

  return {
    replayed: false,
    transaction: tx,
    order: {
      mode: rzpOrder ? 'razorpay_live' : 'eventra_gateway',
      keyId: env.razorpayKeyId || null,
      orderId: gatewayOrderId,
      orderToken,
      paymentId: tx._id,
      transactionId: tx.transactionId,
      amount: fromPaise(grossAmountPaise),
      amountPaise: grossAmountPaise,
      currency: 'INR'
    }
  };
}

export async function captureVendorTransaction({
  transactionId = null,
  gatewayOrderId = null,
  gatewayPaymentId = '',
  gatewaySignature = '',
  paymentMethod = 'razorpay',
  cardMeta = {},
  actorUser = null,
  sourceLabel = 'Gateway Capture'
}) {
  const cleanGatewayPayId = String(gatewayPaymentId || '').trim();
  const safeMeta = sanitizeCardMeta(cardMeta);

  if (cleanGatewayPayId) {
    const dupByGateway = await VendorTransaction.findOne({ gatewayPaymentId: cleanGatewayPayId });
    if (dupByGateway && dupByGateway.paymentStatus !== 'pending') {
      return { idempotentReplay: true, transaction: dupByGateway };
    }
  }

  return runWithTransaction(async (session) => {
    const filter = transactionId
      ? mongoose.Types.ObjectId.isValid(transactionId)
        ? { _id: transactionId }
        : { transactionId }
      : { gatewayOrderId };

    const q = VendorTransaction.findOne(filter);
    if (session) q.session(session);
    const current = await q;
    if (!current) throw new ApiError(404, 'Vendor transaction not found.');

    if (current.paymentStatus === 'succeeded' || current.paymentStatus === 'partially_refunded' || current.paymentStatus === 'refunded') {
      return { idempotentReplay: true, transaction: current };
    }
    if (['failed', 'cancelled'].includes(current.paymentStatus)) {
      throw new ApiError(409, `Cannot capture transaction in ${current.paymentStatus} state.`);
    }

    const { resolved, config } = await resolveEffectiveCommissionRule({
      vendorId: current.vendor,
      eventId: current.event,
      session
    });

    const breakdown = computeVendorTransactionBreakdown({
      grossAmountPaise: current.grossAmountPaise,
      rule: resolved,
      gatewayFeePercent: config.vendorGatewayFeePercent ?? 2,
      taxRatePercent: config.gstRatePercent ?? 18
    });

    const now = new Date();
    const resolvedPayId = cleanGatewayPayId || `pay_vtx_${crypto.randomBytes(6).toString('hex')}`;

    const locked = await VendorTransaction.findOneAndUpdate(
      { _id: current._id, paymentStatus: 'pending' },
      {
        $set: {
          paymentStatus: 'succeeded',
          settlementStatus: 'unsettled',
          gatewayPaymentId: resolvedPayId,
          gatewaySignature: String(gatewaySignature || '').trim(),
          paymentMethod: paymentMethod || current.paymentMethod || 'razorpay',
          cardBrand: safeMeta.cardBrand,
          cardLast4: safeMeta.cardLast4,
          taxAmountPaise: breakdown.taxAmountPaise,
          gatewayFeePaise: breakdown.gatewayFeePaise,
          commissionAmountPaise: breakdown.commissionAmountPaise,
          vendorNetAmountPaise: breakdown.vendorNetAmountPaise,
          commissionSnapshot: breakdown.commissionSnapshot,
          capturedAt: now
        },
        $push: {
          statusTimeline: {
            stage: 'payment_captured',
            label: `Payment Captured (${sourceLabel})`,
            note: `Gross ₹${fromPaise(breakdown.grossAmountPaise)} | Commission ₹${fromPaise(breakdown.commissionAmountPaise)} (${breakdown.commissionSnapshot.scope}) | Net ₹${fromPaise(breakdown.vendorNetAmountPaise)}`,
            status: 'completed',
            timestamp: now
          }
        }
      },
      { new: true, ...(session ? { session } : {}) }
    );

    if (!locked) {
      const fresh = await VendorTransaction.findById(current._id).session(session || null);
      return { idempotentReplay: true, transaction: fresh };
    }

    await ensureVendorPaymentProfile(locked.vendor, session);

    await postBalancedJournal({
      vendor: locked.vendor,
      event: locked.event,
      transaction: locked._id,
      idempotencyPrefix: `vtx_capture_${locked._id}`,
      session,
      lines: [
        {
          account: 'PLATFORM_CLEARING',
          direction: 'DEBIT',
          amountPaise: breakdown.grossAmountPaise,
          entryType: 'PAYMENT_CAPTURE',
          description: `Captured vendor txn ${locked.transactionId} via ${sourceLabel}`
        },
        {
          account: 'PLATFORM_COMMISSION',
          direction: 'CREDIT',
          amountPaise: breakdown.commissionAmountPaise,
          entryType: 'COMMISSION_CHARGE',
          description: `Eventra commission (${breakdown.commissionSnapshot.scope} • ${
            breakdown.commissionSnapshot.commissionType === 'fixed'
              ? `₹${fromPaise(breakdown.commissionSnapshot.fixedAmountPaise)} fixed`
              : `${breakdown.commissionSnapshot.percentageRate}%`
          }) on ${locked.transactionId}`
        },
        {
          account: 'GATEWAY_CHARGES',
          direction: 'CREDIT',
          amountPaise: breakdown.gatewayFeePaise,
          entryType: 'GATEWAY_FEE',
          description: `Gateway fee (${(breakdown.commissionSnapshot.gatewayFeeBps || 0) / 100}%) on ${locked.transactionId}`
        },
        {
          account: 'VENDOR_AVAILABLE',
          direction: 'CREDIT',
          amountPaise: breakdown.vendorNetAmountPaise,
          entryType: 'PAYMENT_CAPTURE',
          description: `Net vendor earnings credited for ${locked.transactionId}`
        }
      ]
    });

    await AuditLog.create(
      [
        {
          actor: actorUser?._id || locked.vendor,
          actorEmail: actorUser?.email || locked.customerEmail || 'system@eventra.in',
          actorRole: actorUser?.role || 'system',
          action: 'VENDOR_TRANSACTION_CAPTURED',
          targetType: 'VendorTransaction',
          targetId: locked.transactionId,
          details: `Captured ₹${fromPaise(locked.grossAmountPaise)} | Commission ₹${fromPaise(locked.commissionAmountPaise)} (${breakdown.commissionSnapshot.scope}) | Net ₹${fromPaise(locked.vendorNetAmountPaise)}`,
          newValue: {
            grossAmountPaise: locked.grossAmountPaise,
            commissionAmountPaise: locked.commissionAmountPaise,
            gatewayFeePaise: locked.gatewayFeePaise,
            vendorNetAmountPaise: locked.vendorNetAmountPaise,
            scope: breakdown.commissionSnapshot.scope
          }
        }
      ],
      session ? { session } : {}
    );

    return { idempotentReplay: false, transaction: locked };
  });
}

export async function failOrCancelVendorTransaction({
  transactionId,
  status = 'failed',
  reason = 'Payment cancelled or declined before capture.',
  actorUser = null
}) {
  if (!['failed', 'cancelled'].includes(status)) {
    throw new ApiError(400, 'Invalid failure status.');
  }

  const filter = mongoose.Types.ObjectId.isValid(transactionId) ? { _id: transactionId } : { transactionId };
  const now = new Date();
  const updated = await VendorTransaction.findOneAndUpdate(
    { ...filter, paymentStatus: 'pending' },
    {
      $set: {
        paymentStatus: status,
        settlementStatus: 'not_applicable',
        commissionAmountPaise: 0,
        gatewayFeePaise: 0,
        vendorNetAmountPaise: 0,
        failureReason: String(reason).trim(),
        ...(status === 'failed' ? { failedAt: now } : { cancelledAt: now })
      },
      $push: {
        statusTimeline: {
          stage: status === 'cancelled' ? 'payment_cancelled' : 'payment_failed',
          label: status === 'cancelled' ? 'Transaction Cancelled' : 'Transaction Failed',
          note: `${reason} (₹0 commission charged)`,
          status: 'failed',
          timestamp: now
        }
      }
    },
    { new: true }
  );

  if (!updated) {
    const current = await VendorTransaction.findOne(filter);
    if (!current) throw new ApiError(404, 'Vendor transaction not found.');
    return current;
  }

  await AuditLog.create({
    actor: actorUser?._id || updated.vendor,
    actorEmail: actorUser?.email || 'system@eventra.in',
    actorRole: actorUser?.role || 'system',
    action: status === 'cancelled' ? 'VENDOR_TRANSACTION_CANCELLED' : 'VENDOR_TRANSACTION_FAILED',
    targetType: 'VendorTransaction',
    targetId: updated.transactionId,
    details: `${status} (${reason}); ₹0 commission charged.`
  });

  return updated;
}

/**
 * Mirrors settled Organizer->Vendor contracts (RFP Escrow Release & Direct Work Order Settlements)
 * idempotently into the immutable double-entry financial ledger so Vendor Financial Dashboard
 * and Super Admin Financial Hub reflect 100% of vendor earnings from one ledger source of truth.
 */
export async function recordVendorTaskSettlementInLedger({
  task,
  payerUser = null,
  gatewayPaymentId = '',
  gatewayOrderId = '',
  utrReference = '',
  paymentMethod = 'razorpay',
  grossInr = null,
  sourceLabel = 'Contract Settlement'
}) {
  if (!task?._id || !task.vendor || !task.event) return null;
  const vendorId = task.vendor?._id || task.vendor;
  const eventId = task.event?._id || task.event;
  const idemKey = `vtask_settle_${task._id}`;

  const existing = await VendorTransaction.findOne({ idempotencyKey: idemKey });
  if (existing) return existing;

  const baseRupees = Number(grossInr ?? task.escrowAmount ?? task.netPayableAmount ?? task.sponsorshipValue ?? 0);
  const grossAmountPaise = Math.max(100, toPaise(baseRupees));

  return runWithTransaction(async (session) => {
    const again = await VendorTransaction.findOne({ idempotencyKey: idemKey }).session(session || null);
    if (again) return again;

    const { resolved, config } = await resolveEffectiveCommissionRule({ vendorId, eventId, session });
    const breakdown = computeVendorTransactionBreakdown({
      grossAmountPaise,
      rule: resolved,
      gatewayFeePercent: 0,
      taxRatePercent: config.gstRatePercent ?? 18
    });

    const profile = await ensureVendorPaymentProfile(vendorId, session);
    const now = new Date();
    const txnId = genRef('VTX');
    const payoutRef = String(utrReference || task.settlementReference || genRef('PAYOUT-VEN')).trim();

    const [createdTx] = await VendorTransaction.create(
      [
        {
          transactionId: txnId,
          idempotencyKey: idemKey,
          gatewayProvider: gatewayPaymentId ? 'razorpay' : 'escrow_settlement',
          gatewayOrderId: gatewayOrderId || undefined,
          gatewayPaymentId: gatewayPaymentId || undefined,
          vendor: vendorId,
          event: eventId,
          organizer: task.organizer?._id || task.organizer,
          payer: payerUser?._id || task.organizer?._id || task.organizer,
          vendorTask: task._id,
          orderType: task.contractType === 'rfp_escrow' ? 'rfp_escrow' : 'work_order',
          orderReference: task.invoiceNumber || task.boothCode || txnId,
          customerName: task.organizer?.organization || task.organizer?.name || payerUser?.name || 'Event Organizer',
          customerEmail: task.organizer?.email || payerUser?.email || '',
          description: task.deliverableTitle,
          grossAmountPaise: breakdown.grossAmountPaise,
          taxAmountPaise: breakdown.taxAmountPaise,
          gatewayFeePaise: breakdown.gatewayFeePaise,
          commissionAmountPaise: breakdown.commissionAmountPaise,
          vendorNetAmountPaise: breakdown.vendorNetAmountPaise,
          commissionSnapshot: breakdown.commissionSnapshot,
          paymentStatus: 'succeeded',
          settlementStatus: 'settled',
          paymentMethod,
          capturedAt: now,
          statusTimeline: [
            {
              stage: 'payment_captured',
              label: sourceLabel,
              note: `Contract ${task.boothCode} settled (${payoutRef})`,
              status: 'completed',
              timestamp: now
            }
          ]
        }
      ],
      session ? { session } : {}
    );

    const [createdPayout] = await VendorPayout.create(
      [
        {
          payoutReference: payoutRef.startsWith('PAYOUT-') ? payoutRef : genRef('PAYOUT-VEN'),
          idempotencyKey: `payout_${idemKey}`,
          vendor: vendorId,
          eventIds: [eventId],
          transactionIds: [createdTx._id],
          grossEarnedPaise: breakdown.grossAmountPaise,
          commissionDeductedPaise: breakdown.commissionAmountPaise,
          recoverableDeductedPaise: 0,
          netPayoutPaise: Math.max(1, breakdown.vendorNetAmountPaise),
          payoutMethod: profile.bankDetails?.preferredMethod === 'upi' ? 'upi' : 'bank_transfer',
          destinationSnapshot: profile.bankDetails || {},
          status: 'completed',
          utrReference: payoutRef,
          notes: `${sourceLabel} for "${task.deliverableTitle}"`,
          requestedBy: vendorId,
          approvedBy: payerUser?._id,
          processedBy: payerUser?._id,
          requestedAt: now,
          approvedAt: now,
          processedAt: now,
          completedAt: now
        }
      ],
      session ? { session } : {}
    );

    await VendorTransaction.updateOne(
      { _id: createdTx._id },
      { $set: { payout: createdPayout._id } },
      session ? { session } : {}
    );

    await postBalancedJournal({
      vendor: vendorId,
      event: eventId,
      transaction: createdTx._id,
      payout: createdPayout._id,
      idempotencyPrefix: `vtask_${task._id}`,
      session,
      lines: [
        {
          account: 'PLATFORM_CLEARING',
          direction: 'DEBIT',
          amountPaise: breakdown.grossAmountPaise,
          entryType: 'PAYMENT_CAPTURE',
          description: `${sourceLabel} receipt for ${task.deliverableTitle}`
        },
        {
          account: 'PLATFORM_COMMISSION',
          direction: 'CREDIT',
          amountPaise: breakdown.commissionAmountPaise,
          entryType: 'COMMISSION_CHARGE',
          description: `Eventra commission (${breakdown.commissionSnapshot.scope}) on ${createdTx.transactionId}`
        },
        {
          account: 'VENDOR_AVAILABLE',
          direction: 'CREDIT',
          amountPaise: breakdown.vendorNetAmountPaise,
          entryType: 'PAYMENT_CAPTURE',
          description: `Earned balance for ${createdTx.transactionId}`
        },
        {
          account: 'VENDOR_AVAILABLE',
          direction: 'DEBIT',
          amountPaise: breakdown.vendorNetAmountPaise,
          entryType: 'PAYOUT_REQUEST',
          description: `Settlement lock ${createdPayout.payoutReference}`
        },
        {
          account: 'VENDOR_PENDING_PAYOUT',
          direction: 'CREDIT',
          amountPaise: breakdown.vendorNetAmountPaise,
          entryType: 'PAYOUT_REQUEST',
          description: `Pending payout ${createdPayout.payoutReference}`
        },
        {
          account: 'VENDOR_PENDING_PAYOUT',
          direction: 'DEBIT',
          amountPaise: breakdown.vendorNetAmountPaise,
          entryType: 'PAYOUT_SETTLED',
          description: `Released payout ${payoutRef}`
        },
        {
          account: 'VENDOR_PAID_OUT',
          direction: 'CREDIT',
          amountPaise: breakdown.vendorNetAmountPaise,
          entryType: 'PAYOUT_SETTLED',
          description: `Paid to vendor bank (${payoutRef})`
        }
      ]
    });

    return createdTx;
  });
}

export async function requestVendorPayout({
  vendorId,
  requestedByUser,
  amountInr = null,
  idempotencyKey = '',
  notes = ''
}) {
  const cleanIdem = String(idempotencyKey || '').trim();
  if (cleanIdem) {
    const existing = await VendorPayout.findOne({ idempotencyKey: cleanIdem });
    if (existing) return existing;
  }

  return runWithTransaction(async (session) => {
    const profile = await ensureVendorPaymentProfile(vendorId, session);
    if (!profile.payoutEligible) {
      throw new ApiError(
        403,
        `Payout eligibility is currently suspended by Super Admin${profile.suspensionReason ? `: ${profile.suspensionReason}` : '.'}`
      );
    }
    if (profile.bankVerificationStatus !== 'verified') {
      throw new ApiError(
        400,
        'Verified corporate bank account or UPI details are required before requesting payouts.'
      );
    }

    const activeOpen = await VendorPayout.findOne({
      vendor: vendorId,
      status: { $in: ['requested', 'approved', 'processing'] }
    }).session(session || null);
    if (activeOpen) {
      throw new ApiError(409, `A payout request (${activeOpen.payoutReference}) is already in progress.`);
    }

    const balances = await computeVendorBalancesFromLedger(vendorId, session);
    const config = await getSingletonConfig();
    const minPaise = Math.max(profile.minimumPayoutPaise || 10000, toPaise(config.vendorMinPayoutInr || 100));

    if (balances.availableBalancePaise <= 0) {
      throw new ApiError(
        400,
        balances.recoverableDebtPaise > 0
          ? `Available balance is ₹0 after ₹${fromPaise(balances.recoverableDebtPaise)} recoverable refund adjustment.`
          : 'No available vendor balance to withdraw.'
      );
    }

    const requestedPaise =
      amountInr !== null && amountInr !== undefined && Number(amountInr) > 0
        ? toPaise(amountInr)
        : balances.availableBalancePaise;

    if (requestedPaise > balances.availableBalancePaise) {
      throw new ApiError(
        400,
        `Requested payout ₹${fromPaise(requestedPaise)} exceeds withdrawable balance ₹${fromPaise(balances.availableBalancePaise)}.`
      );
    }
    if (requestedPaise < minPaise) {
      throw new ApiError(400, `Minimum payout withdrawal is ₹${fromPaise(minPaise)}.`);
    }

    const unsettledTxns = await VendorTransaction.find({
      vendor: vendorId,
      paymentStatus: { $in: ['succeeded', 'partially_refunded'] },
      settlementStatus: 'unsettled'
    })
      .sort({ capturedAt: 1 })
      .session(session || null);

    const recoverableOffsetPaise = Math.min(balances.recoverableDebtPaise, balances.availableBeforeRecoveryPaise);
    const payoutRef = genRef('PAYOUT-VEN');
    const eventSet = new Set();
    let grossEarnedPaise = 0;
    let commissionDeductedPaise = 0;
    const txIds = [];

    for (const tx of unsettledTxns) {
      txIds.push(tx._id);
      if (tx.event) eventSet.add(tx.event);
      grossEarnedPaise += tx.grossAmountPaise;
      commissionDeductedPaise += tx.commissionAmountPaise;
    }

    const [payout] = await VendorPayout.create(
      [
        {
          payoutReference: payoutRef,
          ...(cleanIdem ? { idempotencyKey: cleanIdem } : {}),
          vendor: vendorId,
          eventIds: [...eventSet],
          transactionIds: txIds,
          grossEarnedPaise,
          commissionDeductedPaise,
          recoverableDeductedPaise: recoverableOffsetPaise,
          netPayoutPaise: requestedPaise,
          payoutMethod: profile.bankDetails?.preferredMethod === 'upi' ? 'upi' : 'bank_transfer',
          destinationSnapshot: {
            accountHolderName: profile.bankDetails?.accountHolderName || '',
            bankName: profile.bankDetails?.bankName || '',
            accountNumberMasked: profile.bankDetails?.accountNumberMasked || '',
            ifscCode: profile.bankDetails?.ifscCode || '',
            upiId: profile.bankDetails?.upiId || ''
          },
          status: 'requested',
          notes: String(notes || '').trim(),
          requestedBy: requestedByUser?._id || vendorId,
          requestedAt: new Date()
        }
      ],
      session ? { session } : {}
    );

    const journalLines = [];
    if (recoverableOffsetPaise > 0) {
      journalLines.push(
        {
          account: 'VENDOR_AVAILABLE',
          direction: 'DEBIT',
          amountPaise: recoverableOffsetPaise,
          entryType: 'RECOVERABLE_OFFSET',
          description: `Offset prior refund recoverable balance on ${payoutRef}`
        },
        {
          account: 'VENDOR_RECOVERABLE',
          direction: 'CREDIT',
          amountPaise: recoverableOffsetPaise,
          entryType: 'RECOVERABLE_OFFSET',
          description: `Recovered debt cleared on ${payoutRef}`
        }
      );
    }

    journalLines.push(
      {
        account: 'VENDOR_AVAILABLE',
        direction: 'DEBIT',
        amountPaise: requestedPaise,
        entryType: 'PAYOUT_REQUEST',
        description: `Reserved payout balance for ${payoutRef}`
      },
      {
        account: 'VENDOR_PENDING_PAYOUT',
        direction: 'CREDIT',
        amountPaise: requestedPaise,
        entryType: 'PAYOUT_REQUEST',
        description: `Pending settlement ${payoutRef}`
      }
    );

    await postBalancedJournal({
      vendor: vendorId,
      payout: payout._id,
      idempotencyPrefix: `vpay_req_${payout._id}`,
      session,
      lines: journalLines
    });

    if (txIds.length) {
      await VendorTransaction.updateMany(
        { _id: { $in: txIds }, settlementStatus: 'unsettled' },
        { $set: { settlementStatus: 'pending_payout', payout: payout._id } },
        session ? { session } : {}
      );
    }

    await AuditLog.create(
      [
        {
          actor: requestedByUser?._id || vendorId,
          actorEmail: requestedByUser?.email || 'vendor@eventra.in',
          actorRole: requestedByUser?.role || ROLES.VENDOR,
          action: 'VENDOR_PAYOUT_REQUESTED_LEDGER',
          targetType: 'VendorPayout',
          targetId: payoutRef,
          details: `Requested payout ₹${fromPaise(requestedPaise)} (recoverable offset ₹${fromPaise(recoverableOffsetPaise)})`,
          newValue: { netPayoutPaise: requestedPaise, recoverableOffsetPaise }
        }
      ],
      session ? { session } : {}
    );

    return payout;
  });
}

async function tryExecuteRazorpayXPayout(payout) {
  if (!env.razorpayKeyId || !env.razorpayKeySecret || !process.env.RAZORPAYX_ACCOUNT_NUMBER) {
    return null;
  }
  const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
  const res = await fetch('https://api.razorpay.com/v1/payouts', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Basic ${auth}`,
      'X-Payout-Idempotency': payout.payoutReference
    },
    body: JSON.stringify({
      account_number: process.env.RAZORPAYX_ACCOUNT_NUMBER,
      amount: payout.netPayoutPaise,
      currency: 'INR',
      mode: payout.payoutMethod === 'upi' ? 'UPI' : 'NEFT',
      purpose: 'payout',
      queue_if_low_balance: true,
      reference_id: payout.payoutReference,
      narration: `Eventra Vendor Settlement ${payout.payoutReference}`
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(502, data?.error?.description || 'RazorpayX payout execution declined.');
  }
  return data;
}

export async function processVendorPayoutDecision({
  payoutId,
  action,
  utrReference = '',
  failureReason = '',
  notes = '',
  adminUser
}) {
  if (!['approve', 'complete', 'execute_razorpayx', 'fail', 'reject'].includes(action)) {
    throw new ApiError(400, 'Invalid payout action.');
  }

  return runWithTransaction(async (session) => {
    const q = VendorPayout.findById(payoutId);
    if (session) q.session(session);
    const payout = await q;
    if (!payout) throw new ApiError(404, 'Payout record not found.');

    if (payout.status === 'completed') {
      throw new ApiError(400, 'This payout has already been settled and cannot be processed twice.');
    }
    if (['failed', 'rejected', 'cancelled'].includes(payout.status)) {
      throw new ApiError(400, `Cannot modify payout in terminal state: ${payout.status}.`);
    }

    const now = new Date();
    if (action === 'approve') {
      payout.status = 'approved';
      payout.approvedBy = adminUser._id;
      payout.approvedAt = now;
      if (notes) payout.notes = String(notes).trim();
      await payout.save(session ? { session } : {});

      await AuditLog.create(
        [
          {
            actor: adminUser._id,
            actorEmail: adminUser.email,
            actorRole: adminUser.role,
            action: 'VENDOR_PAYOUT_APPROVED',
            targetType: 'VendorPayout',
            targetId: payout.payoutReference,
            details: `Approved vendor payout ₹${fromPaise(payout.netPayoutPaise)}`
          }
        ],
        session ? { session } : {}
      );
      return payout;
    }

    if (action === 'fail' || action === 'reject') {
      const prevStatus = payout.status;
      payout.status = action === 'reject' ? 'rejected' : 'failed';
      payout.failedAt = now;
      payout.processedBy = adminUser._id;
      payout.processedAt = now;
      payout.failureReason = action === 'fail' ? String(failureReason || 'Bank settlement failed').trim() : '';
      payout.rejectionReason = action === 'reject' ? String(failureReason || 'Rejected by Super Admin').trim() : '';
      await payout.save(session ? { session } : {});

      await postBalancedJournal({
        vendor: payout.vendor,
        payout: payout._id,
        idempotencyPrefix: `vpay_rev_${payout._id}`,
        session,
        lines: [
          {
            account: 'VENDOR_PENDING_PAYOUT',
            direction: 'DEBIT',
            amountPaise: payout.netPayoutPaise,
            entryType: 'PAYOUT_FAILED_REVERSAL',
            description: `Released pending lock after payout ${payout.status} (${payout.payoutReference})`
          },
          {
            account: 'VENDOR_AVAILABLE',
            direction: 'CREDIT',
            amountPaise: payout.netPayoutPaise,
            entryType: 'PAYOUT_FAILED_REVERSAL',
            description: `Restored available balance from ${payout.payoutReference}`
          }
        ]
      });

      if (payout.transactionIds?.length) {
        await VendorTransaction.updateMany(
          { _id: { $in: payout.transactionIds }, settlementStatus: 'pending_payout' },
          { $set: { settlementStatus: 'unsettled', payout: null } },
          session ? { session } : {}
        );
      }

      await Notification.create(
        [
          {
            user: payout.vendor,
            title: `Vendor Payout ${action === 'reject' ? 'Rejected' : 'Failed'}`,
            message: `${payout.payoutReference} (₹${fromPaise(payout.netPayoutPaise).toLocaleString('en-IN')}) was returned to your available balance. ${failureReason || ''}`,
            type: 'vendor',
            link: '/dashboard'
          }
        ],
        session ? { session } : {}
      );

      await AuditLog.create(
        [
          {
            actor: adminUser._id,
            actorEmail: adminUser.email,
            actorRole: adminUser.role,
            action: `VENDOR_PAYOUT_${action.toUpperCase()}`,
            targetType: 'VendorPayout',
            targetId: payout.payoutReference,
            previousValue: { status: prevStatus },
            newValue: { status: payout.status, reason: failureReason },
            details: `Payout ${payout.payoutReference} ${payout.status}; restored ₹${fromPaise(payout.netPayoutPaise)}`
          }
        ],
        session ? { session } : {}
      );

      return payout;
    }

    // action === 'complete' | 'execute_razorpayx'
    const profile = await ensureVendorPaymentProfile(payout.vendor, session);
    if (!profile.payoutEligible) {
      throw new ApiError(403, 'Vendor payouts are currently suspended. Reactivate payout eligibility first.');
    }

    let rzpPayout = null;
    if (action === 'execute_razorpayx') {
      rzpPayout = await tryExecuteRazorpayXPayout(payout);
    }

    const finalUtr =
      rzpPayout?.utr ||
      String(utrReference || '').trim() ||
      `UTR-VND-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const locked = await VendorPayout.findOneAndUpdate(
      { _id: payout._id, status: { $in: ['requested', 'approved', 'processing'] } },
      {
        $set: {
          status: 'completed',
          payoutMethod: rzpPayout ? 'razorpayx' : payout.payoutMethod,
          gatewayPayoutId: rzpPayout?.id || payout.gatewayPayoutId,
          utrReference: finalUtr,
          processedBy: adminUser._id,
          approvedBy: payout.approvedBy || adminUser._id,
          approvedAt: payout.approvedAt || now,
          processedAt: now,
          completedAt: now,
          ...(notes ? { notes: String(notes).trim() } : {})
        }
      },
      { new: true, ...(session ? { session } : {}) }
    );
    if (!locked) {
      throw new ApiError(409, 'Payout settlement already processed concurrently.');
    }

    await postBalancedJournal({
      vendor: locked.vendor,
      payout: locked._id,
      idempotencyPrefix: `vpay_done_${locked._id}`,
      session,
      lines: [
        {
          account: 'VENDOR_PENDING_PAYOUT',
          direction: 'DEBIT',
          amountPaise: locked.netPayoutPaise,
          entryType: 'PAYOUT_SETTLED',
          description: `Confirmed payout settlement ${locked.payoutReference} (${finalUtr})`
        },
        {
          account: 'VENDOR_PAID_OUT',
          direction: 'CREDIT',
          amountPaise: locked.netPayoutPaise,
          entryType: 'PAYOUT_SETTLED',
          description: `Disbursed via ${locked.payoutMethod} (${finalUtr})`
        }
      ]
    });

    if (locked.transactionIds?.length) {
      await VendorTransaction.updateMany(
        { _id: { $in: locked.transactionIds } },
        { $set: { settlementStatus: 'settled', payout: locked._id } },
        session ? { session } : {}
      );
    }

    await Notification.create(
      [
        {
          user: locked.vendor,
          title: `Vendor Payout Settled (${finalUtr})`,
          message: `₹${fromPaise(locked.netPayoutPaise).toLocaleString('en-IN')} for ${locked.payoutReference} has been settled to your bank account.`,
          type: 'vendor',
          link: '/dashboard'
        }
      ],
      session ? { session } : {}
    );

    await AuditLog.create(
      [
        {
          actor: adminUser._id,
          actorEmail: adminUser.email,
          actorRole: adminUser.role,
          action: 'VENDOR_PAYOUT_COMPLETED',
          targetType: 'VendorPayout',
          targetId: locked.payoutReference,
          newValue: { utrReference: finalUtr, netPayoutPaise: locked.netPayoutPaise },
          details: `Settled vendor payout ₹${fromPaise(locked.netPayoutPaise)} (${finalUtr})`
        }
      ],
      session ? { session } : {}
    );

    return locked;
  });
}

export async function processVendorRefund({
  transactionId,
  refundAmountInr = null,
  reason = 'Approved vendor refund',
  isDispute = false,
  idempotencyKey = '',
  gatewayRefundId = '',
  skipGatewayApi = false,
  actorUser = null
}) {
  const cleanIdem = String(idempotencyKey || '').trim();
  if (cleanIdem) {
    const existingByIdem = await VendorRefund.findOne({ idempotencyKey: cleanIdem });
    if (existingByIdem) {
      const tx = await VendorTransaction.findById(existingByIdem.transaction);
      return { idempotentReplay: true, refund: existingByIdem, transaction: tx };
    }
  }
  const cleanGatewayRefundId = String(gatewayRefundId || '').trim();
  if (cleanGatewayRefundId) {
    const existingByGw = await VendorRefund.findOne({ gatewayRefundId: cleanGatewayRefundId });
    if (existingByGw) {
      const tx = await VendorTransaction.findById(existingByGw.transaction);
      return { idempotentReplay: true, refund: existingByGw, transaction: tx };
    }
  }

  return runWithTransaction(async (session) => {
    const filter = mongoose.Types.ObjectId.isValid(transactionId) ? { _id: transactionId } : { transactionId };
    const tx = await VendorTransaction.findOne(filter).session(session || null);
    if (!tx) throw new ApiError(404, 'Vendor transaction not found.');

    if (!['succeeded', 'partially_refunded'].includes(tx.paymentStatus)) {
      throw new ApiError(400, `Cannot refund transaction in ${tx.paymentStatus} status.`);
    }

    const remainingGrossPaise = tx.grossAmountPaise - (tx.refundedAmountPaise || 0);
    if (remainingGrossPaise <= 0) {
      throw new ApiError(400, 'This transaction has already been fully refunded.');
    }

    const reqRefundPaise =
      refundAmountInr !== null && refundAmountInr !== undefined && Number(refundAmountInr) > 0
        ? toPaise(refundAmountInr)
        : remainingGrossPaise;

    if (reqRefundPaise <= 0 || reqRefundPaise > remainingGrossPaise) {
      throw new ApiError(
        400,
        `Refund amount must be between ₹0.01 and remaining refundable ₹${fromPaise(remainingGrossPaise)}.`
      );
    }

    const split = computeProportionalRefundSplit({ transaction: tx, refundAmountPaise: reqRefundPaise });

    let liveGatewayRefundId = cleanGatewayRefundId;
    if (
      !skipGatewayApi &&
      !liveGatewayRefundId &&
      tx.gatewayProvider === 'razorpay' &&
      env.razorpayKeyId &&
      env.razorpayKeySecret &&
      /^pay_[A-Za-z0-9]{10,}$/.test(tx.gatewayPaymentId || '')
    ) {
      const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
      const rzpRes = await fetch(`https://api.razorpay.com/v1/payments/${tx.gatewayPaymentId}/refund`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` },
        body: JSON.stringify({
          amount: reqRefundPaise,
          notes: { reason: String(reason).slice(0, 120), transactionId: tx.transactionId }
        })
      });
      const rzpJson = await rzpRes.json().catch(() => ({}));
      if (!rzpRes.ok) {
        throw new ApiError(400, rzpJson?.error?.description || 'Razorpay Refund API declined this refund.');
      }
      liveGatewayRefundId = rzpJson?.id || '';
    }

    const balances = await computeVendorBalancesFromLedger(tx.vendor, session);
    const availBefore = balances.availableBeforeRecoveryPaise;
    const deductedFromAvailablePaise = Math.min(availBefore, split.vendorNetReversalPaise);
    const recoverableDebtAddedPaise = Math.max(0, split.vendorNetReversalPaise - deductedFromAvailablePaise);

    const now = new Date();
    const refundRef = genRef('VRFD');

    const [createdRefund] = await VendorRefund.create(
      [
        {
          refundReference: refundRef,
          ...(cleanIdem ? { idempotencyKey: cleanIdem } : {}),
          transaction: tx._id,
          vendor: tx.vendor,
          event: tx.event,
          gatewayRefundId: liveGatewayRefundId,
          refundType: split.refundType,
          refundAmountPaise: split.refundAmountPaise,
          commissionReversedPaise: split.commissionReversedPaise,
          gatewayFeeAdjustedPaise: split.gatewayFeeAdjustedPaise,
          vendorNetReversalPaise: split.vendorNetReversalPaise,
          deductedFromAvailablePaise,
          recoverableDebtAddedPaise,
          status: 'processed',
          isDispute: Boolean(isDispute),
          disputeStatus: isDispute ? 'resolved_refunded' : 'none',
          reason: String(reason || 'Approved refund').trim(),
          initiatedBy: actorUser?._id,
          processedBy: actorUser?._id,
          processedAt: now
        }
      ],
      session ? { session } : {}
    );

    await postBalancedJournal({
      vendor: tx.vendor,
      event: tx.event,
      transaction: tx._id,
      refund: createdRefund._id,
      idempotencyPrefix: `vref_${createdRefund._id}`,
      session,
      lines: [
        {
          account: 'REFUND_LIABILITY',
          direction: 'CREDIT',
          amountPaise: split.refundAmountPaise,
          entryType: 'REFUND_PRINCIPAL',
          description: `${split.refundType} refund ${refundRef} on ${tx.transactionId}`
        },
        {
          account: 'PLATFORM_COMMISSION',
          direction: 'DEBIT',
          amountPaise: split.commissionReversedPaise,
          entryType: 'COMMISSION_REVERSAL',
          description: `Commission reversed on refund ${refundRef}`
        },
        {
          account: 'GATEWAY_CHARGES',
          direction: 'DEBIT',
          amountPaise: split.gatewayFeeAdjustedPaise,
          entryType: 'GATEWAY_FEE_ADJUSTMENT',
          description: `Gateway fee adjustment on refund ${refundRef}`
        },
        {
          account: 'VENDOR_AVAILABLE',
          direction: 'DEBIT',
          amountPaise: deductedFromAvailablePaise,
          entryType: 'REFUND_PRINCIPAL',
          description: `Vendor balance debited for refund ${refundRef}`
        },
        {
          account: 'VENDOR_RECOVERABLE',
          direction: 'DEBIT',
          amountPaise: recoverableDebtAddedPaise,
          entryType: 'RECOVERABLE_CHARGE',
          description: `Recoverable balance recorded (post-payout refund) for ${refundRef}`
        }
      ]
    });

    const updatedTx = await VendorTransaction.findByIdAndUpdate(
      tx._id,
      {
        $set: {
          refundedAmountPaise: split.newCumulativeRefundedPaise,
          reversedCommissionPaise: (tx.reversedCommissionPaise || 0) + split.commissionReversedPaise,
          reversedGatewayFeePaise: (tx.reversedGatewayFeePaise || 0) + split.gatewayFeeAdjustedPaise,
          paymentStatus: split.isFullyRefunded ? 'refunded' : 'partially_refunded',
          ...(split.isFullyRefunded && tx.settlementStatus === 'unsettled' ? { settlementStatus: 'reversed' } : {})
        },
        $push: {
          statusTimeline: {
            stage: split.isFullyRefunded ? 'refunded' : 'partially_refunded',
            label: `${split.refundType === 'full' ? 'Full' : 'Partial'} Refund Processed (${refundRef})`,
            note: `Refund ₹${fromPaise(split.refundAmountPaise)} | Commission Reversed ₹${fromPaise(split.commissionReversedPaise)}${
              recoverableDebtAddedPaise > 0
                ? ` | Recoverable Balance Added ₹${fromPaise(recoverableDebtAddedPaise)}`
                : ''
            }`,
            status: 'completed',
            timestamp: now
          }
        }
      },
      { new: true, ...(session ? { session } : {}) }
    );

    await Notification.create(
      [
        {
          user: tx.vendor,
          title: `Refund Processed (${refundRef})`,
          message: `₹${fromPaise(split.refundAmountPaise).toLocaleString('en-IN')} refunded on ${tx.transactionId}. Commission reversed: ₹${fromPaise(split.commissionReversedPaise).toLocaleString('en-IN')}.${
            recoverableDebtAddedPaise > 0
              ? ` Recoverable adjustment ₹${fromPaise(recoverableDebtAddedPaise).toLocaleString('en-IN')} will offset future earnings.`
              : ''
          }`,
          type: 'vendor',
          link: '/dashboard'
        }
      ],
      session ? { session } : {}
    );

    await AuditLog.create(
      [
        {
          actor: actorUser?._id || tx.vendor,
          actorEmail: actorUser?.email || 'system@eventra.in',
          actorRole: actorUser?.role || 'system',
          action: 'VENDOR_REFUND_PROCESSED',
          targetType: 'VendorRefund',
          targetId: refundRef,
          details: `Refund ₹${fromPaise(split.refundAmountPaise)} on ${tx.transactionId}; commission reversed ₹${fromPaise(split.commissionReversedPaise)}; recoverable debt +₹${fromPaise(recoverableDebtAddedPaise)}`,
          newValue: split
        }
      ],
      session ? { session } : {}
    );

    return { idempotentReplay: false, refund: createdRefund, transaction: updatedTx };
  });
}
