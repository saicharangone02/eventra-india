import crypto from 'crypto';
import { Event } from '../models/Event.js';
import { Ticket } from '../models/Ticket.js';
import { Payment } from '../models/Payment.js';
import { User, ensureOrganizerId } from '../models/User.js';
import { AuditLog } from '../models/AuditLog.js';
import { StaffAssignment } from '../models/StaffAssignment.js';
import { Notification } from '../models/Notification.js';
import { ROLES } from '../constants/roles.js';
import {
  createTicketCode,
  signQrPayload,
  verifyQrPayload,
  generateQrDataUrl
} from '../services/qrService.js';
import { sendTicketConfirmationEmail, sendWaitlistAvailableEmail } from '../services/emailService.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { validatePromoCodeForUser, redeemEventCouponAtomic } from '../utils/promoHelper.js';
import {
  createBulkBatchCode,
  verifyOrganizerIdentityMatch,
  computeBulkPricing,
  normalizeBulkDelegates
} from '../utils/bulkTicketHelper.js';
import { assertEventOpenForRegistration } from '../utils/eventLifecycle.js';
import { assertOrganizerOwnsEvent } from '../utils/organizerIsolation.js';

async function assertGatePermission(user, event, requiredPermission = 'qr_verification') {
  if (!event) throw new ApiError(404, 'Event not found.');
  if (user.role === ROLES.SUPER_ADMIN) return { gate: 'Admin Override' };
  if (user.role === ROLES.ORGANIZER) {
    assertOrganizerOwnsEvent(user, event, 'verify passes or access event gate operations');
    return { gate: 'Organizer Desk' };
  }
  if (user.role === ROLES.STAFF) {
    const assignment = await StaffAssignment.findOne({ event: event._id, staffUser: user._id });
    if (!assignment || ['revoked', 'inactive'].includes(assignment.status) || assignment.invitationStatus === 'revoked') {
      throw new ApiError(403, 'You do not have active ground staff access for this event.');
    }
    if (requiredPermission && !(assignment.permissions || []).includes(requiredPermission)) {
      throw new ApiError(403, `Access denied: missing "${requiredPermission}" permission for this event.`);
    }
    return { gate: assignment.assignedGate, assignment };
  }
  throw new ApiError(403, 'Only event organizers, admins, or assigned ground staff can access event operations.');
}

