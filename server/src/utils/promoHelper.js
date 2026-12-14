import { Event } from '../models/Event.js';
import { Ticket } from '../models/Ticket.js';
import { Payment } from '../models/Payment.js';
import { ApiError } from '../middleware/errorHandler.js';

export const PROMO_HOLD_WINDOW_MS = 10 * 60 * 1000;

export const DEFAULT_ATTRACTIVE_PROMOS = [
  {
    code: 'INDIA20',
    title: 'India Fest Special',
    description: 'Flat 20% off on your ticket subtotal',
    discountType: 'percentage',
    discountValue: 20,
    discountPercent: 20,
    maxUses: 200,
    perUserLimit: 1,
    active: true
  },
  {
    code: 'EARLYBIRD15',
    title: 'Early Bird Saver',
    description: 'Save 15% on early reservations',
    discountType: 'percentage',
    discountValue: 15,
    discountPercent: 15,
    maxUses: 150,
    perUserLimit: 1,
    active: true
  },
  {
    code: 'WELCOME10',
    title: 'Welcome Privilege',
    description: 'Instant 10% welcome discount on ticket subtotal',
    discountType: 'percentage',
    discountValue: 10,
    discountPercent: 10,
    maxUses: 300,
    perUserLimit: 1,
    active: true
  }
];

function resolveDiscountFields(promo = {}) {
  const discountType = promo.discountType === 'fixed' ? 'fixed' : 'percentage';
  const rawValue =
    discountType === 'fixed'
      ? Number(promo.discountValue ?? 0)
      : Number(promo.discountValue ?? promo.discountPercent ?? 0);
  const discountValue = Math.max(0, discountType === 'percentage' ? Math.min(100, rawValue) : rawValue);
  const discountPercent = discountType === 'percentage' ? discountValue : 0;
  return {
    discountType,
    discountValue,
    discountPercent,
    minBookingAmount: Math.max(0, Number(promo.minBookingAmount || 0)),
    maxDiscountAmount: Math.max(0, Number(promo.maxDiscountAmount || 0)),
    perUserLimit: Math.max(1, Number(promo.perUserLimit || 1))
  };
}

function inferPromoCopy(promo) {
  const { discountType, discountValue, minBookingAmount, maxDiscountAmount } = resolveDiscountFields(promo);
  const minNote = minBookingAmount > 0 ? ` on bookings ≥ ₹${minBookingAmount.toLocaleString('en-IN')}` : '';
  const capNote = maxDiscountAmount > 0 && discountType === 'percentage' ? ` (max ₹${maxDiscountAmount.toLocaleString('en-IN')})` : '';
  const title =
    promo.title?.trim() ||
    (discountType === 'fixed'
      ? `Flat ₹${discountValue.toLocaleString('en-IN')} Off`
      : discountValue === 100
      ? 'VIP Complimentary Pass'
      : discountValue >= 20
      ? 'Featured Savings'
      : 'Event Privilege');
  const description =
    promo.description?.trim() ||
    (discountType === 'fixed'
      ? `Flat ₹${discountValue.toLocaleString('en-IN')} instant discount${minNote}`
      : discountValue === 100
      ? '100% pass fee waiver'
      : `Flat ${discountValue}% instant savings${capNote}${minNote}`);
  return { title, description };
}

export function normalizeEventPromos(existingPromos = []) {
  const normalized = [];
  const seen = new Set();

  for (const raw of existingPromos || []) {
    const code = String(raw?.code || '').trim().toUpperCase();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    const plain = raw?.toObject ? raw.toObject() : { ...raw };
    const resolved = resolveDiscountFields(plain);
    const copy = inferPromoCopy(plain);
    normalized.push({
      ...plain,
      code,
      title: copy.title,
      description: copy.description,
      ...resolved,
      maxUses: Math.max(1, Number(plain.maxUses) || 100),
      usedCount: Math.max(0, Number(plain.usedCount) || 0),
      totalDiscountGranted: Math.max(0, Number(plain.totalDiscountGranted) || 0),
      usedBy: Array.isArray(plain.usedBy) ? plain.usedBy : [],
      redemptions: Array.isArray(plain.redemptions) ? plain.redemptions : [],
      active: plain.active !== false
    });
  }

  return normalized;
}

