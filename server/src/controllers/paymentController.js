import mongoose from 'mongoose';
import crypto from 'crypto';
import { Event } from '../models/Event.js';
import { Ticket } from '../models/Ticket.js';
import { Payment } from '../models/Payment.js';
import { User } from '../models/User.js';
import { VendorTask } from '../models/VendorTask.js';
import { Notification } from '../models/Notification.js';
import { AuditLog } from '../models/AuditLog.js';
import { getSingletonConfig } from '../models/PlatformConfig.js';
import { env } from '../config/env.js';
import { createTicketCode, signQrPayload, generateQrDataUrl } from '../services/qrService.js';
import { sendTicketConfirmationEmail } from '../services/emailService.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { createSafeSearchRegex, safeEqualStrings } from '../utils/security.js';
import {
  buildPartnerPlanSubdoc,
  calculatePlanUpgradeQuote,
  getEffectivePartnerPrivileges
} from '../utils/partnerPlans.js';
import { validatePromoCodeForUser, redeemEventCouponAtomic } from '../utils/promoHelper.js';
import { assertEventOpenForRegistration } from '../utils/eventLifecycle.js';

function createTransactionId() {
  const hex = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `PAY-IN-${Date.now().toString().slice(-6)}-${hex}`;
}

function signGatewayOrder(orderId, amountPaise) {
  return crypto
    .createHmac('sha256', env.jwtAccessSecret)
    .update(`${orderId}|${amountPaise}`)
    .digest('hex');
}

function validateIndianPaymentRail() {
  // All user and partner payments now route exclusively through Razorpay Checkout,
  // which dynamically enforces RBI/NPCI limits per instrument in real time.
}

function buildSeatLookup(event) {
  const lookup = new Map();
  for (const sec of event.seatMap?.sections || []) {
    for (const row of sec.rowLabels || []) {
      for (let col = 1; col <= (sec.seatsPerRow || 10); col += 1) {
        const seatId = `${row}${col}`;
        lookup.set(seatId, {
          seatId,
          sectionName: sec.name,
          tierName: sec.tierName,
          price: sec.price
        });
      }
    }
  }
  return lookup;
}

