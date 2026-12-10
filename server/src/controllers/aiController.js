import { Event } from '../models/Event.js';
import { Ticket } from '../models/Ticket.js';
import { User } from '../models/User.js';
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
import { isEventLiveNow } from '../utils/eventLifecycle.js';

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
  const events = await Event.find({ status: { $in: ['published', 'live', 'completed'] }, moderationStatus: 'approved' })
    .populate('organizer', 'name organization');
  const results = naturalLanguageSearch({ query, events });
  res.json({ success: true, query, count: results.length, results, engine: getAIEngineStatus().provider });
});

export const copilot = asyncHandler(async (req, res) => {
  const { message, history = [] } = req.body;
  if (!message) throw new ApiError(400, 'Message is required.');

  const role = req.user?.role || 'guest';
  const [totalEvents, topEvents] = await Promise.all([
    Event.countDocuments({ status: { $in: ['published', 'live'] } }),
    Event.find({ status: { $in: ['published', 'live'] } })
      .sort({ featured: -1, startDate: 1 })
      .limit(8)
      .select('title category mode status startDate endDate venue ticketTiers seatMap.enabled')
  ]);

  const formattedEvents = topEvents.map((ev) => ({
    title: ev.title,
    category: ev.category,
    mode: ev.mode,
    status: ev.status,
    city: ev.venue?.city,
    venue: ev.venue?.name,
    startDate: ev.startDate,
    tiers: (ev.ticketTiers || []).map((t) => ({
      name: t.name,
      priceINR: t.price,
      remaining: Math.max(0, (t.capacity || 0) - (t.sold || 0))
    }))
  }));

  const scopedContext = { totalEvents, activeEvents: formattedEvents, scopeRole: role };
  if (role === ROLES.ATTENDEE && req.user?._id) {
    scopedContext.myActiveTickets = await Ticket.countDocuments({ attendee: req.user._id, status: { $ne: 'cancelled' } });
  } else if (role === ROLES.ORGANIZER && req.user?._id) {
    scopedContext.myHostedEvents = await Event.countDocuments({ organizer: req.user._id });
  } else if (role === ROLES.SUPER_ADMIN) {
    scopedContext.totalTicketsIssuedPlatform = await Ticket.countDocuments({ status: { $ne: 'cancelled' } });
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