export const bookTicket = asyncHandler(async (req, res) => {
  const { eventId, tierId, quantity = 1, promoCode = '', attendeeDetails = [] } = req.body;
  const MAX_SEATS_PER_USER = 4;
  const rawQty = Number(quantity) || 1;
  if (rawQty < 1 || rawQty > MAX_SEATS_PER_USER) {
    throw new ApiError(400, `Maximum ${MAX_SEATS_PER_USER} seats/passes allowed per user per event.`);
  }
  const qty = rawQty;

  const event = await Event.findById(eventId);
  if (!event) throw new ApiError(404, 'Event not found.');
  assertEventOpenForRegistration(event, ApiError);

  const activeUserTickets = await Ticket.find({
    event: event._id,
    attendee: req.user._id,
    status: { $ne: 'cancelled' }
  }).select('seats quantity');
  const alreadyBookedByUser = activeUserTickets.reduce(
    (sum, t) => sum + (t.seats?.length || t.quantity || 1),
    0
  );
  if (alreadyBookedByUser + qty > MAX_SEATS_PER_USER) {
    const remaining = Math.max(0, MAX_SEATS_PER_USER - alreadyBookedByUser);
    throw new ApiError(
      400,
      `Seat limit exceeded: you already hold ${alreadyBookedByUser} of ${MAX_SEATS_PER_USER} allowed passes/seats for this event (remaining: ${remaining}).`
    );
  }

  const tier = event.ticketTiers.id(tierId);
  if (!tier) throw new ApiError(404, 'Selected ticket tier not found.');

  let discountAmount = 0;
  let appliedPromo = '';
  const subtotal = tier.price * qty;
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

  const reservedEvent = await Event.findOneAndUpdate(
    {
      _id: eventId,
      ticketTiers: {
        $elemMatch: {
          _id: tierId,
          sold: { $lte: tier.capacity - qty }
        }
      }
    },
    { $inc: { 'ticketTiers.$.sold': qty } },
    { new: true }
  );

  if (!reservedEvent) {
    throw new ApiError(409, `Not enough seats left in ${tier.name}.`);
  }

  const totalPaid = Math.max(0, subtotal - discountAmount);

  const ticketCode = createTicketCode();
  const qrPayload = signQrPayload({
    ticketCode,
    eventId: reservedEvent._id,
    attendeeId: req.user._id,
    tierName: tier.name
  });

  const guestDetails = Array.from({ length: qty }, (_, idx) => {
    const raw = Array.isArray(attendeeDetails) ? attendeeDetails[idx] || {} : {};
    return {
      seat: raw.seat || '',
      fullName: String(raw.fullName || req.user.name || 'Delegate').trim(),
      email: String(raw.email || req.user.email || '').trim(),
      phone: String(raw.phone || req.user.phone || '').trim(),
      ageGroup: String(raw.ageGroup || '26-35').trim(),
      dietaryPreference: ['Veg', 'Non-Veg', 'Jain', 'Vegan', 'None'].includes(raw.dietaryPreference) ? raw.dietaryPreference : 'Veg',
      kitSize: ['XS', 'S', 'M', 'L', 'XL', 'XXL'].includes(raw.kitSize) ? raw.kitSize : 'L',
      accessibilityNeeds: String(raw.accessibilityNeeds || 'None').trim() || 'None',
      organizationOrRole: String(raw.organizationOrRole || req.user.organization || '').trim()
    };
  });

  const ticket = await Ticket.create({
    event: reservedEvent._id,
    attendee: req.user._id,
    tierId: tier._id,
    tierName: tier.name,
    guestDetails,
    quantity: qty,
    unitPrice: tier.price,
    discountAmount,
    totalPaid,
    promoCode: appliedPromo,
    ticketCode,
    qrPayload
  });

  if (appliedPromo) {
    await redeemEventCouponAtomic({
      eventId: reservedEvent._id,
      code: appliedPromo,
      userId: req.user._id,
      discountAmount
    });
  }

  await Notification.create({
    user: req.user._id,
    title: 'Event Pass Issued',
    message: `Your ${qty}x ${tier.name} pass for "${reservedEvent.title}" is confirmed (${ticketCode}).`,
    type: 'ticket',
    link: '/dashboard'
  });

  const io = req.app.get('io');
  io?.to(`event:${reservedEvent._id}`).emit('ticket:booked', {
    eventId: reservedEvent._id,
    tierName: tier.name,
    quantity: qty
  });

  const qrDataUrl = await generateQrDataUrl(qrPayload);
  const populated = await Ticket.findById(ticket._id)
    .populate('event', 'title slug startDate endDate venue mode coverGradient coverImage');

  res.status(201).json({
    success: true,
    ticket: { ...populated.toObject(), qrDataUrl }
  });
});

export const getMyTickets = asyncHandler(async (req, res) => {
  const tickets = await Ticket.find({ attendee: req.user._id })
    .populate('event', 'title slug startDate endDate venue mode coverGradient coverImage agenda status')
    .populate('payment', 'transactionId paymentStatus paymentMethod refundStatus refundAmount refundReference refundRequestedAt refundProcessedAt refundedAt refundReason statusTimeline')
    .sort({ createdAt: -1 });

  const enriched = await Promise.all(
    tickets.map(async (t) => ({
      ...t.toObject(),
      qrDataUrl: await generateQrDataUrl(t.qrPayload)
    }))
  );

  res.json({ success: true, tickets: enriched });
});