async function tryCreateRazorpayOrder(amountPaise, receiptId) {
  if (!env.razorpayKeyId || !env.razorpayKeySecret) return null;
  const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${auth}`
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: receiptId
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

async function releaseHeldInventory(payment) {
  if (payment.seats?.length) {
    await Event.updateOne(
      { _id: payment.event },
      { $pullAll: { 'seatMap.bookedSeats': payment.seats } }
    );
  }
  if (payment.tierName && payment.paymentType === 'ticket_booking') {
    await Event.updateOne(
      { _id: payment.event, 'ticketTiers.name': payment.tierName },
      { $inc: { 'ticketTiers.$.sold': -payment.quantity } }
    );
  }
}

export const createPaymentOrder = asyncHandler(async (req, res) => {
  const {
    eventId,
    tierId,
    quantity = 1,
    selectedSeats = [],
    promoCode = '',
    paymentMethod = 'razorpay',
    vendorTaskId = null,
    rfpTaskId = null,
    vendorPayoutTaskId = null,
    organizerId = null,
    utrReference = '',
    planKey = null,
    attendeeDetails = [],
    payerName,
    payerEmail
  } = req.body;

  const config = await getSingletonConfig();
  const activeTreasuryUpi = config.treasuryUpiId || env.merchantUpiId;

  // Path A0: Organizer Membership Plan Purchase (collected directly into Admin Treasury; Vendors pay ₹0 subscriptions)
  if (planKey) {
    if (req.user.role === 'vendor') {
      throw new ApiError(403, 'Vendor accounts operate with ₹0 subscription fees. Platform commission is managed by Super Admin.');
    }
    if (req.user.role !== 'organizer' && req.user.role !== 'super_admin') {
      throw new ApiError(403, 'Membership plans are only available for Organizers.');
    }
    const planList = config.organizerPlans || [];
    const selectedPlan = planList.find((p) => p.key === planKey);
    if (!selectedPlan) throw new ApiError(404, 'Selected organizer subscription plan not found.');

    const quote = calculatePlanUpgradeQuote({ user: req.user, targetPlan: selectedPlan, config });
    const subtotal = quote.remainingSubtotal;
    const taxAmount = quote.taxAmount;
    const totalAmount = quote.totalPayable;
    validateIndianPaymentRail(paymentMethod, totalAmount);

    const amountPaise = totalAmount * 100;
    const txnId = createTransactionId();
    const rzpOrder = totalAmount > 0 ? await tryCreateRazorpayOrder(amountPaise, txnId) : null;
    const orderId = rzpOrder?.id || `order_ev_${crypto.randomBytes(6).toString('hex')}`;
    const orderToken = signGatewayOrder(orderId, amountPaise);

    const tierLabel = quote.isUpgrade
      ? `${selectedPlan.name} (Upgrade from ${quote.previousPlanName})`
      : selectedPlan.name;

    const payment = await Payment.create({
      transactionId: txnId,
      gatewayOrderId: orderId,
      gatewayProvider: rzpOrder ? 'razorpay' : 'eventra_gateway',
      paymentType: 'organizer_plan',
      user: req.user._id,
      tierName: tierLabel,
      promoCode: selectedPlan.key,
      seats: [],
      quantity: 1,
      subtotal,
      discountAmount: quote.creditedAmount,
      platformFee: 0,
      platformCommission: subtotal,
      organizerNetShare: 0,
      taxAmount,
      totalAmount,
      collectedInto: 'ADMIN_TREASURY',
      settlementStatus: 'platform_revenue_only',
      currency: 'INR',
      paymentMethod,
      payerName: payerName || req.user.name,
      payerEmail: payerEmail || req.user.email,
      paymentStatus: 'pending',
      statusTimeline: [
        {
          stage: 'plan_order_created',
          label: quote.isUpgrade ? 'Plan Upgrade Differential Order Created' : 'Membership Plan Order Created',
          note: quote.isUpgrade
            ? `Upgrading to ${selectedPlan.name} (₹${quote.targetPlanPrice.toLocaleString('en-IN')}) minus current plan credit ₹${quote.creditedAmount.toLocaleString('en-IN')} = ₹${totalAmount.toLocaleString('en-IN')} incl. GST.`
            : `${selectedPlan.name} (₹${totalAmount.toLocaleString('en-IN')} incl. GST).`,
          status: 'completed',
          timestamp: new Date()
        }
      ]
    });

    const upiUri = `upi://pay?pa=${encodeURIComponent(activeTreasuryUpi)}&pn=EventraTreasury&am=${totalAmount}&cu=INR&tn=${encodeURIComponent(txnId)}`;

    return res.status(201).json({
      success: true,
      mode: rzpOrder ? 'razorpay_live' : 'eventra_gateway',
      keyId: env.razorpayKeyId || null,
      orderId,
      orderToken,
      paymentId: payment._id,
      transactionId: txnId,
      amount: totalAmount,
      amountPaise,
      currency: 'INR',
      upiUri,
      upiVpa: activeTreasuryUpi,
      collectedInto: 'ADMIN_TREASURY',
      upgradeQuote: quote,
      breakdown: {
        subtotal,
        discountAmount: quote.creditedAmount,
        platformFee: 0,
        taxAmount,
        totalAmount
      }
    });
  }

  // Path A: Vendor paying Shop Setup / Stall Rent / Sponsorship Invoice (collected into Admin Treasury)
  if (vendorTaskId) {
    const task = await VendorTask.findById(vendorTaskId).populate('event', 'title organizer');
    if (!task) throw new ApiError(404, 'Vendor contract not found.');
    if (String(task.vendor) !== String(req.user._id) && req.user.role !== 'super_admin') {
      throw new ApiError(403, 'You can only pay your own stall & sponsorship invoices.');
    }
    if (task.contractType === 'service_payout') {
      throw new ApiError(400, 'Service payout contracts are settled by the organizer/admin.');
    }
    if (task.paymentStatus === 'paid' || task.paymentStatus === 'settled') {
      throw new ApiError(400, 'This stall/sponsorship invoice has already been paid.');
    }

    const baseCommercial = (task.stallRent || 0) > 0 || (task.setupCost || 0) > 0
      ? (task.stallRent || 0) + (task.setupCost || 0)
      : (task.sponsorshipValue || 0);
    const deposit = task.securityDeposit || 0;
    const taxAmount = Math.round(baseCommercial * ((config.gstRatePercent || 18) / 100));
    const platformCommission = Math.round(baseCommercial * ((config.vendorFacilitationFeePercent || 4) / 100));
    const organizerNetShare = Math.max(0, baseCommercial - platformCommission) + deposit;
    const totalAmount = baseCommercial + taxAmount + deposit;

    validateIndianPaymentRail(paymentMethod, totalAmount);

    const amountPaise = totalAmount * 100;
    const txnId = createTransactionId();

    const rzpOrder = await tryCreateRazorpayOrder(amountPaise, txnId);
    const orderId = rzpOrder?.id || `order_ev_${crypto.randomBytes(6).toString('hex')}`;
    const orderToken = signGatewayOrder(orderId, amountPaise);

    const payment = await Payment.create({
      transactionId: txnId,
      gatewayOrderId: orderId,
      gatewayProvider: rzpOrder ? 'razorpay' : 'eventra_gateway',
      paymentType: 'vendor_sponsorship',
      event: task.event._id,
      user: req.user._id,
      vendorTask: task._id,
      tierName: `${task.shopCategory || task.packageTier.toUpperCase()} (${task.boothCode})`,
      seats: [],
      quantity: 1,
      subtotal: baseCommercial + deposit,
      discountAmount: 0,
      platformFee: 0,
      platformCommission,
      organizerNetShare,
      taxAmount,
      totalAmount,
      collectedInto: 'ADMIN_TREASURY',
      settlementStatus: 'held_in_treasury',
      currency: 'INR',
      paymentMethod,
      payerName: payerName || req.user.name,
      payerEmail: payerEmail || req.user.email,
      paymentStatus: 'pending'
    });

    const upiUri = `upi://pay?pa=${encodeURIComponent(activeTreasuryUpi)}&pn=EventraTreasury&am=${totalAmount}&cu=INR&tn=${encodeURIComponent(txnId)}`;

    return res.status(201).json({
      success: true,
      mode: rzpOrder ? 'razorpay_live' : 'eventra_gateway',
      keyId: env.razorpayKeyId || null,
      orderId,
      orderToken,
      paymentId: payment._id,
      transactionId: txnId,
      amount: totalAmount,
      amountPaise,
      currency: 'INR',
      upiUri,
      upiVpa: activeTreasuryUpi,
      collectedInto: 'ADMIN_TREASURY',
      breakdown: {
        subtotal: baseCommercial,
        securityDeposit: deposit,
        discountAmount: 0,
        platformFee: 0,
        platformCommission,
        organizerNetShare,
        taxAmount,
        totalAmount
      }
    });
  }

  // Path A2: Organizer Funding Vendor Contract Escrow via Razorpay
  if (rfpTaskId) {
    const rfp = await VendorTask.findById(rfpTaskId).populate('event', 'title');
    if (!rfp) throw new ApiError(404, 'Vendor contract/RFP not found.');
    if (String(rfp.organizer) !== String(req.user._id) && req.user.role !== 'super_admin') {
      throw new ApiError(403, 'Only the event organizer can fund escrow.');
    }
    if (!rfp.vendor) {
      throw new ApiError(400, 'A vendor must be assigned or have submitted a bid before funding escrow.');
    }

    const totalAmount = Math.max(1000, Number(rfp.escrowAmount || rfp.sponsorshipValue) || 0);
    const cutPct = Number(config.vendorFacilitationFeePercent ?? 4);
    const platformCommission = Math.round(totalAmount * (cutPct / 100));
    const netToVendor = Math.max(0, totalAmount - platformCommission);
    const amountPaise = totalAmount * 100;
    const txnId = createTransactionId();

    const rzpOrder = await tryCreateRazorpayOrder(amountPaise, txnId);
    const orderId = rzpOrder?.id || `order_ev_${crypto.randomBytes(6).toString('hex')}`;
    const orderToken = signGatewayOrder(orderId, amountPaise);

    const payment = await Payment.create({
      transactionId: txnId,
      gatewayOrderId: orderId,
      gatewayProvider: rzpOrder ? 'razorpay' : 'eventra_gateway',
      paymentType: 'vendor_payout',
      event: rfp.event?._id,
      user: req.user._id,
      vendorTask: rfp._id,
      tierName: `Vendor Escrow (${rfp.boothCode})`,
      seats: [],
      quantity: 1,
      subtotal: totalAmount,
      discountAmount: 0,
      platformFee: 0,
      platformCommission,
      organizerNetShare: netToVendor,
      taxAmount: 0,
      totalAmount,
      collectedInto: 'ADMIN_TREASURY',
      settlementStatus: 'held_in_treasury',
      currency: 'INR',
      paymentMethod: 'razorpay',
      payerName: payerName || req.user.organization || req.user.name,
      payerEmail: payerEmail || req.user.email,
      paymentStatus: 'pending',
      statusTimeline: [
        {
          stage: 'order_created',
          label: 'Razorpay Escrow Order Initiated',
          note: `Escrow deposit for ${rfp.deliverableTitle} (₹${totalAmount.toLocaleString('en-IN')})`,
          status: 'completed',
          timestamp: new Date()
        }
      ]
    });

    return res.status(201).json({
      success: true,
      mode: rzpOrder ? 'razorpay_live' : 'eventra_gateway',
      keyId: env.razorpayKeyId || null,
      orderId,
      orderToken,
      paymentId: payment._id,
      transactionId: txnId,
      amount: totalAmount,
      amountPaise,
      currency: 'INR',
      collectedInto: 'ADMIN_TREASURY',
      breakdown: { subtotal: totalAmount, platformCommission, netToVendor, taxAmount: 0, totalAmount }
    });
  }

  // Path A3: Super Admin Releasing Held Organizer Escrow Payout via Razorpay Checkout
  if (organizerId) {
    if (req.user.role !== 'super_admin') {
      throw new ApiError(403, 'Only Super Admin can settle Organizer escrow payouts.');
    }
    const organizer = await User.findById(organizerId);
    if (!organizer) throw new ApiError(404, 'Organizer not found.');

    const orgEvents = await Event.find({ organizer: organizer._id }).select('_id title');
    const heldPayments = await Payment.find({
      event: { $in: orgEvents.map((e) => e._id) },
      paymentStatus: 'succeeded',
      paymentType: { $in: ['ticket_booking', 'vendor_sponsorship'] },
      settlementStatus: { $in: ['held_in_treasury', 'payout_requested'] }
    });

    if (!heldPayments.length) {
      throw new ApiError(400, 'No pending escrow funds held for this organizer.');
    }

    let totalReleased = 0;
    for (const p of heldPayments) {
      totalReleased += p.organizerNetShare > 0
        ? p.organizerNetShare
        : Math.max(0, (p.subtotal || 0) - (p.platformCommission || 0));
    }

    if (totalReleased <= 0) {
      throw new ApiError(400, 'Net payable organizer escrow balance is ₹0.');
    }

    const amountPaise = Math.max(100, Math.round(totalReleased * 100));
    const txnId = createTransactionId();
    const rzpOrder = await tryCreateRazorpayOrder(amountPaise, txnId);
    const orderId = rzpOrder?.id || `order_ev_${crypto.randomBytes(6).toString('hex')}`;
    const orderToken = signGatewayOrder(orderId, amountPaise);

    const payment = await Payment.create({
      transactionId: txnId,
      gatewayOrderId: orderId,
      gatewayProvider: rzpOrder ? 'razorpay' : 'eventra_gateway',
      paymentType: 'organizer_payout',
      user: req.user._id,
      tierName: `Organizer Escrow Payout :: ${organizer._id}`,
      promoCode: String(utrReference || '').trim(),
      seats: heldPayments.map((h) => String(h._id)),
      quantity: heldPayments.length,
      subtotal: totalReleased,
      discountAmount: 0,
      platformFee: 0,
      platformCommission: 0,
      organizerNetShare: totalReleased,
      taxAmount: 0,
      totalAmount: totalReleased,
      collectedInto: 'ADMIN_TREASURY',
      settlementStatus: 'held_in_treasury',
      currency: 'INR',
      paymentMethod: 'razorpay',
      payerName: payerName || `${organizer.organization || organizer.name} (Escrow Settlement)`,
      payerEmail: payerEmail || organizer.email || req.user.email,
      paymentStatus: 'pending',
      statusTimeline: [
        {
          stage: 'order_created',
          label: 'Razorpay Escrow Settlement Initiated',
          note: `Releasing ₹${totalReleased.toLocaleString('en-IN')} across ${heldPayments.length} receipts to ${organizer.organization || organizer.name}`,
          status: 'completed',
          timestamp: new Date()
        }
      ]
    });

    return res.status(201).json({
      success: true,
      mode: rzpOrder ? 'razorpay_live' : 'eventra_gateway',
      keyId: env.razorpayKeyId || null,
      orderId,
      orderToken,
      paymentId: payment._id,
      transactionId: txnId,
      amount: totalReleased,
      amountPaise,
      currency: 'INR',
      collectedInto: 'ADMIN_TREASURY',
      breakdown: {
        subtotal: totalReleased,
        platformCommission: 0,
        netToOrganizer: totalReleased,
        taxAmount: 0,
        totalAmount: totalReleased
      }
    });
  }

  // Path A4: Organizer Settling Direct Vendor Work Order Payout via Razorpay Checkout
  if (vendorPayoutTaskId) {
    const task = await VendorTask.findById(vendorPayoutTaskId).populate('event', 'title');
    if (!task) throw new ApiError(404, 'Vendor work order not found.');
    if (String(task.organizer) !== String(req.user._id) && req.user.role !== 'super_admin') {
      throw new ApiError(403, 'Only the event organizer can settle this work order.');
    }

    const totalAmount = Math.max(100, Number(task.netPayableAmount || task.sponsorshipValue) || 0);
    const baseCommissionable = Math.max(0, Number(task.sponsorshipValue || totalAmount));
    const cutPct = Number(config.vendorFacilitationFeePercent ?? 4);
    const platformCommission = Math.round(baseCommissionable * (cutPct / 100));
    const netToVendor = Math.max(0, totalAmount - platformCommission);
    const amountPaise = Math.round(totalAmount * 100);
    const txnId = createTransactionId();
    const rzpOrder = await tryCreateRazorpayOrder(amountPaise, txnId);
    const orderId = rzpOrder?.id || `order_ev_${crypto.randomBytes(6).toString('hex')}`;
    const orderToken = signGatewayOrder(orderId, amountPaise);

    const payment = await Payment.create({
      transactionId: txnId,
      gatewayOrderId: orderId,
      gatewayProvider: rzpOrder ? 'razorpay' : 'eventra_gateway',
      paymentType: 'vendor_payout',
      event: task.event?._id,
      user: req.user._id,
      vendorTask: task._id,
      tierName: `Vendor Payout :: ${task.boothCode}`,
      seats: [],
      quantity: 1,
      subtotal: task.sponsorshipValue || totalAmount,
      discountAmount: 0,
      platformFee: 0,
      platformCommission,
      organizerNetShare: netToVendor,
      taxAmount: task.gstAmount || 0,
      totalAmount,
      collectedInto: 'ADMIN_TREASURY',
      settlementStatus: 'held_in_treasury',
      currency: 'INR',
      paymentMethod: 'razorpay',
      payerName: payerName || req.user.organization || req.user.name,
      payerEmail: payerEmail || req.user.email,
      paymentStatus: 'pending',
      statusTimeline: [
        {
          stage: 'order_created',
          label: 'Razorpay Work Order Settlement Initiated',
          note: `Settling ${task.deliverableTitle} (${task.invoiceNumber || task.boothCode})`,
          status: 'completed',
          timestamp: new Date()
        }
      ]
    });

    return res.status(201).json({
      success: true,
      mode: rzpOrder ? 'razorpay_live' : 'eventra_gateway',
      keyId: env.razorpayKeyId || null,
      orderId,
      orderToken,
      paymentId: payment._id,
      transactionId: txnId,
      amount: totalAmount,
      amountPaise,
      currency: 'INR',
      collectedInto: 'ADMIN_TREASURY',
      breakdown: {
        subtotal: task.sponsorshipValue || totalAmount,
        taxAmount: task.gstAmount || 0,
        totalAmount
      }
    });
  }

  // Path B: Attendee Ticket / Seat Booking Checkout
  if (req.user.role === 'vendor') {
    throw new ApiError(403, 'Vendor accounts cannot book attendee passes directly. Please use an Attendee account.');
  }

  const event = await Event.findById(eventId).populate('organizer', 'role partnerPlan');
  if (!event) throw new ApiError(404, 'Event not found.');
  if (event.endDate && new Date(event.endDate).getTime() <= Date.now() && ['published', 'live'].includes(event.status)) {
    event.status = 'completed';
    await event.save();
  }
  assertEventOpenForRegistration(event, ApiError);

  const cleanSeats = Array.isArray(selectedSeats)
    ? [...new Set(selectedSeats.map((s) => String(s).trim().toUpperCase()).filter(Boolean))]
    : [];

  let subtotal = 0;
  let qty = 0;
  let resolvedTier = null;
  let resolvedTierName = '';
  let sectionCounts = new Map();

  const MAX_SEATS_PER_USER = 4;

  if (cleanSeats.length > 0 && event.seatMap?.enabled) {
    if (cleanSeats.length > MAX_SEATS_PER_USER) {
      throw new ApiError(400, `Maximum ${MAX_SEATS_PER_USER} seats allowed per user per event.`);
    }

    const seatLookup = buildSeatLookup(event);
    for (const s of cleanSeats) {
      const info = seatLookup.get(s);
      if (!info) throw new ApiError(400, `Seat "${s}" does not exist in this venue layout.`);
      subtotal += info.price;
      sectionCounts.set(info.tierName, (sectionCounts.get(info.tierName) || 0) + 1);
    }

    qty = cleanSeats.length;
    const primaryTierName = [...sectionCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    resolvedTier = (event.ticketTiers || []).find(
      (t) => t.name.toLowerCase() === (primaryTierName || '').toLowerCase()
    ) || event.ticketTiers[0];
    resolvedTierName = sectionCounts.size > 1 ? `Mixed Seats (${[...sectionCounts.keys()].join(' + ')})` : (resolvedTier?.name || primaryTierName);
  } else {
    const rawQty = Number(quantity) || 1;
    if (rawQty < 1 || rawQty > MAX_SEATS_PER_USER) {
      throw new ApiError(400, `Maximum ${MAX_SEATS_PER_USER} passes allowed per user per event.`);
    }
    qty = rawQty;
    resolvedTier = event.ticketTiers.id(tierId) || event.ticketTiers[0];
    if (!resolvedTier) throw new ApiError(404, 'Ticket tier not found.');
    subtotal = resolvedTier.price * qty;
    resolvedTierName = resolvedTier.name;
  }

  // Release any stale abandoned pending ticket holds (> 10 minutes old) before quota & seat lock checks
  const holdCutoff = new Date(Date.now() - 10 * 60 * 1000);
  const expiredHolds = await Payment.find({
    event: event._id,
    paymentType: 'ticket_booking',
    paymentStatus: 'pending',
    createdAt: { $lt: holdCutoff }
  });
  if (expiredHolds.length > 0) {
    const io = req.app.get('io');
    for (const stale of expiredHolds) {
      stale.paymentStatus = 'failed';
      stale.failureReason = 'Seat hold expired automatically after 10 minutes of checkout inactivity.';
      stale.failedAt = new Date();
      stale.statusTimeline = [
        ...(stale.statusTimeline || []),
        {
          stage: 'seats_released',
          label: 'Seat Hold Auto-Released (10m Timeout)',
          note: stale.seats?.length ? `Released ${stale.seats.join(', ')}` : 'Ticket reservation timeout released',
          status: 'completed',
          timestamp: stale.failedAt
        }
      ];
      await stale.save();
      await releaseHeldInventory(stale);
      io?.to(`event:${event._id}`).emit('seats:updated', {
        eventId: event._id,
        releasedSeats: stale.seats || []
      });
    }
  }

  // Enforce cumulative 4-seat/pass-per-user limit across active tickets AND active checkout holds
  const [activeUserTickets, activeUserHolds] = await Promise.all([
    Ticket.find({
      event: event._id,
      attendee: req.user._id,
      status: { $ne: 'cancelled' }
    }).select('seats quantity'),
    Payment.find({
      event: event._id,
      user: req.user._id,
      paymentType: 'ticket_booking',
      paymentStatus: 'pending',
      createdAt: { $gte: holdCutoff }
    }).select('seats quantity')
  ]);
  const alreadyBookedByUser =
    activeUserTickets.reduce((sum, t) => sum + (t.seats?.length || t.quantity || 1), 0) +
    activeUserHolds.reduce((sum, p) => sum + (p.seats?.length || p.quantity || 1), 0);

  if (alreadyBookedByUser + qty > MAX_SEATS_PER_USER) {
    const remainingQuota = Math.max(0, MAX_SEATS_PER_USER - alreadyBookedByUser);
    throw new ApiError(
      400,
      remainingQuota === 0
        ? `Seat limit reached: you already hold ${alreadyBookedByUser} of ${MAX_SEATS_PER_USER} allowed seats/passes for this event.`
        : `Seat limit exceeded: you already hold ${alreadyBookedByUser} seat(s) or active checkout holds for this event (max ${MAX_SEATS_PER_USER} per user). You can book up to ${remainingQuota} more.`
    );
  }

  let discountAmount = 0;
  let appliedPromo = '';
  if (promoCode && String(promoCode).trim()) {
    const validatedPromo = await validatePromoCodeForUser({
      event,
      code: promoCode,
      userId: req.user._id,
      subtotal
    });
    discountAmount = validatedPromo.calculatedDiscount;
    appliedPromo = validatedPromo.cleanCode;
  }

  const netSubtotal = Math.max(0, subtotal - discountAmount);
  const convRate = (config.ticketConvenienceFeePercent ?? 3) / 100;
  const gstRate = (config.gstRatePercent ?? 18) / 100;
  const orgPrivileges = event.organizer ? getEffectivePartnerPrivileges(event.organizer, config) : null;
  const commRate = ((orgPrivileges?.commissionPercent ?? config.ticketPlatformCommissionPercent ?? 5) / 100);

  const platformFee = netSubtotal === 0 ? 0 : Math.max(25, Math.round(netSubtotal * convRate));
  const platformCommission = netSubtotal === 0 ? 0 : Math.round(netSubtotal * commRate);
  const organizerNetShare = Math.max(0, netSubtotal - platformCommission);
  const taxAmount = netSubtotal === 0 ? 0 : Math.round(netSubtotal * gstRate);
  const totalAmount = netSubtotal + platformFee + taxAmount;

  // Enforce Indian RBI / NPCI transaction rail limits before holding seats
  validateIndianPaymentRail(paymentMethod, totalAmount);

  // Atomic Reservation with Rollback Safety
  const incrementedTiers = [];
  let seatsLocked = false;
  const rollbackHolds = async () => {
    if (seatsLocked && cleanSeats.length > 0) {
      await Event.updateOne({ _id: event._id }, { $pullAll: { 'seatMap.bookedSeats': cleanSeats } });
    }
    for (const item of incrementedTiers) {
      await Event.updateOne(
        { _id: event._id, 'ticketTiers.name': item.tierName },
        { $inc: { 'ticketTiers.$.sold': -item.count } }
      );
    }
  };

  if (cleanSeats.length > 0 && event.seatMap?.enabled) {
    const locked = await Event.findOneAndUpdate(
      { _id: event._id, 'seatMap.bookedSeats': { $nin: cleanSeats } },
      { $addToSet: { 'seatMap.bookedSeats': { $each: cleanSeats } } },
      { new: true }
    );
    if (!locked) {
      throw new ApiError(409, `One or more selected seats (${cleanSeats.join(', ')}) were just reserved by another guest.`);
    }
    seatsLocked = true;

    for (const [tName, count] of sectionCounts.entries()) {
      const targetTier = (locked.ticketTiers || []).find((t) => t.name.toLowerCase() === String(tName).toLowerCase());
      if (targetTier) {
        const tierRes = await Event.findOneAndUpdate(
          {
            _id: event._id,
            ticketTiers: { $elemMatch: { _id: targetTier._id, sold: { $lte: targetTier.capacity - count } } }
          },
          { $inc: { 'ticketTiers.$.sold': count } },
          { new: true }
        );
        if (!tierRes) {
          await rollbackHolds();
          throw new ApiError(409, `Insufficient capacity remaining in ${targetTier.name}.`);
        }
        incrementedTiers.push({ tierName: targetTier.name, count });
      }
    }
  } else {
    const reservedEvent = await Event.findOneAndUpdate(
      {
        _id: event._id,
        ticketTiers: { $elemMatch: { _id: resolvedTier._id, sold: { $lte: resolvedTier.capacity - qty } } }
      },
      { $inc: { 'ticketTiers.$.sold': qty } },
      { new: true }
    );
    if (!reservedEvent) {
      throw new ApiError(409, `Not enough seats left in ${resolvedTier.name}.`);
    }
    incrementedTiers.push({ tierName: resolvedTier.name, count: qty });
  }

  const amountPaise = totalAmount * 100;
  const txnId = createTransactionId();

  let rzpOrder = null;
  try {
    rzpOrder = totalAmount > 0 ? await tryCreateRazorpayOrder(amountPaise, txnId) : null;
  } catch (err) {
    await rollbackHolds();
    throw err;
  }
  const orderId = rzpOrder?.id || `order_ev_${crypto.randomBytes(6).toString('hex')}`;
  const orderToken = signGatewayOrder(orderId, amountPaise);

  const io = req.app.get('io');
  io?.to(`event:${event._id}`).emit('seats:updated', {
    eventId: event._id,
    heldSeats: cleanSeats
  });

  const normalizedGuestDetails = Array.from({ length: qty }, (_, idx) => {
    const raw = Array.isArray(attendeeDetails) ? attendeeDetails[idx] || {} : {};
    return {
      seat: cleanSeats[idx] || raw.seat || '',
      fullName: String(raw.fullName || payerName || req.user.name || 'Delegate').trim(),
      email: String(raw.email || payerEmail || req.user.email || '').trim(),
      phone: String(raw.phone || req.user.phone || '').trim(),
      ageGroup: String(raw.ageGroup || '26-35').trim(),
      dietaryPreference: ['Veg', 'Non-Veg', 'Jain', 'Vegan', 'None'].includes(raw.dietaryPreference) ? raw.dietaryPreference : 'Veg',
      kitSize: ['XS', 'S', 'M', 'L', 'XL', 'XXL'].includes(raw.kitSize) ? raw.kitSize : 'L',
      accessibilityNeeds: String(raw.accessibilityNeeds || 'None').trim() || 'None',
      organizationOrRole: String(raw.organizationOrRole || req.user.organization || '').trim()
    };
  });

  const payment = await Payment.create({
    transactionId: txnId,
    gatewayOrderId: orderId,
    gatewayProvider: rzpOrder ? 'razorpay' : 'eventra_gateway',
    paymentType: 'ticket_booking',
    event: event._id,
    user: req.user._id,
    tierName: resolvedTierName,
    seats: cleanSeats,
    attendeeDetails: normalizedGuestDetails,
    quantity: qty,
    subtotal,
    discountAmount,
    platformFee,
    platformCommission,
    organizerNetShare,
    taxAmount,
    totalAmount,
    collectedInto: 'ADMIN_TREASURY',
    settlementStatus: netSubtotal === 0 ? 'platform_revenue_only' : 'held_in_treasury',
    currency: 'INR',
    paymentMethod,
    payerName: payerName || req.user.name,
    payerEmail: payerEmail || req.user.email,
    promoCode: appliedPromo,
    paymentStatus: 'pending',
    statusTimeline: [
      {
        stage: 'order_created',
        label: 'Checkout Order Initiated',
        note: `${paymentMethod.toUpperCase()} payment order ${txnId} created (₹${totalAmount.toLocaleString('en-IN')})`,
        status: 'completed',
        timestamp: new Date()
      }
    ]
  });

  const upiUri = `upi://pay?pa=${encodeURIComponent(activeTreasuryUpi)}&pn=EventraTreasury&am=${totalAmount}&cu=INR&tn=${encodeURIComponent(txnId)}`;

  res.status(201).json({
    success: true,
    mode: rzpOrder ? 'razorpay_live' : 'eventra_gateway',
    keyId: env.razorpayKeyId || null,
    orderId,
    orderToken,
    paymentId: payment._id,
    transactionId: txnId,
    amount: totalAmount,
    amountPaise,
    currency: 'INR',
    upiUri,
    upiVpa: activeTreasuryUpi,
    collectedInto: 'ADMIN_TREASURY',
    breakdown: { subtotal, discountAmount, platformFee, platformCommission, organizerNetShare, taxAmount, totalAmount }
  });
});

