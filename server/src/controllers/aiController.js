import { Event } from '../models/Event.js';
import { Ticket } from '../models/Ticket.js';
import { User } from '../models/User.js';
import { VendorTask } from '../models/VendorTask.js';
import { Payment } from '../models/Payment.js';
import { StaffAssignment } from '../models/StaffAssignment.js';
import { ROLES } from '../constants/roles.js';
import {
  generateEventBlueprint,
  analyzeDynamicPricing,
  buildPersonalizedItinerary,
  findNetworkingMatches,
  naturalLanguageSearch,
  copilotChat,
  generateSuggestedPoll,
  generateSowContractClauses,
  eventQAConcierge,
  getAIEngineStatus
} from '../services/aiService.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { hasEventBeenPublished, isEventLiveNow, PUBLISHED_EDIT_LOCK_MESSAGE } from '../utils/eventLifecycle.js';

export const aiEngineInfo = asyncHandler(async (_req, res) => {
  res.json({ success: true, ...getAIEngineStatus() });
});

export const architectEvent = asyncHandler(async (req, res) => {
  const { concept, category, mode, audience, capacity, budget } = req.body;
  if (!concept) {
    throw new ApiError(400, 'Please enter an event concept or prompt for the AI Architect.');
  }
  const blueprint = await generateEventBlueprint({ concept, category, mode, audience, capacity, budget });
  res.json({ success: true, blueprint });
});

export const recommendBestSeats = asyncHandler(async (req, res) => {
  const { count = 2, priority = 'sightline' } = req.body;
  const qty = Math.max(1, Math.min(4, Number(count) || 2));
  const event = await Event.findById(req.params.eventId);
  if (!event) throw new ApiError(404, 'Event not found.');
  if (!event.seatMap?.enabled || !event.seatMap.sections?.length) {
    throw new ApiError(400, 'Interactive seat map is not enabled for this event.');
  }

  if (req.user?._id) {
    const activeTickets = await Ticket.find({
      event: event._id,
      attendee: req.user._id,
      status: { $ne: 'cancelled' }
    }).select('seats quantity');
    const alreadyBooked = activeTickets.reduce((s, t) => s + (t.seats?.length || t.quantity || 1), 0);
    if (alreadyBooked + qty > 4) {
      throw new ApiError(
        400,
        `You already hold ${alreadyBooked} seat(s) for this event. Maximum 4 seats allowed per user (remaining: ${Math.max(0, 4 - alreadyBooked)}).`
      );
    }
  }

  const booked = new Set((event.seatMap.bookedSeats || []).map((s) => s.toUpperCase()));
  const candidates = [];

  event.seatMap.sections.forEach((sec, secIdx) => {
    const cols = sec.seatsPerRow || 10;
    const center = (cols + 1) / 2;
    (sec.rowLabels || []).forEach((row, rowIdx) => {
      for (let start = 1; start <= cols - qty + 1; start += 1) {
        const block = [];
        let allFree = true;
        for (let k = 0; k < qty; k += 1) {
          const seatId = `${row}${start + k}`;
          if (booked.has(seatId)) {
            allFree = false;
            break;
          }
          block.push({ seatId, sectionName: sec.name, tierName: sec.tierName, price: sec.price });
        }
        if (!allFree) continue;

        const blockCenter = start + (qty - 1) / 2;
        const centerDist = Math.abs(blockCenter - center);
        const sightlineScore = Math.max(72, Math.min(99, Math.round(98 - centerDist * 3.5 - rowIdx * 2)));
        let totalScore = sightlineScore;
        if (priority === 'value') {
          totalScore = sightlineScore + Math.max(0, 300 - sec.price) * 0.12;
        } else if (priority === 'vip' && secIdx === 0) {
          totalScore += 20;
        } else if (secIdx === 1) {
          totalScore += 6; // Sweet spot orchestra bias for balanced sightline
        }

        candidates.push({
          seats: block,
          sectionName: sec.name,
          pricePerSeat: sec.price,
          sightlineScore,
          totalScore
        });
      }
    });
  });

  if (!candidates.length) {
    throw new ApiError(404, `No ${qty} adjacent seats available together.`);
  }
  candidates.sort((a, b) => b.totalScore - a.totalScore);
  const best = candidates[0];

  res.json({
    success: true,
    recommendation: {
      seats: best.seats,
      sectionName: best.sectionName,
      pricePerSeat: best.pricePerSeat,
      sightlineScore: best.sightlineScore,
      reason: `Optimal ${qty}-seat center block in ${best.sectionName} (${best.sightlineScore}% stage sightline)`
    }
  });
});