export const cancelTicket = asyncHandler(async (req, res) => {
  const { reason = 'Cancelled by attendee via Ticket Wallet' } = req.body || {};
  const ticket = await Ticket.findById(req.params.id);
  if (!ticket) throw new ApiError(404, 'Ticket not found.');

  if (String(ticket.attendee) !== String(req.user._id) && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Not authorized to cancel this ticket.');
  }
  if (ticket.status === 'checked_in') {
    throw new ApiError(400, 'Checked-in tickets cannot be cancelled.');
  }
  if (ticket.status === 'cancelled') {
    throw new ApiError(400, 'Ticket is already cancelled.');
  }

  const now = new Date();
  const refundAmount = Number(ticket.totalPaid || 0);
  const timeline = [
    {
      stage: 'cancelled',
      label: 'Cancellation Submitted',
      note: String(reason).trim() || 'Cancelled by attendee',
      timestamp: now
    },
    {
      stage: 'inventory_released',
      label: 'Seats & Tier Quota Released',
      note: ticket.seats?.length
        ? `Released seats ${ticket.seats.join(', ')} back to venue map`
        : `${ticket.quantity}x ${ticket.tierName} returned to inventory`,
      timestamp: now
    }
  ];

  if (refundAmount > 0) {
    timeline.push({
      stage: 'refund_requested',
      label: 'Refund Queued at Admin Treasury',
      note: `₹${refundAmount.toLocaleString('en-IN')} scheduled for refund (3–5 business days)`,
      timestamp: now
    });
  }

  ticket.status = 'cancelled';
  ticket.cancelledAt = now;
  ticket.cancellationReason = String(reason).trim() || 'Cancelled by attendee';
  ticket.refundAmount = refundAmount;
  ticket.refundInitiatedAt = now;
  ticket.refundStatus = refundAmount > 0 ? 'requested' : 'no_refund_required';
  ticket.cancellationTimeline = timeline;
  await ticket.save();

  await Event.updateOne(
    { _id: ticket.event, 'ticketTiers._id': ticket.tierId },
    { $inc: { 'ticketTiers.$.sold': -ticket.quantity } }
  );

  if (ticket.seats?.length) {
    await Event.updateOne(
      { _id: ticket.event },
      { $pullAll: { 'seatMap.bookedSeats': ticket.seats } }
    );
  }

  if (ticket.payment) {
    const linkedPayment = await Payment.findById(ticket.payment);
    if (linkedPayment && linkedPayment.paymentStatus === 'succeeded') {
      linkedPayment.refundStatus = refundAmount > 0 ? 'requested' : 'none';
      linkedPayment.refundAmount = refundAmount || linkedPayment.totalAmount;
      linkedPayment.refundReason = ticket.cancellationReason;
      linkedPayment.refundRequestedAt = now;
      linkedPayment.statusTimeline = [
        ...(linkedPayment.statusTimeline || []),
        {
          stage: 'refund_requested',
          label: 'Ticket Cancelled — Refund Requested',
          note: `${ticket.cancellationReason} (₹${linkedPayment.refundAmount.toLocaleString('en-IN')})`,
          status: 'in_progress',
          timestamp: now
        }
      ];
      await linkedPayment.save();
    }
  }

  await Notification.create({
    user: ticket.attendee,
    title: 'Ticket Cancelled & Refund Tracked',
    message: refundAmount > 0
      ? `Pass ${ticket.ticketCode} cancelled. ₹${refundAmount.toLocaleString('en-IN')} refund has been queued at Admin Treasury.`
      : `Pass ${ticket.ticketCode} has been cancelled and seats released.`,
    type: 'ticket',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'TICKET_CANCELLED',
    targetType: 'Ticket',
    targetId: ticket.ticketCode,
    details: `Cancelled ${ticket.ticketCode} (${ticket.cancellationReason}). Refund queued: ₹${refundAmount}`
  });

  const io = req.app.get('io');
  io?.to(`event:${ticket.event}`).emit('seats:updated', {
    eventId: ticket.event,
    releasedSeats: ticket.seats || []
  });

  // Notify pending waitlist attendees for freed seats
  const evDoc = await Event.findById(ticket.event);
  if (evDoc && Array.isArray(evDoc.waitlist) && evDoc.waitlist.length > 0) {
    const waiting = evDoc.waitlist.filter((w) => !w.notified).slice(0, Math.max(1, ticket.quantity || 1));
    if (waiting.length > 0) {
      const notifiedAt = new Date();
      for (const entry of waiting) {
        entry.notified = true;
        entry.notifiedAt = notifiedAt;
        if (entry.user) {
          await Notification.create({
            user: entry.user,
            title: 'Seats Released — Book Now',
            message: `${ticket.quantity} seat(s) just opened up for "${evDoc.title}" (${ticket.tierName}). Reserve yours before they sell out!`,
            type: 'ticket',
            link: `/checkout/${evDoc._id}`
          });
        }
        sendWaitlistAvailableEmail({
          to: entry.email,
          name: entry.name,
          eventTitle: evDoc.title,
          tierName: ticket.tierName,
          seatsFreed: ticket.quantity || 1
        }).catch(() => {});
      }
      await evDoc.save();
    }
  }

  res.json({ success: true, ticket });
});