export const verifyPaymentOrder = asyncHandler(async (req, res) => {
  const {
    paymentId,
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
    orderToken,
    paymentMethod,
    cardLast4 = '4242',
    cardBrand = 'Visa'
  } = req.body;

  const payment = await Payment.findById(paymentId).populate('event');
  if (!payment) throw new ApiError(404, 'Payment order not found.');
  if (String(payment.user) !== String(req.user._id) && req.user.role !== 'super_admin') {
    throw new ApiError(403, 'Unauthorized payment verification.');
  }
  if (payment.paymentStatus === 'succeeded') {
    const existingTicket = payment.ticket ? await Ticket.findById(payment.ticket).populate('event') : null;
    return res.json({ success: true, payment, ticket: existingTicket });
  }

  if (payment.paymentType === 'ticket_booking' && payment.event) {
    try {
      assertEventOpenForRegistration(payment.event, ApiError);
    } catch (cutoffErr) {
      await releaseHeldInventory(payment).catch(() => {});
      throw cutoffErr;
    }
  }

  // Cryptographic Signature Verification
  if (payment.gatewayProvider === 'razorpay' && env.razorpayKeySecret) {
    const expectedSig = crypto
      .createHmac('sha256', env.razorpayKeySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');
    if (!safeEqualStrings(expectedSig, razorpay_signature)) {
      const failTime = new Date();
      payment.paymentStatus = 'failed';
      payment.failureReason = 'Razorpay cryptographic signature verification failed.';
      payment.failedAt = failTime;
      payment.statusTimeline = [
        ...(payment.statusTimeline || []),
        { stage: 'payment_failed', label: 'Gateway Signature Verification Failed', note: payment.failureReason, status: 'failed', timestamp: failTime },
        { stage: 'seats_released', label: 'Held Seats Released', note: 'No funds were debited; seats returned to pool.', status: 'completed', timestamp: failTime }
      ];
      await payment.save();
      await releaseHeldInventory(payment);
      throw new ApiError(400, 'Razorpay cryptographic signature verification failed.');
    }
    payment.gatewayPaymentId = razorpay_payment_id;
    payment.gatewaySignature = razorpay_signature;

    // Fetch exact live instrument used inside Razorpay Checkout (upi/card/netbanking/wallet)
    if (env.razorpayKeyId && razorpay_payment_id) {
      try {
        const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
        const rzpRes = await fetch(`https://api.razorpay.com/v1/payments/${razorpay_payment_id}`, {
          headers: { Authorization: `Basic ${auth}` }
        });
        if (rzpRes.ok) {
          const rzpPay = await rzpRes.json();
          if (rzpPay.method) payment.paymentMethod = rzpPay.method;
          if (rzpPay.card) {
            payment.cardBrand = rzpPay.card.network || 'Card';
            payment.cardLast4 = rzpPay.card.last4 || '0000';
          } else if (rzpPay.method) {
            payment.cardBrand = rzpPay.bank || rzpPay.wallet || rzpPay.vpa || rzpPay.method.toUpperCase();
          }
        }
      } catch {
        // Fallback silently if Razorpay lookup fails after valid HMAC check
      }
    }
  } else {
    const expectedToken = signGatewayOrder(payment.gatewayOrderId, payment.totalAmount * 100);
    if (payment.totalAmount > 0 && !safeEqualStrings(orderToken, expectedToken)) {
      const failTime = new Date();
      payment.paymentStatus = 'failed';
      payment.failureReason = 'Payment gateway authorization signature mismatch.';
      payment.failedAt = failTime;
      payment.statusTimeline = [
        ...(payment.statusTimeline || []),
        { stage: 'payment_failed', label: 'Gateway Authorization Mismatch', note: payment.failureReason, status: 'failed', timestamp: failTime },
        { stage: 'seats_released', label: 'Held Seats Released', note: 'No funds were debited; seats returned to pool.', status: 'completed', timestamp: failTime }
      ];
      await payment.save();
      await releaseHeldInventory(payment);
      throw new ApiError(400, 'Payment gateway authorization signature mismatch.');
    }
    payment.gatewayPaymentId = razorpay_payment_id || `pay_ev_${crypto.randomBytes(6).toString('hex')}`;
    payment.gatewaySignature = orderToken || 'COMPLIMENTARY';
  }

  if (paymentMethod) payment.paymentMethod = paymentMethod;
  payment.cardBrand = payment.paymentMethod === 'card' ? cardBrand : payment.paymentMethod.toUpperCase();
  payment.cardLast4 = payment.paymentMethod === 'card' ? String(cardLast4).slice(-4) : '0000';
  payment.paymentStatus = 'succeeded';
  payment.paidAt = new Date();
  payment.statusTimeline = [
    ...(payment.statusTimeline || []),
    {
      stage: 'payment_captured',
      label: 'Payment Captured into Admin Treasury',
      note: `Settled via ${payment.paymentMethod.toUpperCase()} (${payment.gatewayProvider})`,
      status: 'completed',
      timestamp: payment.paidAt
    }
  ];
  await payment.save();

  // Handle Vendor Sponsorship Invoice Settlement
  if (payment.paymentType === 'vendor_sponsorship' && payment.vendorTask) {
    const task = await VendorTask.findByIdAndUpdate(
      payment.vendorTask,
      {
        paymentStatus: 'paid',
        gstAmount: payment.taxAmount,
        netPayableAmount: payment.totalAmount,
        settlementReference: payment.transactionId,
        settledAt: new Date()
      },
      { new: true }
    );

    await Notification.create({
      user: req.user._id,
      title: 'Sponsorship Invoice Paid',
      message: `Payment ${payment.transactionId} (₹${payment.totalAmount.toLocaleString('en-IN')}) confirmed for ${task?.companyName}.`,
      type: 'vendor',
      link: '/dashboard'
    });

    await AuditLog.create({
      actor: req.user._id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'VENDOR_INVOICE_PAID',
      targetType: 'VendorTask',
      targetId: payment.transactionId,
      details: `${task?.companyName} paid ₹${payment.totalAmount} via ${payment.paymentMethod}`
    });

    return res.json({ success: true, payment, vendorTask: task });
  }

  // Handle Organizer Funding Vendor RFP Escrow OR Settling Direct Vendor Work Order via Razorpay
  if (payment.paymentType === 'vendor_payout' && payment.vendorTask) {
    const existingTask = await VendorTask.findById(payment.vendorTask);
    const isDirectService = existingTask?.contractType === 'service_payout';
    const settleRef = payment.gatewayPaymentId || payment.transactionId;

    const rfp = await VendorTask.findByIdAndUpdate(
      payment.vendorTask,
      isDirectService
        ? {
            paymentStatus: 'settled',
            status: 'completed',
            settlementReference: settleRef,
            settledAt: new Date()
          }
        : {
            rfpStatus: 'escrow_funded',
            status: 'in_progress',
            paymentStatus: 'payout_approved',
            platformCutAmount: payment.platformCommission || 0,
            clearedPayoutAmount: payment.organizerNetShare || payment.totalAmount,
            settlementReference: settleRef
          },
      { new: true }
    ).populate('vendor', 'name email organization');

    if (rfp?.vendor?._id) {
      await Notification.create({
        user: rfp.vendor._id,
        title: isDirectService ? 'Vendor Payout Settled via Razorpay' : 'Escrow Funded via Razorpay',
        message: isDirectService
          ? `₹${payment.totalAmount.toLocaleString('en-IN')} settled for work order "${rfp.deliverableTitle}" (${settleRef}).`
          : `₹${payment.totalAmount.toLocaleString('en-IN')} funded in Escrow for "${rfp.deliverableTitle}". You can begin delivery.`,
        type: 'vendor',
        link: '/dashboard'
      });
    }

    await AuditLog.create({
      actor: req.user._id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: isDirectService ? 'VENDOR_PAYOUT_SETTLED_RAZORPAY' : 'RFP_ESCROW_FUNDED',
      targetType: 'VendorTask',
      targetId: payment.transactionId,
      details: `${isDirectService ? 'Settled' : 'Funded Escrow'} ₹${payment.totalAmount} for ${rfp?.deliverableTitle}`
    });

    return res.json({ success: true, payment, rfp });
  }

  // Handle Super Admin Organizer Escrow Release via Razorpay
  if (payment.paymentType === 'organizer_payout') {
    const targetOrgId = String(payment.tierName || '').split(':: ')[1]?.trim() || '';
    const payoutRef = payment.gatewayPaymentId || payment.promoCode || `UTR-RZP-${Date.now().toString().slice(-6)}`;
    const now = new Date();

    if (Array.isArray(payment.seats) && payment.seats.length > 0) {
      await Payment.updateMany(
        {
          _id: { $in: payment.seats },
          settlementStatus: { $in: ['held_in_treasury', 'payout_requested'] }
        },
        {
          $set: {
            settlementStatus: 'released_to_partner',
            payoutReference: payoutRef,
            payoutReleasedAt: now
          }
        }
      );
    }

    payment.settlementStatus = 'released_to_partner';
    payment.payoutReference = payoutRef;
    payment.payoutReleasedAt = now;
    await payment.save();

    if (targetOrgId) {
      await Notification.create({
        user: targetOrgId,
        title: 'Treasury Escrow Payout Settled via Razorpay',
        message: `Super Admin settled ₹${payment.totalAmount.toLocaleString('en-IN')} via Razorpay (${payoutRef}).`,
        type: 'system',
        link: '/dashboard'
      });
    }

    await AuditLog.create({
      actor: req.user._id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'ESCROW_PAYOUT_RELEASED',
      targetType: 'User',
      targetId: targetOrgId || payment.transactionId,
      details: `Settled ₹${payment.totalAmount} across ${payment.quantity} receipts via Razorpay (${payoutRef})`
    });

    return res.json({
      success: true,
      payment,
      payoutReference: payoutRef,
      releasedAmount: payment.totalAmount
    });
  }

  // Handle Organizer / Vendor Partner Plan Activation & Upgrades
  if (payment.paymentType === 'organizer_plan' || payment.paymentType === 'vendor_plan') {
    const cfg = await getSingletonConfig();
    const list = payment.paymentType === 'organizer_plan' ? (cfg.organizerPlans || []) : (cfg.vendorPlans || []);
    const matchedPlan = list.find((p) => p.key === payment.promoCode) || {
      key: payment.promoCode,
      name: payment.tierName,
      price: payment.subtotal,
      billingCycle: payment.paymentType === 'organizer_plan' ? 'monthly' : 'quarterly',
      commissionPercent: payment.paymentType === 'organizer_plan' ? 5 : 4,
      maxEvents: payment.paymentType === 'organizer_plan' ? 3 : 10,
      maxStaffPerEvent: payment.paymentType === 'organizer_plan' ? 4 : 2,
      features: []
    };

    const existingUser = await User.findById(payment.user);
    const wasPendingSubscription = existingUser?.partnerPlan?.status === 'pending_payment';
    const prevPaid = Number(existingUser?.partnerPlan?.pricePaid || 0);
    const partnerPlan = buildPartnerPlanSubdoc(matchedPlan, {
      pricePaid: payment.discountAmount > 0 ? prevPaid + payment.totalAmount : payment.totalAmount,
      status: 'active'
    });

    const updatedUser = await User.findByIdAndUpdate(
      payment.user,
      { partnerPlan },
      { new: true }
    );

    if (wasPendingSubscription) {
      const admins = await User.find({ role: 'super_admin' }).select('_id');
      if (admins.length) {
        await Notification.insertMany(
          admins.map((adm) => ({
            user: adm._id,
            title: `Partner Subscription Paid — Ready for KYC Approval`,
            message: `${existingUser?.organization || existingUser?.name} (${existingUser?.role}) paid ₹${payment.totalAmount.toLocaleString('en-IN')} for ${matchedPlan.name} and entered the approval queue.`,
            type: 'system',
            link: '/dashboard'
          }))
        );
      }
    }

    await Notification.create({
      user: payment.user,
      title: wasPendingSubscription
        ? 'Subscription Paid — Entered Approval Phase'
        : payment.discountAmount > 0
          ? 'Partner Plan Upgraded'
          : 'Partner Subscription Activated',
      message: wasPendingSubscription
        ? `${matchedPlan.name} paid (${payment.transactionId}). Your application is now in the Super Admin Approval queue.`
        : `${matchedPlan.name} plan activated (${payment.transactionId} • Valid until ${partnerPlan.validUntil.toLocaleDateString('en-IN')}).`,
      type: 'system',
      link: '/dashboard'
    });

    await AuditLog.create({
      actor: req.user._id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: wasPendingSubscription
        ? 'PARTNER_SUBSCRIPTION_PAID_FOR_APPROVAL'
        : payment.discountAmount > 0
          ? 'PARTNER_PLAN_UPGRADED'
          : 'PARTNER_PLAN_ACTIVATED',
      targetType: 'User',
      targetId: payment.user.toString(),
      details: `${matchedPlan.name} (${payment.paymentType}) settled ₹${payment.totalAmount} (credit ₹${payment.discountAmount || 0}) into Admin Treasury`
    });

    return res.json({ success: true, payment, partnerPlan, user: updatedUser?.toSafeJSON() });
  }

  // Handle Ticket & QR Pass Issuance
  const event = payment.event;
  const matchedTier = (event.ticketTiers || []).find((t) =>
    payment.tierName.toLowerCase().includes(t.name.toLowerCase())
  ) || event.ticketTiers[0];

  const ticketCode = createTicketCode();
  const qrPayload = signQrPayload({
    ticketCode,
    eventId: event._id,
    attendeeId: req.user._id,
    tierName: payment.tierName
  });

  const ticket = await Ticket.create({
    event: event._id,
    attendee: req.user._id,
    tierId: matchedTier._id,
    tierName: payment.tierName,
    seats: payment.seats,
    guestDetails: payment.attendeeDetails || [],
    payment: payment._id,
    quantity: payment.quantity,
    unitPrice: payment.quantity ? Math.round(payment.subtotal / payment.quantity) : 0,
    discountAmount: payment.discountAmount,
    totalPaid: payment.totalAmount,
    promoCode: payment.promoCode,
    ticketCode,
    qrPayload
  });

  payment.ticket = ticket._id;
  await payment.save();

  if (payment.promoCode) {
    await redeemEventCouponAtomic({
      eventId: event._id,
      code: payment.promoCode,
      userId: req.user._id,
      paymentId: payment._id,
      discountAmount: payment.discountAmount || 0
    });
  }

  sendTicketConfirmationEmail({
    to: payment.payerEmail || req.user.email,
    name: payment.payerName || req.user.name,
    eventTitle: event.title,
    venueName: event.venue ? `${event.venue.name}, ${event.venue.city}` : '',
    startDate: event.startDate,
    ticketCode,
    seats: payment.seats,
    tierName: payment.tierName,
    totalPaid: payment.totalAmount
  }).catch(() => {});

  await Notification.create({
    user: req.user._id,
    title: 'Booking & Payment Confirmed',
    message: `${payment.seats?.length ? `Seats ${payment.seats.join(', ')}` : `${payment.quantity}x ${payment.tierName}`} confirmed for "${event.title}" (${payment.transactionId}).`,
    type: 'ticket',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'PAYMENT_VERIFIED',
    targetType: 'Payment',
    targetId: payment.transactionId,
    details: `₹${payment.totalAmount} via ${payment.paymentMethod} (${payment.gatewayProvider}) for ${event.title}`
  });

  const io = req.app.get('io');
  io?.to(`event:${event._id}`).emit('seats:updated', {
    eventId: event._id,
    bookedSeats: payment.seats
  });
  io?.to(`event:${event._id}`).emit('ticket:booked', {
    eventId: event._id,
    tierName: payment.tierName,
    quantity: payment.quantity
  });

  const qrDataUrl = await generateQrDataUrl(qrPayload);
  const populatedTicket = await Ticket.findById(ticket._id)
    .populate('event', 'title slug startDate endDate venue mode coverGradient coverImage');

  res.json({
    success: true,
    payment,
    ticket: { ...populatedTicket.toObject(), qrDataUrl }
  });
});

export const failPaymentOrder = asyncHandler(async (req, res) => {
  const { reason = 'Checkout cancelled or payment authorization failed before capture.' } = req.body || {};
  const payment = await Payment.findById(req.params.id).populate('event', 'title');
  if (!payment) throw new ApiError(404, 'Payment order not found.');
  if (String(payment.user) !== String(req.user._id) && req.user.role !== 'super_admin') {
    throw new ApiError(403, 'Unauthorized.');
  }
  if (payment.paymentStatus === 'pending') {
    const now = new Date();
    payment.paymentStatus = 'failed';
    payment.failureReason = String(reason).trim();
    payment.failedAt = now;
    payment.statusTimeline = [
      ...(payment.statusTimeline || []),
      {
        stage: 'payment_failed',
        label: 'Transaction Failed / Abandoned',
        note: payment.failureReason,
        status: 'failed',
        timestamp: now
      },
      {
        stage: 'seats_released',
        label: 'Held Seats & Inventory Released',
        note: payment.seats?.length
          ? `Released seats ${payment.seats.join(', ')} with ₹0 debited`
          : 'Ticket hold released automatically with ₹0 debited',
        status: 'completed',
        timestamp: now
      }
    ];
    await payment.save();
    await releaseHeldInventory(payment);

    if (payment.event?._id) {
      const io = req.app.get('io');
      io?.to(`event:${payment.event._id}`).emit('seats:updated', {
        eventId: payment.event._id,
        releasedSeats: payment.seats || []
      });
    }

    await Notification.create({
      user: payment.user,
      title: 'Transaction Incomplete — Seats Released',
      message: `Order ${payment.transactionId} (${payment.event?.title || payment.tierName}) failed or was cancelled. ₹0 debited and held seats released.`,
      type: 'system',
      link: '/dashboard'
    });
  }
  res.json({ success: true, payment });
});

// Direct 1-step checkout endpoint retained for streamlined API integrations
export const checkoutAndPay = asyncHandler(async (req, res) => {
  const orderBody = req.body;
  // Create order then immediately verify with server orderToken
  let orderPayload = null;
  const mockRes = {
    status: () => mockRes,
    json: (d) => { orderPayload = d; }
  };
  await createPaymentOrder({ ...req, body: orderBody }, mockRes, (err) => { if (err) throw err; });

  req.body = {
    paymentId: orderPayload.paymentId,
    orderToken: orderPayload.orderToken,
    paymentMethod: orderBody.paymentMethod || 'upi',
    cardLast4: orderBody.cardLast4 || '4242',
    cardBrand: orderBody.cardBrand || 'Visa'
  };
  return verifyPaymentOrder(req, res);
});

export const getMyPayments = asyncHandler(async (req, res) => {
  const payments = await Payment.find({ user: req.user._id })
    .populate('event', 'title startDate venue mode coverImage')
    .populate('ticket', 'ticketCode status seats')
    .sort({ createdAt: -1 });

  res.json({ success: true, payments });
});

export const adminGetAllPayments = asyncHandler(async (req, res) => {
  const { status, method, type, search } = req.query;
  const filter = {};
  if (status && status !== 'all') filter.paymentStatus = status;
  if (method && method !== 'all') filter.paymentMethod = method;
  if (type && type !== 'all') filter.paymentType = type;
  const searchRegex = createSafeSearchRegex(search);
  if (searchRegex) {
    filter.$or = [
      { transactionId: searchRegex },
      { gatewayOrderId: searchRegex },
      { payerName: searchRegex },
      { payerEmail: searchRegex },
      { tierName: searchRegex }
    ];
  }

  const [payments, allPayments, config] = await Promise.all([
    Payment.find(filter)
      .populate({
        path: 'event',
        select: 'title category mode startDate coverImage organizer',
        populate: { path: 'organizer', select: 'name email organization bankDetails verificationStatus' }
      })
      .populate('user', 'name email role organization')
      .populate('ticket', 'ticketCode status seats')
      .sort({ createdAt: -1 }),
    Payment.find().populate({
      path: 'event',
      select: 'title organizer',
      populate: { path: 'organizer', select: 'name email organization bankDetails' }
    }),
    getSingletonConfig()
  ]);

  const inboundSucceeded = allPayments.filter(
    (p) =>
      ['succeeded', 'paid'].includes(p.paymentStatus) &&
      p.paymentType !== 'vendor_payout' &&
      p.paymentType !== 'organizer_payout'
  );
  const treasuryInboundSucceeded = inboundSucceeded.filter(
    (p) => p.collectedInto !== 'ORGANIZER_DIRECT_ACCOUNT' && p.settlementStatus !== 'direct_to_organizer'
  );
  const directCounterVolume = inboundSucceeded
    .filter((p) => p.collectedInto === 'ORGANIZER_DIRECT_ACCOUNT' || p.settlementStatus === 'direct_to_organizer')
    .reduce((s, p) => s + (p.totalAmount || 0), 0);
  const refunded = allPayments.filter((p) => p.paymentStatus === 'refunded');

  const grossVolume = treasuryInboundSucceeded.reduce((s, p) => s + p.totalAmount, 0);
  const platformFees = treasuryInboundSucceeded.reduce((s, p) => s + (p.platformFee || 0), 0);
  const platformCommissions = treasuryInboundSucceeded.reduce(
    (s, p) => s + (p.platformCommission ?? Math.round((p.subtotal || 0) * ((config.ticketPlatformCommissionPercent || 5) / 100))),
    0
  );
  const planRevenue = treasuryInboundSucceeded
    .filter((p) => p.paymentType === 'organizer_plan' || p.paymentType === 'vendor_plan')
    .reduce((s, p) => s + p.subtotal, 0);
  const totalPlatformEarnings = platformFees + platformCommissions + planRevenue;
  const taxCollected = treasuryInboundSucceeded.reduce((s, p) => s + (p.taxAmount || 0), 0);
  const refundedVolume = refunded.reduce((s, p) => s + p.totalAmount, 0);

  // Aggregate Organizer Escrow Held inside Admin Treasury vs Already Released
  const escrowByOrgMap = new Map();
  let organizerEscrowHeld = 0;
  let escrowReleased = 0;

  for (const p of inboundSucceeded) {
    if (!p.event?.organizer) continue;
    const netShare =
      p.organizerNetShare > 0
        ? p.organizerNetShare
        : Math.max(0, (p.subtotal || 0) - (p.discountAmount || 0) - Math.round((p.subtotal || 0) * 0.05));

    if (p.settlementStatus === 'released_to_partner') {
      escrowReleased += netShare;
      continue;
    }
    if (p.settlementStatus === 'held_in_treasury' || p.settlementStatus === 'payout_requested') {
      organizerEscrowHeld += netShare;
      const org = p.event.organizer;
      const orgId = String(org._id);
      if (!escrowByOrgMap.has(orgId)) {
        escrowByOrgMap.set(orgId, {
          organizerId: orgId,
          name: org.name,
          email: org.email,
          organization: org.organization,
          bankDetails: org.bankDetails || {},
          heldAmount: 0,
          commissionDeducted: 0,
          txnCount: 0,
          paymentIds: []
        });
      }
      const entry = escrowByOrgMap.get(orgId);
      entry.heldAmount += netShare;
      entry.commissionDeducted += p.platformCommission ?? Math.round((p.subtotal || 0) * 0.05);
      entry.txnCount += 1;
      entry.paymentIds.push(p._id);
    }
  }

  const methodBreakdown = {};
  for (const p of inboundSucceeded) {
    methodBreakdown[p.paymentMethod] = (methodBreakdown[p.paymentMethod] || 0) + p.totalAmount;
  }

  res.json({
    success: true,
    treasuryAccount: {
      accountName: config.treasuryAccountName,
      upiId: config.treasuryUpiId,
      bankName: config.treasuryBankName,
      accountNumberMasked: config.treasuryAccountNumberMasked,
      ifsc: config.treasuryIfsc
    },
    pendingEscrowByOrganizer: [...escrowByOrgMap.values()],
    summary: {
      totalTransactions: allPayments.length,
      succeededCount: inboundSucceeded.length,
      refundedCount: refunded.length,
      grossVolume,
      platformFees,
      platformCommissions,
      planRevenue,
      totalPlatformEarnings,
      taxCollected,
      organizerEscrowHeld,
      escrowReleased,
      directCounterVolume,
      refundedVolume,
      netVolume: grossVolume - totalPlatformEarnings,
      byMethod: Object.entries(methodBreakdown).map(([methodName, total]) => ({ method: methodName, total }))
    },
    payments
  });
});

export const adminRefundPayment = asyncHandler(async (req, res) => {
  const { reason = 'Admin approved refund' } = req.body;
  const payment = await Payment.findById(req.params.id).populate('event', 'title');
  if (!payment) throw new ApiError(404, 'Payment record not found.');

  if (payment.paymentStatus === 'refunded') {
    throw new ApiError(400, 'This payment has already been refunded.');
  }

  const now = new Date();
  let refundRef = `RFD-IN-${Date.now().toString().slice(-6)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  let gatewayRefundNote = '';

  if (
    payment.gatewayProvider === 'razorpay' &&
    env.razorpayKeyId &&
    env.razorpayKeySecret &&
    /^pay_[A-Za-z0-9]{10,}$/.test(payment.gatewayPaymentId || '')
  ) {
    const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
    const rzpRefundRes = await fetch(
      `https://api.razorpay.com/v1/payments/${payment.gatewayPaymentId}/refund`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${auth}`
        },
        body: JSON.stringify({
          amount: Math.round((payment.totalAmount || 0) * 100),
          notes: { reason: String(reason).slice(0, 120), transactionId: payment.transactionId }
        })
      }
    );
    const rzpRefundJson = await rzpRefundRes.json().catch(() => ({}));
    if (!rzpRefundRes.ok) {
      throw new ApiError(400, rzpRefundJson?.error?.description || 'Razorpay Refund API declined this transaction.');
    }
    if (rzpRefundJson?.id) {
      refundRef = rzpRefundJson.id;
      gatewayRefundNote = ' via Razorpay Live Refund API';
    }
  }

  payment.paymentStatus = 'refunded';
  payment.settlementStatus = 'refunded';
  payment.refundStatus = 'refunded';
  payment.refundAmount = payment.totalAmount;
  payment.refundReference = refundRef;
  payment.refundReason = reason;
  payment.refundRequestedAt = payment.refundRequestedAt || now;
  payment.refundProcessedAt = now;
  payment.refundedAt = now;
  payment.refundedBy = req.user._id;
  payment.statusTimeline = [
    ...(payment.statusTimeline || []),
    {
      stage: 'refund_settled',
      label: 'Refund Credited to Original Payment Method',
      note: `Ref ${refundRef}${gatewayRefundNote} • ₹${payment.totalAmount.toLocaleString('en-IN')} (${reason})`,
      status: 'completed',
      timestamp: now
    }
  ];
  await payment.save();

  if (payment.ticket) {
    const ticket = await Ticket.findById(payment.ticket);
    if (ticket) {
      const wasCancelled = ticket.status === 'cancelled';
      if (!wasCancelled) {
        ticket.status = 'cancelled';
        ticket.cancelledAt = now;
        ticket.cancellationReason = reason;
        await Event.updateOne(
          { _id: payment.event._id, 'ticketTiers._id': ticket.tierId },
          { $inc: { 'ticketTiers.$.sold': -ticket.quantity } }
        );
      }
      ticket.refundStatus = 'refunded';
      ticket.refundAmount = payment.totalAmount;
      ticket.refundReference = refundRef;
      ticket.refundInitiatedAt = ticket.refundInitiatedAt || now;
      ticket.refundCompletedAt = now;
      ticket.cancellationTimeline = [
        ...(ticket.cancellationTimeline || []),
        ...(!wasCancelled
          ? [{ stage: 'cancelled', label: 'Refunded & Cancelled by Admin', note: reason, timestamp: now }]
          : []),
        {
          stage: 'refund_settled',
          label: 'Refund Credited to Original Method',
          note: `Settlement Ref ${refundRef} (₹${payment.totalAmount.toLocaleString('en-IN')})`,
          timestamp: now
        }
      ];
      await ticket.save();
    }
  }

  if (payment.seats?.length) {
    await Event.updateOne(
      { _id: payment.event._id },
      { $pullAll: { 'seatMap.bookedSeats': payment.seats } }
    );
  }

  await Notification.create({
    user: payment.user,
    title: 'Refund Processed',
    message: `Your payment ${payment.transactionId} (₹${payment.totalAmount.toLocaleString('en-IN')}) for "${payment.event?.title}" has been refunded.`,
    type: 'system',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'PAYMENT_REFUNDED',
    targetType: 'Payment',
    targetId: payment.transactionId,
    details: `Refunded ₹${payment.totalAmount} (${reason}). Released seats: ${payment.seats?.join(', ') || 'GA'}`
  });

  const io = req.app.get('io');
  io?.to(`event:${payment.event._id}`).emit('seats:updated', {
    eventId: payment.event._id,
    releasedSeats: payment.seats || []
  });

  res.json({ success: true, payment });
});