export function mergeAttractiveStarterPromos(existingPromos = []) {
  const normalized = normalizeEventPromos(existingPromos);
  const seen = new Set(normalized.map((p) => p.code));

  for (const starter of DEFAULT_ATTRACTIVE_PROMOS) {
    if (normalized.length >= 3) break;
    if (seen.has(starter.code)) continue;
    seen.add(starter.code);
    normalized.push({ ...starter, usedCount: 0, totalDiscountGranted: 0, usedBy: [], redemptions: [] });
  }

  return normalized;
}

export function computePromoDiscount(promo, subtotal = 0) {
  const safeSubtotal = Math.max(0, Number(subtotal) || 0);
  const { discountType, discountValue, minBookingAmount, maxDiscountAmount } = resolveDiscountFields(promo);
  if (safeSubtotal <= 0 || safeSubtotal < minBookingAmount) {
    return 0;
  }
  let discount =
    discountType === 'fixed'
      ? Math.round(discountValue)
      : Math.round((safeSubtotal * discountValue) / 100);
  if (maxDiscountAmount > 0 && discount > maxDiscountAmount) {
    discount = Math.round(maxDiscountAmount);
  }
  return Math.max(0, Math.min(safeSubtotal, discount));
}

export function findAndValidatePromoRule(event, rawCode, nowOrOpts = new Date()) {
  const opts = nowOrOpts instanceof Date ? { now: nowOrOpts } : (nowOrOpts || {});
  const now = opts.now instanceof Date ? opts.now : new Date();
  const subtotal = opts.subtotal !== undefined && opts.subtotal !== null ? Number(opts.subtotal) : null;

  const cleanCode = String(rawCode || '').trim().toUpperCase();
  if (!cleanCode) {
    throw new ApiError(400, 'Please enter a coupon code.');
  }

  const promo = (event?.promoCodes || []).find((p) => String(p.code || '').trim().toUpperCase() === cleanCode);
  if (!promo) {
    throw new ApiError(404, `Coupon code "${cleanCode}" is not valid for this event.`);
  }
  if (promo.active === false) {
    throw new ApiError(400, `Coupon code "${cleanCode}" is no longer active.`);
  }
  if (promo.startsAt && new Date(promo.startsAt).getTime() > now.getTime()) {
    throw new ApiError(
      400,
      `Coupon code "${cleanCode}" is not active until ${new Date(promo.startsAt).toLocaleString('en-IN')}.`
    );
  }
  if (promo.expiresAt && new Date(promo.expiresAt).getTime() < now.getTime()) {
    throw new ApiError(400, `Coupon code "${cleanCode}" has expired.`);
  }
  if (promo.maxUses && (promo.usedCount || 0) >= promo.maxUses) {
    throw new ApiError(400, `Coupon code "${cleanCode}" has reached its redemption cap.`);
  }

  const resolved = resolveDiscountFields(promo);
  if (subtotal !== null && Number.isFinite(subtotal) && resolved.minBookingAmount > 0 && subtotal < resolved.minBookingAmount) {
    throw new ApiError(
      400,
      `Coupon "${cleanCode}" requires a minimum booking amount of ₹${resolved.minBookingAmount.toLocaleString('en-IN')}.`
    );
  }

  const copy = inferPromoCopy(promo);
  const calculatedDiscount = subtotal !== null && Number.isFinite(subtotal) ? computePromoDiscount(promo, subtotal) : 0;

  return {
    promo,
    cleanCode,
    title: copy.title,
    description: copy.description,
    discountType: resolved.discountType,
    discountValue: resolved.discountValue,
    discountPercent: resolved.discountPercent,
    minBookingAmount: resolved.minBookingAmount,
    maxDiscountAmount: resolved.maxDiscountAmount,
    perUserLimit: resolved.perUserLimit,
    calculatedDiscount,
    remainingUses: Math.max(0, (promo.maxUses || 100) - (promo.usedCount || 0)),
    startsAt: promo.startsAt || null,
    expiresAt: promo.expiresAt || null
  };
}