export const verifyQrTicket = asyncHandler(async (req, res) => {
  const { codeOrPayload, eventId } = req.body;
  if (!codeOrPayload) {
    throw new ApiError(400, 'QR scan data or ticket code is required.');
  }

  if (req.user.role !== ROLES.SUPER_ADMIN && !eventId) {
    throw new ApiError(400, 'Please select your authorised event before verifying QR passes.');
  }
  if (eventId) {
    const selectedEvent = await Event.findById(eventId).populate('organizer', 'organization organizerId');
    await assertGatePermission(req.user, selectedEvent, 'qr_verification');
  }

  const parsed = verifyQrPayload(codeOrPayload);
  if (!parsed) {
    return res.json({
      success: true,
      valid: false,
      tampered: true,
      verifiedSignature: false,
      reason: 'Cryptographic QR signature invalid or tampered payload.'
    });
  }

  const ticket = await Ticket.findOne({ ticketCode: parsed.ticketCode })
    .populate('attendee', 'name email organization title phone')
    .populate({ path: 'event', select: 'title organizer venue startDate', populate: { path: 'organizer', select: 'organization organizerId' } });

  if (!ticket) {
    return res.json({
      success: true,
      valid: false,
      tampered: false,
      verifiedSignature: parsed.verifiedSignature,
      reason: `No pass found matching "${parsed.ticketCode}".`
    });
  }

  // Enforce strict organisation/event authorization BEFORE returning any event title or attendee details
  await assertGatePermission(req.user, ticket.event, 'qr_verification');

  if (eventId && String(ticket.event._id) !== String(eventId)) {
    return res.json({
      success: true,
      valid: false,
      tampered: false,
      verifiedSignature: parsed.verifiedSignature,
      reason: `Pass belongs to "${ticket.event.title}", not the selected event.`
    });
  }

  if (ticket.status === 'pending_payment') {
    return res.json({
      success: true,
      valid: false,
      verifiedSignature: parsed.verifiedSignature,
      reason: 'Cash payment for this booking is still Pending confirmation.',
      ticket
    });
  }
  if (ticket.status === 'cancelled') {
    return res.json({
      success: true,
      valid: false,
      verifiedSignature: parsed.verifiedSignature,
      reason: 'This ticket has been cancelled / refunded and is invalid for entry.',
      ticket
    });
  }

  return res.json({
    success: true,
    valid: ticket.status === 'confirmed',
    alreadyCheckedIn: ticket.status === 'checked_in',
    verifiedSignature: parsed.verifiedSignature,
    reason:
      ticket.status === 'checked_in'
        ? `Already checked in at ${ticket.checkedInAt?.toLocaleTimeString('en-IN')} (${ticket.checkInGate || 'Gate'})`
        : 'Cryptographic pass verified and eligible for admission.',
    ticket
  });
});