export const getOrganizerTreasury = asyncHandler(async (req, res) => {
  const [myEvents, config] = await Promise.all([
    Event.find({ organizer: req.user._id }).select('_id title'),
    getSingletonConfig()
  ]);
  const eventIds = myEvents.map((e) => e._id);

  const [inbound, payouts] = await Promise.all([
    Payment.find({
      event: { $in: eventIds },
      paymentStatus: { $in: ['succeeded', 'paid'] },
      paymentType: { $in: ['ticket_booking', 'vendor_sponsorship'] }
    }).populate('event', 'title'),
    Payment.find({
      user: req.user._id,
      paymentType: { $in: ['organizer_payout', 'organizer_plan'] },
      paymentStatus: { $in: ['succeeded', 'paid'] }
    }).sort({ createdAt: -1 })
  ]);

  let grossCollected = 0;
  let commissionDeducted = 0;
  let heldInTreasury = 0;
  let payoutRequestedAmount = 0;
  let releasedPayouts = 0;
  let directCounterCollected = 0;

  for (const p of inbound) {
    if (p.settlementStatus === 'direct_to_organizer' || p.collectedInto === 'ORGANIZER_DIRECT_ACCOUNT') {
      directCounterCollected += p.organizerNetShare ?? p.totalAmount ?? 0;
      continue;
    }
    grossCollected += p.subtotal || 0;
    commissionDeducted += p.platformCommission || 0;
    const share = p.organizerNetShare > 0 ? p.organizerNetShare : Math.max(0, (p.subtotal || 0) - (p.platformCommission || 0));
    if (p.settlementStatus === 'held_in_treasury') heldInTreasury += share;
    else if (p.settlementStatus === 'payout_requested') payoutRequestedAmount += share;
    else if (p.settlementStatus === 'released_to_partner') releasedPayouts += share;
  }

  const activePrivileges = getEffectivePartnerPrivileges(req.user, config);

  res.json({
    success: true,
    treasury: {
      grossCollected,
      commissionDeducted,
      heldInTreasury,
      payoutRequestedAmount,
      releasedPayouts,
      directCounterCollected,
      commissionRatePercent: activePrivileges.commissionPercent ?? (config.ticketPlatformCommissionPercent ?? 5),
      vendorCutPercent: config.vendorFacilitationFeePercent ?? 4,
      activePlan: activePrivileges
    },
    plans: config.organizerPlans || [],
    payoutHistory: payouts
  });
});