export function countUserPromoRedemptions({ promo, cleanCode, userId, userTickets = [], userPayments = [], now = new Date() }) {
  if (!userId || !cleanCode) return 0;
  const uid = String(userId);
  const holdCutoffMs = now.getTime() - PROMO_HOLD_WINDOW_MS;

  const seenPaymentIds = new Set();
  let count = 0;

  for (const t of userTickets || []) {
    if (t.status !== 'cancelled' && String(t.promoCode || '').trim().toUpperCase() === cleanCode) {
      count += 1;
      if (t.payment) seenPaymentIds.add(String(t.payment));
    }
  }

  for (const p of userPayments || []) {
    if (String(p.promoCode || '').trim().toUpperCase() !== cleanCode) continue;
    if (p._id && seenPaymentIds.has(String(p._id))) continue;
    if (p.paymentStatus === 'succeeded' || p.paymentStatus === 'paid') {
      count += 1;
    } else if (p.paymentStatus === 'pending') {
      const ts = p.createdAt ? new Date(p.createdAt).getTime() : now.getTime();
      if (ts >= holdCutoffMs) count += 1;
    }
  }

  // Fallback for test mocks or direct event.promoCodes[].usedBy without ticket rows
  if (count === 0 && Array.isArray(promo?.usedBy) && promo.usedBy.some((id) => String(id) === uid)) {
    const redemptionMatches = Array.isArray(promo?.redemptions)
      ? promo.redemptions.filter((r) => String(r.user) === uid).length
      : 0;
    count = Math.max(1, redemptionMatches);
  }

  return count;
}

export function hasUserRedeemedPromo({ promo, cleanCode, userId, userTickets = [], userPayments = [], now = new Date() }) {
  const perUserLimit = Math.max(1, Number(promo?.perUserLimit || 1));
  return countUserPromoRedemptions({ promo, cleanCode, userId, userTickets, userPayments, now }) >= perUserLimit;
}

export async function getUserRedeemedPromoSet(eventId, userId, promoCodes = [], now = new Date()) {
  const redeemed = new Set();
  if (!userId || !eventId) return redeemed;

  const holdCutoff = new Date(now.getTime() - PROMO_HOLD_WINDOW_MS);
  const [userTickets, userPayments] = await Promise.all([
    Ticket.find({
      event: eventId,
      attendee: userId,
      promoCode: { $ne: '' },
      status: { $ne: 'cancelled' }
    }).select('promoCode status payment'),
    Payment.find({
      event: eventId,
      user: userId,
      paymentType: 'ticket_booking',
      promoCode: { $ne: '' },
      $or: [
        { paymentStatus: { $in: ['succeeded', 'paid'] } },
        { paymentStatus: 'pending', createdAt: { $gte: holdCutoff } }
      ]
    }).select('promoCode paymentStatus createdAt')
  ]);

  for (const p of promoCodes || []) {
    const cleanCode = String(p.code || '').trim().toUpperCase();
    if (!cleanCode) continue;
    if (hasUserRedeemedPromo({ promo: p, cleanCode, userId, userTickets, userPayments, now })) {
      redeemed.add(cleanCode);
    }
  }

  return redeemed;
}