export const checkInTicket = asyncHandler(async (req, res) => {
  const { codeOrPayload, eventId, gateName } = req.body;
  if (!codeOrPayload) {
    throw new ApiError(400, 'Ticket code or QR payload is required.');
  }

  if (req.user.role !== ROLES.SUPER_ADMIN && !eventId) {
    throw new ApiError(400, 'Please select your authorised event before admitting QR passes.');
  }
  if (eventId) {
    const selectedEvent = await Event.findById(eventId).populate('organizer', 'organization organizerId');
    await assertGatePermission(req.user, selectedEvent, 'attendance_management');
  }

  const parsed = verifyQrPayload(codeOrPayload);
  if (!parsed) {
    throw new ApiError(400, 'Invalid or tampered QR payload signature.');
  }

  const ticket = await Ticket.findOne({ ticketCode: parsed.ticketCode })
    .populate('attendee', 'name email organization title')
    .populate({ path: 'event', select: 'title organizer', populate: { path: 'organizer', select: 'organization organizerId' } });

  if (!ticket) {
    throw new ApiError(404, `No ticket found matching "${parsed.ticketCode}".`);
  }

  const gateCtx = await assertGatePermission(req.user, ticket.event, 'attendance_management');

  if (eventId && String(ticket.event._id) !== String(eventId)) {
    throw new ApiError(400, 'Ticket belongs to a different event.');
  }

  if (ticket.status === 'pending_payment') {
    throw new ApiError(400, 'Cash payment for this pass is still Pending. Confirm cash collection before admission.');
  }
  if (ticket.status === 'cancelled') {
    throw new ApiError(400, 'This ticket has been cancelled and is invalid for entry.');
  }
  if (ticket.status === 'checked_in') {
    return res.json({
      success: true,
      alreadyCheckedIn: true,
      verifiedSignature: parsed.verifiedSignature,
      message: `${ticket.attendee.name} was already checked in at ${ticket.checkedInAt?.toLocaleTimeString('en-IN')}.`,
      ticket
    });
  }

  const assignedGate = gateName || gateCtx.gate || 'Main Gate';
  ticket.status = 'checked_in';
  ticket.checkedInAt = new Date();
  ticket.checkedInBy = req.user._id;
  ticket.checkInGate = assignedGate;
  await ticket.save();

  await Event.findByIdAndUpdate(ticket.event._id, { $inc: { 'stats.checkIns': ticket.quantity } });

  if (gateCtx.assignment) {
    await StaffAssignment.findByIdAndUpdate(gateCtx.assignment._id, {
      $inc: { checkInsProcessed: ticket.quantity }
    });
  }

  const io = req.app.get('io');
  io?.to(`event:${ticket.event._id}`).emit('ticket:checked_in', {
    ticketCode: ticket.ticketCode,
    attendeeName: ticket.attendee.name,
    tierName: ticket.tierName,
    gate: assignedGate
  });

  res.json({
    success: true,
    alreadyCheckedIn: false,
    verifiedSignature: parsed.verifiedSignature,
    message: `Admitted ${ticket.attendee.name} at ${assignedGate} (${ticket.tierName} x${ticket.quantity})`,
    ticket
  });
});

export const getEventAttendees = asyncHandler(async (req, res) => {
  const event = await Event.findById(req.params.eventId).populate('organizer', 'organization organizerId');
  if (!event) throw new ApiError(404, 'Event not found.');

  await assertGatePermission(req.user, event, 'view_bookings');

  const tickets = await Ticket.find({ event: event._id })
    .populate('attendee', 'name email organization title role phone')
    .sort({ createdAt: -1 });

  const activeTickets = tickets.filter((t) => t.status !== 'cancelled');
  const guests = [];
  const dietaryCounts = { Veg: 0, 'Non-Veg': 0, Jain: 0, Vegan: 0, None: 0 };
  const kitSizeCounts = { XS: 0, S: 0, M: 0, L: 0, XL: 0, XXL: 0 };
  const accessibilityAlerts = [];

  for (const t of activeTickets) {
    const rows = t.guestDetails?.length
      ? t.guestDetails
      : Array.from({ length: t.seats?.length || t.quantity || 1 }, (_, i) => ({
          seat: t.seats?.[i] || '',
          fullName: t.attendee?.name || 'Delegate',
          email: t.attendee?.email || '',
          phone: t.attendee?.phone || '',
          ageGroup: '26-35',
          dietaryPreference: 'Veg',
          kitSize: 'L',
          accessibilityNeeds: 'None',
          organizationOrRole: t.attendee?.organization || ''
        }));

    rows.forEach((g, idx) => {
      const meal = g.dietaryPreference || 'Veg';
      const size = g.kitSize || 'L';
      dietaryCounts[meal] = (dietaryCounts[meal] || 0) + 1;
      kitSizeCounts[size] = (kitSizeCounts[size] || 0) + 1;

      const entry = {
        ticketId: t._id,
        ticketCode: t.ticketCode,
        ticketStatus: t.status,
        tierName: t.tierName,
        seat: g.seat || t.seats?.[idx] || `Pass #${idx + 1}`,
        fullName: g.fullName || t.attendee?.name,
        email: g.email || t.attendee?.email,
        phone: g.phone || t.attendee?.phone || '',
        ageGroup: g.ageGroup || '26-35',
        dietaryPreference: meal,
        kitSize: size,
        accessibilityNeeds: g.accessibilityNeeds || 'None',
        organizationOrRole: g.organizationOrRole || t.attendee?.organization || ''
      };
      guests.push(entry);

      if (entry.accessibilityNeeds && entry.accessibilityNeeds !== 'None') {
        accessibilityAlerts.push(entry);
      }
    });
  }

  res.json({
    success: true,
    tickets,
    guests,
    logisticsSummary: {
      totalGuests: guests.length,
      checkedInGuests: guests.filter((g) => g.ticketStatus === 'checked_in').length,
      dietaryCounts,
      kitSizeCounts,
      accessibilityCount: accessibilityAlerts.length,
      accessibilityAlerts
    }
  });
});