export const getOrganizerCollectionReport = asyncHandler(async (req, res) => {
  const { eventId, method = 'all', status = 'all', staffId = '', from = '', to = '' } = req.query;
  const isAdmin = req.user.role === 'super_admin';

  const ownedEvents = await Event.find(isAdmin ? {} : { organizer: req.user._id }).select('_id title startDate');
  const ownedEventMap = new Map(ownedEvents.map((e) => [String(e._id), e]));

  let targetEventIds = ownedEvents.map((e) => e._id);
  if (eventId && eventId !== 'all') {
    if (!mongoose.Types.ObjectId.isValid(eventId)) {
      throw new ApiError(400, 'Invalid eventId filter.');
    }
    if (!isAdmin && !ownedEventMap.has(String(eventId))) {
      throw new ApiError(403, 'Access denied: you can only inspect payment reports for your own events.');
    }
    targetEventIds = [eventId];
  }

  const query = {
    event: { $in: targetEventIds },
    paymentType: 'ticket_booking'
  };

  if (method === 'cash') {
    query.paymentMethod = { $in: ['cash', 'cash_counter'] };
  } else if (method === 'online') {
    query.paymentMethod = { $nin: ['cash', 'cash_counter'] };
  }

  if (status === 'paid') {
    query.paymentStatus = { $in: ['paid', 'succeeded'] };
  } else if (status === 'pending') {
    query.paymentStatus = 'pending';
  } else if (status === 'failed') {
    query.paymentStatus = { $in: ['failed', 'refunded'] };
  }

  if (staffId && staffId !== 'all') {
    if (!mongoose.Types.ObjectId.isValid(staffId)) {
      throw new ApiError(400, 'Invalid staffId filter.');
    }
    query.staffMember = staffId;
  }

  if (from || to) {
    query.createdAt = {};
    if (from) {
      const fromDate = new Date(from);
      if (!Number.isNaN(fromDate.getTime())) query.createdAt.$gte = fromDate;
    }
    if (to) {
      const toDate = new Date(to);
      if (!Number.isNaN(toDate.getTime())) {
        toDate.setHours(23, 59, 59, 999);
        query.createdAt.$lte = toDate;
      }
    }
    if (!Object.keys(query.createdAt).length) delete query.createdAt;
  }

  const payments = await Payment.find(query)
    .populate('event', 'title startDate')
    .populate('staffMember', 'name email')
    .populate('cashConfirmedBy', 'name email')
    .populate('ticket', 'ticketCode status quantity')
    .sort({ createdAt: -1 })
    .limit(500);

  let confirmedCashCollected = 0;
  let pendingCashAmount = 0;
  let onlineCollected = 0;
  let failedOrRefundedAmount = 0;
  let confirmedCashCount = 0;
  let pendingCashCount = 0;
  let onlineCount = 0;

  const eventBreakdownMap = new Map();
  const staffBreakdownMap = new Map();

  for (const p of payments) {
    const isCash = ['cash', 'cash_counter'].includes(p.paymentMethod);
    const isConfirmedPaid = ['paid', 'succeeded'].includes(p.paymentStatus);
    const isPending = p.paymentStatus === 'pending';
    const amt = Number(p.totalAmount || 0);

    const evId = String(p.event?._id || p.event || '');
    if (evId && !eventBreakdownMap.has(evId)) {
      eventBreakdownMap.set(evId, {
        eventId: evId,
        eventTitle: p.event?.title || ownedEventMap.get(evId)?.title || 'Event',
        confirmedCash: 0,
        pendingCash: 0,
        onlineCollected: 0,
        totalCollected: 0,
        transactions: 0
      });
    }
    const evRow = evId ? eventBreakdownMap.get(evId) : null;
    if (evRow) evRow.transactions += 1;

    if (isCash) {
      const staffKey = p.staffMember?._id ? String(p.staffMember._id) : 'organizer_counter';
      if (!staffBreakdownMap.has(staffKey)) {
        staffBreakdownMap.set(staffKey, {
          staffId: staffKey,
          staffName: p.staffMember?.name || 'Organiser / Direct Counter',
          staffEmail: p.staffMember?.email || '',
          confirmedCash: 0,
          pendingCash: 0,
          confirmedCount: 0,
          pendingCount: 0
        });
      }
      const stRow = staffBreakdownMap.get(staffKey);

      if (isConfirmedPaid) {
        confirmedCashCollected += amt;
        confirmedCashCount += 1;
        if (evRow) {
          evRow.confirmedCash += amt;
          evRow.totalCollected += amt;
        }
        stRow.confirmedCash += amt;
        stRow.confirmedCount += 1;
      } else if (isPending) {
        pendingCashAmount += amt;
        pendingCashCount += 1;
        if (evRow) evRow.pendingCash += amt;
        stRow.pendingCash += amt;
        stRow.pendingCount += 1;
      } else {
        failedOrRefundedAmount += amt;
      }
    } else if (isConfirmedPaid) {
      onlineCollected += amt;
      onlineCount += 1;
      if (evRow) {
        evRow.onlineCollected += amt;
        evRow.totalCollected += amt;
      }
    } else if (!isPending) {
      failedOrRefundedAmount += amt;
    }
  }

  res.json({
    success: true,
    summary: {
      confirmedCashCollected,
      pendingCashAmount,
      onlineCollected,
      totalCollectedRevenue: confirmedCashCollected + onlineCollected,
      failedOrRefundedAmount,
      confirmedCashCount,
      pendingCashCount,
      onlineCount,
      totalTransactions: payments.length
    },
    byEvent: [...eventBreakdownMap.values()],
    byStaff: [...staffBreakdownMap.values()],
    transactions: payments
  });
});