export const dynamicPricingAnalysis = asyncHandler(async (req, res) => {
  const event = await Event.findById(req.params.eventId);
  if (!event) throw new ApiError(404, 'Event not found.');

  const isOwner = String(event.organizer) === String(req.user._id);
  if (!isOwner && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the organizer or admin can analyze event pricing.');
  }

  const analysis = analyzeDynamicPricing(event);
  res.json({ success: true, analysis });
});

export const applyDynamicPricing = asyncHandler(async (req, res) => {
  const event = await Event.findById(req.params.eventId);
  if (!event) throw new ApiError(404, 'Event not found.');

  const isOwner = String(event.organizer) === String(req.user._id);
  if (!isOwner && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the organizer or admin can apply pricing updates.');
  }
  if (hasEventBeenPublished(event)) {
    throw new ApiError(400, PUBLISHED_EDIT_LOCK_MESSAGE);
  }

  const analysis = analyzeDynamicPricing(event);
  for (const rec of analysis.tierRecommendations) {
    const tier = event.ticketTiers.id(rec.tierId);
    if (tier) {
      tier.price = rec.suggestedPrice;
    }
  }
  event.aiMetadata.recommendedPriceMultiplier = analysis.recommendedMultiplier;
  event.aiMetadata.demandScore = analysis.demandScore;
  await event.save();

  res.json({ success: true, event, analysis });
});

export const personalizedItinerary = asyncHandler(async (req, res) => {
  const event = await Event.findById(req.params.eventId);
  if (!event) throw new ApiError(404, 'Event not found.');

  const itinerary = buildPersonalizedItinerary({ event, user: req.user });
  res.json({ success: true, itinerary });
});

export const networkingMatches = asyncHandler(async (req, res) => {
  const candidates = await User.find({
    _id: { $ne: req.user._id },
    status: 'active',
    networkingOptIn: true
  }).select('name title organization role interests skills networkingOptIn');

  const matches = findNetworkingMatches({ currentUser: req.user, candidates });
  res.json({ success: true, matches, engine: getAIEngineStatus().provider });
});

export const nlSearch = asyncHandler(async (req, res) => {
  const { query = '' } = req.body;
  const now = new Date();
  const events = await Event.find({
    status: { $in: ['published', 'live'] },
    endDate: { $gt: now },
    moderationStatus: 'approved'
  }).populate('organizer', 'name organization');
  const results = naturalLanguageSearch({ query, events });
  res.json({ success: true, query, count: results.length, results, engine: getAIEngineStatus().provider });
});