export const getOrganizerBulkBatches = asyncHandler(async (req, res) => {
  await ensureOrganizerId(req.user);

  const eventFilter = req.user.role === ROLES.SUPER_ADMIN
    ? {}
    : { organizer: req.user._id };

  const ownedEvents = await Event.find(eventFilter).select('_id title organizer');
  const eventIds = ownedEvents.map((e) => e._id);

  const bulkTickets = await Ticket.find({
    event: { $in: eventIds },
    isBulkBooking: true
  })
    .populate('event', 'title startDate venue coverImage')
    .populate('payment', 'transactionId paymentMethod settlementStatus totalAmount paidAt payoutReference')
    .sort({ createdAt: -1 })
    .limit(500);

  const batchMap = new Map();
  for (const t of bulkTickets) {
    const key = t.bulkBatchId || String(t._id);
    if (!batchMap.has(key)) {
      batchMap.set(key, {
        bulkBatchId: key,
        bookedByOrganizerId: t.bookedByOrganizerId || req.user.organizerId || '',
        bulkOrganizationName: t.bulkOrganizationName || t.guestDetails?.[0]?.organizationOrRole || 'Corporate Group',
        event: t.event,
        tierName: t.tierName,
        payment: t.payment,
        totalPasses: 0,
        totalPaid: 0,
        checkedInCount: 0,
        createdAt: t.createdAt,
        tickets: []
      });
    }
    const group = batchMap.get(key);
    group.totalPasses += t.quantity || 1;
    group.totalPaid += t.totalPaid || 0;
    if (t.status === 'checked_in') group.checkedInCount += 1;
    group.tickets.push(t);
  }

  res.json({
    success: true,
    organizerId: req.user.organizerId || '',
    batches: Array.from(batchMap.values())
  });
});