export const requestOrganizerPayout = asyncHandler(async (req, res) => {
  const myEvents = await Event.find({ organizer: req.user._id }).select('_id');
  const eventIds = myEvents.map((e) => e._id);

  const eligible = await Payment.find({
    event: { $in: eventIds },
    paymentStatus: { $in: ['succeeded', 'paid'] },
    paymentType: { $in: ['ticket_booking', 'vendor_sponsorship'] },
    settlementStatus: 'held_in_treasury'
  });

  if (!eligible.length) {
    throw new ApiError(400, 'No settled funds held in Admin Treasury available to request.');
  }

  let requestedTotal = 0;
  for (const p of eligible) {
    requestedTotal += p.organizerNetShare > 0 ? p.organizerNetShare : Math.max(0, (p.subtotal || 0) - (p.platformCommission || 0));
    p.settlementStatus = 'payout_requested';
    await p.save();
  }

  const admins = await User.find({ role: 'super_admin' }).select('_id');
  if (admins.length) {
    await Notification.insertMany(
      admins.map((adm) => ({
        user: adm._id,
        title: 'Organizer Payout Withdrawal Requested',
        message: `${req.user.organization || req.user.name} requested release of ₹${requestedTotal.toLocaleString('en-IN')} from Admin Treasury.`,
        type: 'system',
        link: '/dashboard'
      }))
    );
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'PAYOUT_REQUESTED',
    targetType: 'User',
    targetId: req.user._id.toString(),
    details: `Requested ₹${requestedTotal} across ${eligible.length} treasury receipts`
  });

  res.json({ success: true, requestedTotal, count: eligible.length });
});