export const copilot = asyncHandler(async (req, res) => {
  const { message, history = [] } = req.body;
  if (!message) throw new ApiError(400, 'Message is required.');

  const role = req.user?.role || 'guest';
  const now = new Date();
  const [totalEvents, topEvents] = await Promise.all([
    Event.countDocuments({ status: { $in: ['published', 'live'] }, endDate: { $gt: now }, moderationStatus: 'approved' }),
    Event.find({ status: { $in: ['published', 'live'] }, endDate: { $gt: now }, moderationStatus: 'approved' })
      .sort({ featured: -1, startDate: 1 })
      .limit(10)
      .select('title category mode status startDate endDate venue ticketTiers seatMap.enabled promoCodes')
  ]);

  const formattedEvents = topEvents.map((ev) => ({
    title: ev.title,
    category: ev.category,
    status: ev.status,
    isLiveNow: isEventLiveNow(ev),
    city: ev.venue?.city || '',
    venue: ev.venue?.name || '',
    startDate: ev.startDate,
    endDate: ev.endDate,
    seatSelectionEnabled: Boolean(ev.seatMap?.enabled),
    activePromoCodes: (ev.promoCodes || [])
      .filter((p) => p.active && (!p.expiresAt || new Date(p.expiresAt) > now) && (p.usedCount || 0) < (p.maxUses || 1000))
      .map((p) => p.code),
    tiers: (ev.ticketTiers || []).map((t) => ({
      name: t.name,
      priceINR: t.price,
      remaining: Math.max(0, (t.capacity || 0) - (t.sold || 0))
    }))
  }));

  const scopedContext = { totalEvents, activeEvents: formattedEvents, scopeRole: role };

  if (role === ROLES.ATTENDEE && req.user?._id) {
    const [myTickets, recentPayments] = await Promise.all([
      Ticket.find({ attendee: req.user._id })
        .sort({ createdAt: -1 })
        .limit(8)
        .populate('event', 'title startDate endDate venue')
        .select('ticketCode tierName quantity seats totalPaidINR status refundStatus cancelledAt'),
      Payment.find({ user: req.user._id })
        .sort({ createdAt: -1 })
        .limit(6)
        .select('amountINR status refundStatus failureReason paymentMethod createdAt')
    ]);
    scopedContext.myActiveTickets = myTickets.filter((t) => t.status !== 'cancelled').length;
    scopedContext.myTicketsList = myTickets.map((t) => ({
      ticketCode: t.ticketCode,
      eventTitle: t.event?.title,
      city: t.event?.venue?.city,
      startDate: t.event?.startDate,
      tier: t.tierName,
      quantity: t.quantity,
      seats: t.seats,
      paidINR: t.totalPaidINR,
      status: t.status,
      refundStatus: t.refundStatus
    }));
    scopedContext.myRecentPayments = recentPayments.map((p) => ({
      amountINR: p.amountINR,
      status: p.status,
      refundStatus: p.refundStatus,
      failureReason: p.failureReason,
      method: p.paymentMethod
    }));
  } else if (role === ROLES.ORGANIZER && req.user?._id) {
    const [orgEvents, orgTasks, orgStaffCount] = await Promise.all([
      Event.find({ organizer: req.user._id })
        .sort({ startDate: 1 })
        .limit(10)
        .select('title category status startDate endDate publishedAt venue ticketTiers promoCodes stats'),
      VendorTask.find({ organizer: req.user._id })
        .select('deliverableTitle contractType rfpStatus paymentStatus payoutRequestStatus netPayableAmount'),
      StaffAssignment.countDocuments({ organizer: req.user._id, status: { $ne: 'revoked' } })
    ]);
    scopedContext.myHostedEvents = orgEvents.length;
    scopedContext.myEventsList = orgEvents.map((ev) => {
      const cap = (ev.ticketTiers || []).reduce((s, t) => s + (t.capacity || 0), 0);
      const sold = (ev.ticketTiers || []).reduce((s, t) => s + (t.sold || 0), 0);
      return {
        title: ev.title,
        category: ev.category,
        status: ev.status,
        publishedAt: ev.publishedAt,
        startDate: ev.startDate,
        sold,
        capacity: cap,
        occupancyPct: cap > 0 ? Math.round((sold / cap) * 100) : 0,
        revenueINR: ev.stats?.grossRevenue || 0,
        couponsCount: (ev.promoCodes || []).length
      };
    });
    scopedContext.myVendorsSummary = {
      openRfps: orgTasks.filter((t) => t.contractType === 'rfp_escrow' && t.rfpStatus === 'open_rfp').length,
      bidsAwaitingAward: orgTasks.filter((t) => t.contractType === 'rfp_escrow' && t.rfpStatus === 'bid_submitted').length,
      awaitingPayoutRelease: orgTasks.filter((t) => t.paymentStatus !== 'settled' && (t.rfpStatus === 'delivered' || t.payoutRequestStatus === 'requested')).length,
      pendingWorkOrders: orgTasks.filter((t) => t.contractType === 'service_payout' && t.paymentStatus !== 'settled').length
    };
    scopedContext.myActiveStaffCount = orgStaffCount;
  } else if (role === ROLES.VENDOR && req.user?._id) {
    const [myContracts, openRfpCount] = await Promise.all([
      VendorTask.find({ vendor: req.user._id })
        .populate('event', 'title startDate')
        .select('deliverableTitle contractType rfpStatus paymentStatus vendorAcceptanceStatus payoutRequestStatus netPayableAmount sponsorshipValue event'),
      VendorTask.countDocuments({ contractType: 'rfp_escrow', rfpStatus: 'open_rfp' })
    ]);
    scopedContext.myContractsSummary = {
      openMarketRfps: openRfpCount,
      assignedPendingAcceptance: myContracts.filter((t) => t.vendorAcceptanceStatus === 'pending').length,
      inProgressOrEscrow: myContracts.filter((t) => t.rfpStatus === 'escrow_funded' || (t.contractType === 'service_payout' && t.paymentStatus !== 'settled')).length,
      payoutRequestedOrDelivered: myContracts.filter((t) => t.rfpStatus === 'delivered' || t.payoutRequestStatus === 'requested').length,
      clearedPayoutTotalINR: myContracts
        .filter((t) => t.paymentStatus === 'settled' || t.rfpStatus === 'released')
        .reduce((s, t) => s + (t.clearedPayoutAmount || t.netPayableAmount || t.sponsorshipValue || 0), 0)
    };
  } else if (role === ROLES.STAFF && req.user?._id) {
    const myShifts = await StaffAssignment.find({ staffUser: req.user._id, status: { $ne: 'revoked' } })
      .populate('event', 'title startDate status venue')
      .select('assignedGate staffRole permissions status event');
    scopedContext.myStaffAssignments = myShifts.map((a) => ({
      eventTitle: a.event?.title,
      gate: a.assignedGate,
      role: a.staffRole,
      permissions: a.permissions,
      status: a.status
    }));
  } else if (role === ROLES.SUPER_ADMIN) {
    const [totalTickets, pendingPartners] = await Promise.all([
      Ticket.countDocuments({ status: { $ne: 'cancelled' } }),
      User.countDocuments({ role: { $in: [ROLES.ORGANIZER, ROLES.VENDOR] }, verificationStatus: 'pending' })
    ]);
    scopedContext.totalTicketsIssuedPlatform = totalTickets;
    scopedContext.pendingPartnerKyc = pendingPartners;
  }

  const result = await copilotChat({
    message,
    history,
    user: req.user,
    contextSummary: scopedContext
  });

  res.json({ success: true, ...result });
});

export const suggestPollForEvent = asyncHandler(async (req, res) => {
  const event = await Event.findById(req.params.eventId);
  if (!event) throw new ApiError(404, 'Event not found.');
  if (String(event.organizer) !== String(req.user._id) && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'You can only generate poll suggestions for your own events.');
  }
  if (!isEventLiveNow(event)) {
    throw new ApiError(400, 'AI poll suggestions are only available while the event is actively live (between start and end time).');
  }
  const suggestion = await generateSuggestedPoll(event);
  res.json({ success: true, ...suggestion });
});

export const draftSowContract = asyncHandler(async (req, res) => {
  const { title, scope, companyName, amount, eventTitle } = req.body;
  const result = await generateSowContractClauses({ title, scope, companyName, amount, eventTitle });
  res.json({ success: true, ...result });
});

export const askEventConcierge = asyncHandler(async (req, res) => {
  const { question } = req.body;
  if (!question) throw new ApiError(400, 'Please enter a question for the Event Concierge.');
  const event = await Event.findById(req.params.eventId);
  if (!event) throw new ApiError(404, 'Event not found.');
  const result = await eventQAConcierge({ event, question });
  res.json({ success: true, ...result });
});