export const bookBulkTicketsByOrganizer = asyncHandler(async (req, res) => {
  const {
    organizerId,
    eventId,
    tierId,
    quantity = 10,
    groupName = '',
    contactName = '',
    contactEmail = '',
    contactPhone = '',
    bulkDiscountPercent = 0,
    collectionMode = 'corporate_invoice',
    issuanceMode = 'individual_passes',
    utrOrReference = '',
    dietaryPreference = 'Veg',
    kitSize = 'L',
    delegates = [],
    notes = ''
  } = req.body || {};

  if (!organizerId || !eventId) {
    throw new ApiError(400, 'Organizer ID and target event are required for bulk ticket booking.');
  }

  const event = await Event.findById(eventId).populate(
    'organizer',
    'name email organization phone role status verificationStatus organizerId bankDetails'
  );
  if (!event) throw new ApiError(404, 'Event not found.');
  assertOrganizerOwnsEvent(req.user, event, 'issue bulk passes');
  assertEventOpenForRegistration(event, ApiError);

  const targetOrganizer = event.organizer;
  await ensureOrganizerId(targetOrganizer);
  const verifiedOrgCode = verifyOrganizerIdentityMatch({
    suppliedOrganizerId: organizerId,
    actingUser: req.user,
    targetOrganizer
  });

  const tier = (event.ticketTiers || []).find((t) => String(t._id) === String(tierId)) || event.ticketTiers?.[0];
  if (!tier) throw new ApiError(400, 'No ticket tier found for this event.');

  const resolvedQty = Math.max(Number(quantity) || 0, Array.isArray(delegates) ? delegates.length : 0);
  const pricing = computeBulkPricing({
    unitPrice: tier.price,
    quantity: resolvedQty,
    bulkDiscountPercent,
    collectionMode
  });

  const reservedEvent = await Event.findOneAndUpdate(
    {
      _id: event._id,
      ticketTiers: {
        $elemMatch: {
          _id: tier._id,
          sold: { $lte: tier.capacity - pricing.quantity }
        }
      }
    },
    { $inc: { 'ticketTiers.$.sold': pricing.quantity } },
    { new: true }
  );

  if (!reservedEvent) {
    const remainingCap = Math.max(0, (tier.capacity || 0) - (tier.sold || 0));
    throw new ApiError(
      409,
      `Insufficient seats left in "${tier.name}" (${remainingCap} remaining, ${pricing.quantity} requested).`
    );
  }

  const rollbackCapacity = async () => {
    await Event.updateOne(
      { _id: event._id, 'ticketTiers._id': tier._id },
      { $inc: { 'ticketTiers.$.sold': -pricing.quantity } }
    );
  };

  try {
    const cleanGroupName = String(groupName || targetOrganizer.organization || 'Corporate Group Block').trim();
    const bulkBatchId = createBulkBatchCode();
    const normalizedDelegates = normalizeBulkDelegates({
      quantity: pricing.quantity,
      delegates,
      groupName: cleanGroupName,
      contactName: contactName || targetOrganizer.name,
      contactEmail: contactEmail || targetOrganizer.email,
      contactPhone: contactPhone || targetOrganizer.phone,
      dietaryPreference,
      kitSize
    });

    const isSingleGroupPass = issuanceMode === 'single_group_pass';
    const perUnitGross = tier.price || 0;
    const perUnitDiscount = pricing.quantity ? Math.round(pricing.discountAmount / pricing.quantity) : 0;
    const perUnitNet = pricing.quantity ? Math.round(pricing.netSubtotal / pricing.quantity) : 0;

    let createdTickets = [];
    if (isSingleGroupPass) {
      const ticketCode = createTicketCode();
      const qrPayload = signQrPayload({
        ticketCode,
        eventId: event._id,
        attendeeId: targetOrganizer._id,
        tierName: `${tier.name} (Group x${pricing.quantity})`
      });
      const singleDoc = await Ticket.create({
        event: event._id,
        attendee: targetOrganizer._id,
        tierId: tier._id,
        tierName: tier.name,
        seats: [],
        guestDetails: normalizedDelegates,
        quantity: pricing.quantity,
        unitPrice: perUnitGross,
        discountAmount: pricing.discountAmount,
        totalPaid: pricing.netSubtotal,
        promoCode: verifiedOrgCode,
        isBulkBooking: true,
        bulkBatchId,
        bookedByOrganizerId: verifiedOrgCode,
        bulkOrganizationName: cleanGroupName,
        ticketCode,
        qrPayload
      });
      createdTickets = [singleDoc];
    } else {
      const docsToInsert = normalizedDelegates.map((guest, idx) => {
        const ticketCode = createTicketCode();
        const qrPayload = signQrPayload({
          ticketCode,
          eventId: event._id,
          attendeeId: targetOrganizer._id,
          tierName: tier.name
        });
        const isLast = idx === normalizedDelegates.length - 1;
        const unitNetForDoc = isLast
          ? Math.max(0, pricing.netSubtotal - perUnitNet * (normalizedDelegates.length - 1))
          : perUnitNet;
        const unitDiscForDoc = isLast
          ? Math.max(0, pricing.discountAmount - perUnitDiscount * (normalizedDelegates.length - 1))
          : perUnitDiscount;

        return {
          event: event._id,
          attendee: targetOrganizer._id,
          tierId: tier._id,
          tierName: tier.name,
          seats: [],
          guestDetails: [guest],
          quantity: 1,
          unitPrice: perUnitGross,
          discountAmount: unitDiscForDoc,
          totalPaid: unitNetForDoc,
          promoCode: verifiedOrgCode,
          isBulkBooking: true,
          bulkBatchId,
          bookedByOrganizerId: verifiedOrgCode,
          bulkOrganizationName: cleanGroupName,
          ticketCode,
          qrPayload
        };
      });
      createdTickets = await Ticket.insertMany(docsToInsert);
    }

    const now = new Date();
    const txnId = `PAY-BLK-${Date.now().toString().slice(-6)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const modeLabelMap = {
      corporate_invoice: 'Corporate Invoice',
      bank_transfer_neft: 'NEFT / RTGS Transfer',
      upi_direct: 'Direct Organizer UPI',
      complimentary_sponsor: 'Complimentary Sponsor Block'
    };
    const paymentMethodMap = {
      corporate_invoice: 'corporate',
      bank_transfer_neft: 'neft',
      upi_direct: 'upi',
      complimentary_sponsor: 'corporate'
    };
    const orgAccountLabel = targetOrganizer.organization || targetOrganizer.name || 'Organizer';

    const payment = await Payment.create({
      transactionId: txnId,
      gatewayOrderId: `blk_${bulkBatchId}`,
      gatewayProvider: 'eventra_gateway',
      paymentType: 'ticket_booking',
      event: event._id,
      user: targetOrganizer._id,
      ticket: createdTickets[0]?._id,
      tierName: `${tier.name} (Bulk ${pricing.quantity}x • ${cleanGroupName})`,
      seats: [],
      attendeeDetails: normalizedDelegates.slice(0, 50),
      quantity: pricing.quantity,
      subtotal: pricing.grossSubtotal,
      discountAmount: pricing.discountAmount,
      platformFee: 0,
      platformCommission: 0,
      organizerNetShare: pricing.netSubtotal,
      taxAmount: 0,
      totalAmount: pricing.netSubtotal,
      collectedInto: 'ORGANIZER_DIRECT_ACCOUNT',
      settlementStatus: 'direct_to_organizer',
      payoutReference: String(utrOrReference || `${bulkBatchId} • ${verifiedOrgCode}`).trim(),
      payoutReleasedAt: now,
      currency: 'INR',
      paymentMethod: paymentMethodMap[pricing.collectionMode] || 'corporate',
      cardBrand: modeLabelMap[pricing.collectionMode] || 'Corporate Bulk',
      payerName: String(contactName || cleanGroupName).trim(),
      payerEmail: String(contactEmail || targetOrganizer.email || '').trim().toLowerCase(),
      paymentStatus: 'succeeded',
      paidAt: now,
      promoCode: verifiedOrgCode,
      statusTimeline: [
        {
          stage: 'organizer_bulk_issued',
          label: `Bulk Block Issued (${verifiedOrgCode})`,
          note: `${pricing.quantity}x ${tier.name} issued for "${cleanGroupName}" (${modeLabelMap[pricing.collectionMode]}). ${notes ? `Notes: ${notes}` : `Credited directly to ${orgAccountLabel}.`}`,
          status: 'completed',
          timestamp: now
        }
      ]
    });

    await Ticket.updateMany(
      { _id: { $in: createdTickets.map((t) => t._id) } },
      { $set: { payment: payment._id } }
    );

    await Notification.create({
      user: targetOrganizer._id,
      title: `Bulk Tickets Issued (${bulkBatchId})`,
      message: `${pricing.quantity}x ${tier.name} passes issued under Organizer ID ${verifiedOrgCode} for "${cleanGroupName}" (${event.title}).`,
      type: 'ticket',
      link: '/dashboard'
    });

    await AuditLog.create({
      actor: req.user._id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'ORGANIZER_BULK_TICKETS_BOOKED',
      targetType: 'Ticket',
      targetId: bulkBatchId,
      details: `${req.user.email} (${verifiedOrgCode}) booked ${pricing.quantity}x ${tier.name} bulk passes for "${cleanGroupName}" on "${event.title}" (₹${pricing.netSubtotal}, ${modeLabelMap[pricing.collectionMode]})`
    });

    if (contactEmail) {
      sendTicketConfirmationEmail({
        to: contactEmail,
        name: contactName || cleanGroupName,
        eventTitle: event.title,
        venueName: event.venue ? `${event.venue.name}, ${event.venue.city}` : 'Main Venue',
        startDate: event.startDate,
        ticketCode: `${createdTickets[0]?.ticketCode} (+${Math.max(0, createdTickets.length - 1)} more in ${bulkBatchId})`,
        tierName: `${pricing.quantity}x ${tier.name} (Organizer Bulk Allocation)`,
        totalPaid: pricing.netSubtotal
      }).catch(() => {});
    }

    req.app?.get('io')?.to(`event:${event._id}`).emit('seats:updated', {
      eventId: event._id
    });

    const leadQrDataUrl = createdTickets[0]?.qrPayload
      ? await generateQrDataUrl(createdTickets[0].qrPayload)
      : '';

    res.status(201).json({
      success: true,
      bulkBatchId,
      organizerId: verifiedOrgCode,
      issuanceMode,
      quantity: pricing.quantity,
      pricing,
      payment,
      tickets: createdTickets.map((t) => ({ ...t.toObject(), payment: payment._id })),
      leadQrDataUrl
    });
  } catch (err) {
    await rollbackCapacity().catch(() => {});
    throw err;
  }
});