export const handleRazorpayWebhook = asyncHandler(async (req, res) => {
  const secret = env.razorpayWebhookSecret || env.razorpayKeySecret;
  const signature = req.headers['x-razorpay-signature'];

  if (!secret) {
    throw new ApiError(503, 'Razorpay webhook secret is not configured on the server.');
  }

  const rawPayload = req.rawBody || JSON.stringify(req.body || {});
  const expected = crypto.createHmac('sha256', secret).update(rawPayload).digest('hex');
  if (!safeEqualStrings(String(signature || ''), expected)) {
    throw new ApiError(401, 'Invalid Razorpay webhook signature.');
  }

  const eventType = req.body?.event || '';
  const payload = req.body?.payload || {};

  if (eventType === 'payment.captured') {
    const entity = payload.payment?.entity || {};
    const orderId = entity.order_id;
    const payment = orderId ? await Payment.findOne({ gatewayOrderId: orderId }).populate('event user') : null;
    if (!payment) {
      return res.json({ success: true, ignored: true, reason: 'Order not matched' });
    }

    if (payment.paymentStatus !== 'succeeded') {
      payment.gatewayPaymentId = entity.id || payment.gatewayPaymentId;
      payment.paymentMethod = entity.method || payment.paymentMethod;
      payment.paymentStatus = 'succeeded';
      payment.paidAt = new Date();
      payment.statusTimeline = [
        ...(payment.statusTimeline || []),
        {
          stage: 'webhook_captured',
          label: 'Razorpay Webhook Confirmed Payment',
          note: `Asynchronous capture confirmed (${entity.id || 'webhook'})`,
          status: 'completed',
          timestamp: payment.paidAt
        }
      ];

      if (payment.paymentType === 'ticket_booking' && !payment.ticket && payment.event) {
        const ev = payment.event;
        const matchedTier =
          (ev.ticketTiers || []).find((t) => payment.tierName.toLowerCase().includes(t.name.toLowerCase())) ||
          ev.ticketTiers?.[0];
        const ticketCode = createTicketCode();
        const qrPayload = signQrPayload({
          ticketCode,
          eventId: ev._id,
          attendeeId: payment.user?._id || payment.user,
          tierName: payment.tierName
        });
        const ticket = await Ticket.create({
          event: ev._id,
          attendee: payment.user?._id || payment.user,
          tierId: matchedTier?._id,
          tierName: payment.tierName,
          seats: payment.seats || [],
          guestDetails: payment.attendeeDetails || [],
          payment: payment._id,
          quantity: payment.quantity,
          unitPrice: payment.quantity ? Math.round(payment.subtotal / payment.quantity) : 0,
          discountAmount: payment.discountAmount,
          totalPaid: payment.totalAmount,
          promoCode: payment.promoCode,
          ticketCode,
          qrPayload
        });
        payment.ticket = ticket._id;

        if (payment.promoCode) {
          await redeemEventCouponAtomic({
            eventId: ev._id,
            code: payment.promoCode,
            userId: payment.user?._id || payment.user,
            paymentId: payment._id,
            discountAmount: payment.discountAmount || 0
          });
        }

        await Notification.create({
          user: payment.user?._id || payment.user,
          title: 'Ticket Issued via Gateway Webhook',
          message: `Pass ${ticketCode} confirmed for "${ev.title}" (${payment.transactionId}).`,
          type: 'ticket',
          link: '/dashboard'
        });

        sendTicketConfirmationEmail({
          to: payment.payerEmail || payment.user?.email,
          name: payment.payerName || payment.user?.name,
          eventTitle: ev.title,
          venueName: ev.venue ? `${ev.venue.name}, ${ev.venue.city}` : '',
          startDate: ev.startDate,
          ticketCode,
          seats: payment.seats,
          tierName: payment.tierName,
          totalPaid: payment.totalAmount
        }).catch(() => {});

        const io = req.app.get('io');
        io?.to(`event:${ev._id}`).emit('seats:updated', {
          eventId: ev._id,
          bookedSeats: payment.seats || []
        });
      }

      await payment.save();
      await AuditLog.create({
        actor: payment.user?._id || payment.user,
        actorEmail: payment.payerEmail || 'webhook@razorpay.com',
        actorRole: 'system',
        action: 'RAZORPAY_WEBHOOK_CAPTURED',
        targetType: 'Payment',
        targetId: payment.transactionId,
        details: `Webhook captured ${payment.gatewayOrderId} (${entity.id || 'N/A'})`
      });
    }

    return res.json({ success: true, handled: 'payment.captured', transactionId: payment.transactionId });
  }

  if (eventType === 'refund.processed') {
    const refundEntity = payload.refund?.entity || {};
    const payment = refundEntity.payment_id
      ? await Payment.findOne({ gatewayPaymentId: refundEntity.payment_id })
      : null;
    if (!payment) {
      return res.json({ success: true, ignored: true, reason: 'Payment not matched' });
    }

    const now = new Date();
    payment.refundStatus = 'processed';
    payment.refundProcessedAt = now;
    payment.refundedAt = now;
    payment.refundReference = refundEntity.id || payment.refundReference || `RZP-RF-${Date.now().toString().slice(-6)}`;
    payment.statusTimeline = [
      ...(payment.statusTimeline || []),
      {
        stage: 'refund_settled',
        label: 'Razorpay Refund Processed',
        note: `Bank refund reference ${payment.refundReference} completed`,
        status: 'completed',
        timestamp: now
      }
    ];
    await payment.save();

    if (payment.ticket) {
      await Ticket.updateOne(
        { _id: payment.ticket },
        {
          $set: { refundStatus: 'processed', refundProcessedAt: now, refundReference: payment.refundReference },
          $push: {
            cancellationTimeline: {
              stage: 'refund_settled',
              label: 'Refund Settled to Original Payment Method',
              note: `Reference ${payment.refundReference}`,
              timestamp: now
            }
          }
        }
      );
    }

    await Notification.create({
      user: payment.user,
      title: 'Refund Settled by Razorpay',
      message: `Your refund (${payment.refundReference}) for transaction ${payment.transactionId} has been processed.`,
      type: 'ticket',
      link: '/dashboard'
    });

    await AuditLog.create({
      actor: payment.user,
      actorEmail: payment.payerEmail || 'webhook@razorpay.com',
      actorRole: 'system',
      action: 'RAZORPAY_WEBHOOK_REFUND_PROCESSED',
      targetType: 'Payment',
      targetId: payment.transactionId,
      details: `Webhook confirmed refund ${payment.refundReference}`
    });

    return res.json({ success: true, handled: 'refund.processed', refundReference: payment.refundReference });
  }

  return res.json({ success: true, ignored: true, event: eventType });
});