export async function validatePromoCodeForUser({ event, code, userId, subtotal = null, now = new Date() }) {
  const validated = findAndValidatePromoRule(event, code, { now, subtotal });
  if (userId) {
    const holdCutoff = new Date(now.getTime() - PROMO_HOLD_WINDOW_MS);
    const [userTickets, userPayments] = await Promise.all([
      Ticket.find({
        event: event._id,
        attendee: userId,
        promoCode: validated.cleanCode,
        status: { $ne: 'cancelled' }
      }).select('promoCode status payment'),
      Payment.find({
        event: event._id,
        user: userId,
        paymentType: 'ticket_booking',
        promoCode: validated.cleanCode,
        $or: [
          { paymentStatus: { $in: ['succeeded', 'paid'] } },
          { paymentStatus: 'pending', createdAt: { $gte: holdCutoff } }
        ]
      }).select('promoCode paymentStatus createdAt')
    ]);

    const usedByUserCount = countUserPromoRedemptions({
      promo: validated.promo,
      cleanCode: validated.cleanCode,
      userId,
      userTickets,
      userPayments,
      now
    });

    if (usedByUserCount >= validated.perUserLimit) {
      throw new ApiError(
        400,
        validated.perUserLimit === 1
          ? `Coupon code "${validated.cleanCode}" has already been used by your account for this event. Each coupon can only be used once per user.`
          : `Coupon code "${validated.cleanCode}" has reached its per-customer limit (${validated.perUserLimit}) for this event.`
      );
    }
  }

  return validated;
}

export function serializeEventPromosForClient(promoCodes = [], redeemedSet = new Set()) {
  return (promoCodes || []).map((raw) => {
    const plain = raw?.toObject ? raw.toObject() : { ...raw };
    const code = String(plain.code || '').trim().toUpperCase();
    const resolved = resolveDiscountFields(plain);
    const copy = inferPromoCopy(plain);
    const maxUses = Math.max(1, Number(plain.maxUses) || 100);
    const usedCount = Math.max(0, Number(plain.usedCount) || 0);
    const { usedBy, redemptions, ...safeFields } = plain;
    return {
      ...safeFields,
      ...resolved,
      code,
      title: copy.title,
      description: copy.description,
      maxUses,
      usedCount,
      totalDiscountGranted: Math.max(0, Number(plain.totalDiscountGranted) || 0),
      remainingUses: Math.max(0, maxUses - usedCount),
      alreadyUsed: redeemedSet.has(code)
    };
  });
}

export function sanitizeEventForResponse(eventDoc, redeemedSet = new Set()) {
  const plain = eventDoc?.toObject ? eventDoc.toObject() : { ...eventDoc };
  plain.promoCodes = serializeEventPromosForClient(plain.promoCodes || [], redeemedSet);
  return plain;
}

export async function redeemEventCouponAtomic({ eventId, code, userId, paymentId = null, discountAmount = 0 }) {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode || !eventId) return false;

  const ev = await Event.findById(eventId).select('promoCodes');
  const rule = (ev?.promoCodes || []).find((p) => String(p.code || '').toUpperCase() === cleanCode);
  if (!rule) return false;
  const maxUses = Math.max(1, Number(rule.maxUses) || 100);

  const matchQuery = {
    _id: eventId,
    promoCodes: {
      $elemMatch: {
        code: cleanCode,
        active: { $ne: false },
        usedCount: { $lt: maxUses },
        ...(paymentId ? { 'redemptions.payment': { $ne: paymentId } } : {})
      }
    }
  };

  const updateOps = {
    $inc: {
      'promoCodes.$.usedCount': 1,
      'promoCodes.$.totalDiscountGranted': Math.max(0, Number(discountAmount) || 0)
    },
    ...(userId ? { $addToSet: { 'promoCodes.$.usedBy': userId } } : {}),
    $push: {
      'promoCodes.$.redemptions': {
        user: userId || undefined,
        payment: paymentId || undefined,
        discountAmount: Math.max(0, Number(discountAmount) || 0),
        redeemedAt: new Date()
      }
    }
  };

  const res = await Event.updateOne(matchQuery, updateOps);
  return (res.modifiedCount || 0) > 0;
}
