import crypto from 'crypto';
import mongoose from 'mongoose';
import { Event } from '../models/Event.js';
import { Ticket } from '../models/Ticket.js';
import { User } from '../models/User.js';
import { Notification } from '../models/Notification.js';
import { AuditLog } from '../models/AuditLog.js';
import { getSingletonConfig } from '../models/PlatformConfig.js';
import { ROLES } from '../constants/roles.js';
import { closeEndedEventPolls } from './interactionController.js';
import { sendEmail } from '../services/emailService.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { createSafeSearchRegex } from '../utils/security.js';
import { getEffectivePartnerPrivileges } from '../utils/partnerPlans.js';
import {
  mergeAttractiveStarterPromos,
  validatePromoCodeForUser,
  getUserRedeemedPromoSet,
  serializeEventPromosForClient,
  sanitizeEventForResponse
} from '../utils/promoHelper.js';
import { assertEventOpenForRegistration } from '../utils/eventLifecycle.js';

function makeSlug(title) {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 60);
  return `${base}-${crypto.randomBytes(3).toString('hex')}`;
}

let lastEventSweepAt = 0;
let activeEventSweepPromise = null;

export async function sweepExpiredEvents(io, { force = false } = {}) {
  const nowMs = Date.now();
  if (!force && process.env.NODE_ENV !== 'test' && nowMs - lastEventSweepAt < 30000) {
    return [];
  }
  if (activeEventSweepPromise) {
    return activeEventSweepPromise;
  }

  activeEventSweepPromise = (async () => {
    lastEventSweepAt = Date.now();
    const now = new Date();

    // Mark published events currently inside [startDate, endDate) as live
    await Event.updateMany(
      {
        status: 'published',
        startDate: { $lte: now },
        endDate: { $gt: now }
      },
      { $set: { status: 'live' } }
    );

    // Expire any published/live events once endDate is reached
    const expired = await Event.find({
      status: { $in: ['published', 'live'] },
      endDate: { $lte: now }
    }).select('_id').lean();

    if (expired.length) {
      const expiredIds = expired.map((e) => e._id);
      await Event.updateMany(
        { _id: { $in: expiredIds } },
        { $set: { status: 'completed' } }
      );
      io?.emit('events:expired', { eventIds: expiredIds.map(String) });
    }

    await closeEndedEventPolls(io);
    return expired.map((e) => e._id);
  })().finally(() => {
    activeEventSweepPromise = null;
  });

  return activeEventSweepPromise;
}

function syncTiersFromSeatMap(seatMap, existingTiers = []) {
  if (!seatMap?.enabled || !Array.isArray(seatMap.sections) || !seatMap.sections.length) {
    return { syncedTiers: existingTiers, syncedSeatMap: seatMap };
  }
  const existingMap = new Map(
    (existingTiers || []).map((t) => [String(t.name || '').toLowerCase().trim(), t])
  );
  const syncedSections = seatMap.sections.map((sec) => {
    const cleanName = String(sec.name || 'Section').trim();
    const rowLabels = Array.isArray(sec.rowLabels)
      ? sec.rowLabels.map((r) => String(r).trim().toUpperCase()).filter(Boolean)
      : ['A'];
    const seatsPerRow = Math.max(1, Number(sec.seatsPerRow) || 10);
    const price = Math.max(0, Number(sec.price) || 0);
    return {
      ...sec,
      name: cleanName,
      tierName: cleanName,
      rowLabels,
      seatsPerRow,
      price,
      color: sec.color || 'cyan'
    };
  });

  const syncedTiers = syncedSections.map((sec) => {
    const prev = existingMap.get(sec.name.toLowerCase());
    const cap = Math.max(1, sec.rowLabels.length * sec.seatsPerRow);
    return {
      ...(prev?._id ? { _id: prev._id } : {}),
      name: sec.name,
      description: `${sec.rowLabels.join(', ')} rows • ${sec.seatsPerRow} seats/row`,
      price: sec.price,
      capacity: cap,
      sold: Math.min(cap, Number(prev?.sold || 0)),
      perks: prev?.perks?.length ? prev.perks : [`Reserved ${sec.name} Seating`],
      color: sec.color
    };
  });

  return {
    syncedTiers,
    syncedSeatMap: { ...seatMap, sections: syncedSections }
  };
}

export const listEvents = asyncHandler(async (req, res) => {
  await sweepExpiredEvents(req.app?.get('io')).catch(() => {});

  const { search, category, mode, status, featured, organizer, includeEnded, sort = 'upcoming' } = req.query;
  const filter = {};
  const now = new Date();
  const hasSearch = Boolean(search && search.trim());

  if (!req.user || (req.user.role !== ROLES.SUPER_ADMIN && !organizer)) {
    filter.moderationStatus = 'approved';
    if (hasSearch || includeEnded === 'true') {
      // Ended shows remain searchable by keyword while hidden from default Current/Shows listings
      filter.status = { $in: ['published', 'live', 'completed'] };
    } else {
      // Active Current Events & Shows & Events pages hide shows after close time (endDate)
      filter.status = { $in: ['published', 'live'] };
      filter.endDate = { $gt: now };
    }
  }
  if (status && status !== 'all') {
    filter.status = status;
  }
  if (category && category !== 'all') {
    filter.category = category;
  }
  if (mode && mode !== 'all') {
    filter.mode = mode;
  }
  if (featured === 'true') {
    filter.featured = true;
    if (!hasSearch) {
      filter.endDate = { $gte: now };
      filter.status = { $in: ['published', 'live'] };
    }
  }
  if (organizer) {
    filter.organizer = organizer === 'me' && req.user ? req.user._id : organizer;
    delete filter.moderationStatus;
    if (!status) delete filter.status;
  }
  const regex = createSafeSearchRegex(search);
  if (regex) {
    filter.$or = [{ title: regex }, { tagline: regex }, { description: regex }, { tags: regex }, { 'venue.city': regex }];
  }

  let sortObj = { featured: -1, startDate: 1 };
  if (sort === 'newest') sortObj = { createdAt: -1 };
  if (sort === 'popular') sortObj = { 'stats.views': -1 };

  let query = Event.find(filter)
    .populate('organizer', 'name email organization title role')
    .sort(sortObj);

  if (!organizer) {
    query = query.select('-waitlist -agenda -sponsors -seatMap.bookedSeats -promoCodes.usedBy');
  }

  const events = await query.lean();

  res.json({
    success: true,
    count: events.length,
    events: events.map((ev) => sanitizeEventForResponse(ev))
  });
});

export const getEvent = asyncHandler(async (req, res) => {
  const { idOrSlug } = req.params;
  const query = mongoose.Types.ObjectId.isValid(idOrSlug) ? { _id: idOrSlug } : { slug: idOrSlug };

  const event = await Event.findOneAndUpdate(
    query,
    { $inc: { 'stats.views': 1 } },
    { new: true }
  ).populate('organizer', 'name email organization title role');

  if (!event) {
    throw new ApiError(404, 'Event not found.');
  }
  const nowMs = Date.now();
  if (event.endDate && new Date(event.endDate).getTime() <= nowMs && ['published', 'live'].includes(event.status)) {
    event.status = 'completed';
    await event.save();
    await closeEndedEventPolls(event, req.app?.get('io')).catch(() => {});
  } else if (
    event.status === 'published' &&
    event.startDate &&
    new Date(event.startDate).getTime() <= nowMs &&
    (!event.endDate || new Date(event.endDate).getTime() > nowMs)
  ) {
    event.status = 'live';
    await event.save();
  }

  if ((event.promoCodes || []).length < 2) {
    const mergedPromos = mergeAttractiveStarterPromos(event.promoCodes || []);
    if (mergedPromos.length > (event.promoCodes || []).length) {
      await Event.updateOne({ _id: event._id }, { $set: { promoCodes: mergedPromos } });
      event.promoCodes = mergedPromos;
    }
  }

  let userSeatQuota = { maxPerUser: 4, bookedCount: 0, remaining: 4, bookedSeats: [] };
  let redeemedPromoSet = new Set();
  if (req.user?._id) {
    const [userTickets, redeemedSet] = await Promise.all([
      Ticket.find({
        event: event._id,
        attendee: req.user._id,
        status: { $ne: 'cancelled' }
      }).select('seats quantity'),
      getUserRedeemedPromoSet(event._id, req.user._id, event.promoCodes || [])
    ]);
    redeemedPromoSet = redeemedSet;
    const bookedSeats = userTickets.flatMap((t) => t.seats || []);
    const bookedCount = userTickets.reduce((sum, t) => sum + (t.seats?.length || t.quantity || 1), 0);
    userSeatQuota = {
      maxPerUser: 4,
      bookedCount,
      remaining: Math.max(0, 4 - bookedCount),
      bookedSeats
    };
  }

  res.json({
    success: true,
    event: sanitizeEventForResponse(event, redeemedPromoSet),
    userSeatQuota
  });
});

export const createEvent = asyncHandler(async (req, res) => {
  const {
    title,
    tagline,
    description,
    category,
    mode,
    status = 'published',
    featured = false,
    coverGradient,
    coverImage,
    startDate,
    endDate,
    venue,
    tags = [],
    promoCodes = [],
    ticketTiers = [],
    seatMap,
    agenda = [],
    sponsors = [],
    aiMetadata = {}
  } = req.body;

  if (!title || !description || !startDate || !endDate) {
    throw new ApiError(400, 'Event title, description, start date & time, and close date & time are required.');
  }

  const parsedStart = new Date(startDate);
  const parsedEnd = new Date(endDate);
  if (Number.isNaN(parsedStart.getTime()) || Number.isNaN(parsedEnd.getTime())) {
    throw new ApiError(400, 'Please provide valid ISO event start and closing date/times.');
  }
  if (parsedEnd.getTime() <= parsedStart.getTime()) {
    throw new ApiError(400, 'Event closing date and time must be strictly after the start date and time.');
  }
  if (status !== 'draft' && parsedEnd.getTime() <= Date.now()) {
    throw new ApiError(400, 'Event closing date and time must be in the future.');
  }

  if (req.user.role === ROLES.ORGANIZER) {
    const config = await getSingletonConfig();
    const privileges = getEffectivePartnerPrivileges(req.user, config);
    const activeEventCount = await Event.countDocuments({
      organizer: req.user._id,
      status: { $in: ['draft', 'published', 'live'] },
      endDate: { $gt: new Date() }
    });
    if (activeEventCount >= privileges.maxEvents) {
      throw new ApiError(
        403,
        `Your ${privileges.planName} package allows up to ${privileges.maxEvents} active event(s). Upgrade your plan in Billing & Treasury to host more events.`
      );
    }
  }

  const normalizedTiers = ticketTiers.length
    ? ticketTiers
    : [{ name: 'Standard Delegate', description: 'Full conference access', price: 1999, capacity: 200, perks: ['All Sessions'], color: 'cyan' }];

  const categoryCoverMap = {
    'AI & Tech': '/images/events/ai-summit-bengaluru.jpg',
    'Music & Culture': '/images/events/mumbai-concert.jpg',
    'Design & Creative': '/images/events/design-week-bengaluru.jpg',
    'Startup & VC': '/images/events/founders-conclave-delhi.jpg',
    'Health & Science': '/images/events/medtech-symposium.jpg',
    'Business & Leadership': '/images/events/founders-conclave-delhi.jpg'
  };

  const defaultSeatMap = mode === 'virtual'
    ? { enabled: false, stageLabel: 'VIRTUAL STAGE', layoutType: 'conference', sections: [], bookedSeats: [] }
    : {
        enabled: true,
        stageLabel: 'MAIN AUDITORIUM STAGE',
        layoutType: 'theater',
        sections: [
          {
            name: 'Executive VIP',
            tierName: normalizedTiers[normalizedTiers.length - 1]?.name || 'VIP Pass',
            color: 'amber',
            price: normalizedTiers[normalizedTiers.length - 1]?.price || 4999,
            rowLabels: ['A', 'B'],
            seatsPerRow: 10
          },
          {
            name: 'Prime Orchestra',
            tierName: normalizedTiers[0]?.name || 'Standard Delegate',
            color: 'cyan',
            price: normalizedTiers[0]?.price || 1999,
            rowLabels: ['C', 'D', 'E'],
            seatsPerRow: 12
          },
          {
            name: 'Balcony Tier',
            tierName: normalizedTiers[0]?.name || 'Standard Delegate',
            color: 'violet',
            price: Math.max(499, Math.round((normalizedTiers[0]?.price || 1999) * 0.7)),
            rowLabels: ['F', 'G'],
            seatsPerRow: 12
          }
        ],
        bookedSeats: []
      };

  const resolvedSeatMap = seatMap || defaultSeatMap;
  const { syncedTiers, syncedSeatMap } = syncTiersFromSeatMap(resolvedSeatMap, normalizedTiers);

  const event = await Event.create({
    title,
    slug: makeSlug(title),
    tagline,
    description,
    category,
    mode,
    status,
    featured: req.user.role === ROLES.SUPER_ADMIN ? featured : false,
    coverGradient,
    coverImage: coverImage || categoryCoverMap[category] || '/images/events/ai-summit-bengaluru.jpg',
    organizer: req.user._id,
    startDate,
    endDate,
    venue,
    tags,
    promoCodes: mergeAttractiveStarterPromos(promoCodes),
    ticketTiers: syncedTiers,
    seatMap: syncedSeatMap,
    agenda,
    sponsors,
    aiMetadata
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'EVENT_CREATED',
    targetType: 'Event',
    targetId: event._id.toString(),
    details: `Created "${event.title}" (${event.status})`
  });

  const io = req.app.get('io');
  io?.emit('event:created', { eventId: event._id, title: event.title });

  res.status(201).json({ success: true, event });
});

export const updateEvent = asyncHandler(async (req, res) => {
  const event = await Event.findById(req.params.id);
  if (!event) {
    throw new ApiError(404, 'Event not found.');
  }
  const nowMs = Date.now();
  if (event.endDate && new Date(event.endDate).getTime() <= nowMs && ['published', 'live'].includes(event.status)) {
    event.status = 'completed';
    await event.save();
    await closeEndedEventPolls(event, req.app?.get('io')).catch(() => {});
  } else if (
    event.status === 'published' &&
    event.startDate &&
    new Date(event.startDate).getTime() <= nowMs &&
    (!event.endDate || new Date(event.endDate).getTime() > nowMs)
  ) {
    event.status = 'live';
    await event.save();
  }

  const isOwner = String(event.organizer) === String(req.user._id);
  if (!isOwner && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'You can only update your own events.');
  }

  const updatable = [
    'title', 'tagline', 'description', 'category', 'mode', 'status',
    'coverGradient', 'coverImage', 'startDate', 'endDate', 'venue', 'tags',
    'promoCodes', 'ticketTiers', 'seatMap', 'agenda', 'sponsors', 'aiMetadata'
  ];
  for (const key of updatable) {
    if (req.body[key] !== undefined) {
      event[key] = req.body[key];
    }
  }
  const checkStart = new Date(event.startDate);
  const checkEnd = new Date(event.endDate);
  if (Number.isNaN(checkStart.getTime()) || Number.isNaN(checkEnd.getTime()) || checkEnd <= checkStart) {
    throw new ApiError(400, 'Event closing date & time must be strictly after start date & time.');
  }
  if (req.user.role === ROLES.SUPER_ADMIN) {
    if (req.body.featured !== undefined) event.featured = req.body.featured;
    if (req.body.moderationStatus !== undefined) event.moderationStatus = req.body.moderationStatus;
  }

  if (event.seatMap?.enabled && event.seatMap?.sections?.length) {
    const { syncedTiers, syncedSeatMap } = syncTiersFromSeatMap(
      event.seatMap.toObject ? event.seatMap.toObject() : event.seatMap,
      event.ticketTiers
    );
    event.seatMap = syncedSeatMap;
    event.ticketTiers = syncedTiers;
  }

  await event.save();
  await closeEndedEventPolls(event, req.app.get('io'));
  res.json({ success: true, event });
});

export const deleteEvent = asyncHandler(async (req, res) => {
  const event = await Event.findById(req.params.id);
  if (!event) {
    throw new ApiError(404, 'Event not found.');
  }
  const nowMs = Date.now();
  if (event.endDate && new Date(event.endDate).getTime() <= nowMs && ['published', 'live'].includes(event.status)) {
    event.status = 'completed';
    await event.save();
    await closeEndedEventPolls(event, req.app?.get('io')).catch(() => {});
  } else if (
    event.status === 'published' &&
    event.startDate &&
    new Date(event.startDate).getTime() <= nowMs &&
    (!event.endDate || new Date(event.endDate).getTime() > nowMs)
  ) {
    event.status = 'live';
    await event.save();
  }

  const isOwner = String(event.organizer) === String(req.user._id);
  if (!isOwner && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'You can only delete your own events.');
  }

  await Event.deleteOne({ _id: event._id });
  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'EVENT_DELETED',
    targetType: 'Event',
    targetId: event._id.toString(),
    details: `Deleted "${event.title}"`
  });

  res.json({ success: true, message: 'Event deleted successfully.' });
});

export const toggleBookmark = asyncHandler(async (req, res) => {
  const eventId = req.params.id;
  const user = await User.findById(req.user._id);
  const exists = user.bookmarkedEvents.some((id) => String(id) === String(eventId));

  if (exists) {
    user.bookmarkedEvents = user.bookmarkedEvents.filter((id) => String(id) !== String(eventId));
    await Event.findByIdAndUpdate(eventId, { $inc: { 'stats.bookmarks': -1 } });
  } else {
    user.bookmarkedEvents.push(eventId);
    await Event.findByIdAndUpdate(eventId, { $inc: { 'stats.bookmarks': 1 } });
  }
  await user.save();

  res.json({ success: true, bookmarked: !exists, bookmarkedEvents: user.bookmarkedEvents });
});

export const broadcastAnnouncement = asyncHandler(async (req, res) => {
  const { title, message } = req.body;
  if (!title || !message) {
    throw new ApiError(400, 'Announcement title and message are required.');
  }

  const event = await Event.findById(req.params.id);
  if (!event) throw new ApiError(404, 'Event not found.');
  assertEventOpenForRegistration(event, ApiError);

  const isOwner = String(event.organizer) === String(req.user._id);
  if (!isOwner && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the event organizer or admin can send announcements.');
  }

  const tickets = await Ticket.find({ event: event._id, status: { $ne: 'cancelled' } }).distinct('attendee');
  if (tickets.length) {
    await Notification.insertMany(
      tickets.map((userId) => ({
        user: userId,
        title: `${event.title}: ${title}`,
        message,
        type: 'event',
        link: `/events/${event._id}`
      }))
    );
  }

  const io = req.app.get('io');
  io?.to(`event:${event._id}`).emit('event:announcement', {
    eventId: event._id,
    title,
    message,
    sentAt: new Date().toISOString()
  });

  res.json({ success: true, notifiedAttendees: tickets.length });
});

export const getOrganizerAnalytics = asyncHandler(async (req, res) => {
  const matchFilter = req.user.role === ROLES.SUPER_ADMIN ? {} : { organizer: req.user._id };
  const events = await Event.find(matchFilter).sort({ startDate: 1 });
  const eventIds = events.map((e) => e._id);

  const tickets = await Ticket.find({ event: { $in: eventIds }, status: { $ne: 'cancelled' } });

  const totalRevenue = tickets.reduce((sum, t) => sum + t.totalPaid, 0);
  const totalTicketsSold = tickets.reduce((sum, t) => sum + t.quantity, 0);
  const checkedInCount = tickets.filter((t) => t.status === 'checked_in').length;
  const totalCapacity = events.reduce(
    (sum, ev) => sum + (ev.ticketTiers || []).reduce((s, t) => s + t.capacity, 0),
    0
  );

  const perEventStats = events.map((ev) => {
    const evTickets = tickets.filter((t) => String(t.event) === String(ev._id));
    const rev = evTickets.reduce((s, t) => s + t.totalPaid, 0);
    const sold = evTickets.reduce((s, t) => s + t.quantity, 0);
    const cap = (ev.ticketTiers || []).reduce((s, t) => s + t.capacity, 0) || 1;
    const checkedIn = evTickets.filter((t) => t.status === 'checked_in').length;
    return {
      eventId: ev._id,
      title: ev.title,
      category: ev.category,
      status: ev.status,
      revenue: rev,
      sold,
      capacity: cap,
      fillRate: Math.round((sold / cap) * 100),
      checkedIn,
      views: ev.stats?.views || 0
    };
  });

  const revenueByCategory = {};
  for (const item of perEventStats) {
    revenueByCategory[item.category] = (revenueByCategory[item.category] || 0) + item.revenue;
  }

  res.json({
    success: true,
    summary: {
      totalEvents: events.length,
      totalRevenue,
      totalTicketsSold,
      totalCapacity,
      checkedInCount,
      avgFillRate: totalCapacity ? Math.round((totalTicketsSold / totalCapacity) * 100) : 0
    },
    perEventStats,
    revenueByCategory: Object.entries(revenueByCategory).map(([category, revenue]) => ({ category, revenue }))
  });
});

export const validateEventPromoCode = asyncHandler(async (req, res) => {
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (!code) throw new ApiError(400, 'Please enter a coupon code.');

  const event = await Event.findById(req.params.id).select('title promoCodes');
  if (!event) throw new ApiError(404, 'Event not found.');

  const result = await validatePromoCodeForUser({
    event,
    code,
    userId: req.user?._id
  });

  res.json({
    success: true,
    promo: {
      code: result.cleanCode,
      title: result.title,
      description: result.description,
      discountPercent: result.discountPercent,
      remainingUses: result.remainingUses,
      expiresAt: result.expiresAt
    }
  });
});

export const addOrUpdatePromoCode = asyncHandler(async (req, res) => {
  const { code, title = '', description = '', discountPercent, maxUses = 100, expiresAt = null, active = true } = req.body || {};
  const cleanCode = String(code || '').trim().toUpperCase();
  const pct = Number(discountPercent);
  if (!cleanCode || Number.isNaN(pct) || pct < 1 || pct > 100) {
    throw new ApiError(400, 'Valid promo code and discountPercent (1–100) are required.');
  }

  const event = await Event.findById(req.params.id);
  if (!event) throw new ApiError(404, 'Event not found.');
  assertEventOpenForRegistration(event, ApiError);
  if (String(event.organizer) !== String(req.user._id) && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Not authorized to manage promo codes for this event.');
  }

  const idx = (event.promoCodes || []).findIndex((p) => p.code.toUpperCase() === cleanCode);
  const existing = idx >= 0 ? event.promoCodes[idx] : null;
  const entry = {
    code: cleanCode,
    title: String(title || existing?.title || '').trim(),
    description: String(description || existing?.description || '').trim(),
    discountPercent: pct,
    maxUses: Math.max(1, Number(maxUses) || 100),
    usedCount: existing?.usedCount || 0,
    usedBy: existing?.usedBy || [],
    expiresAt: expiresAt ? new Date(expiresAt) : undefined,
    active: Boolean(active)
  };
  if (idx >= 0) {
    event.promoCodes[idx] = entry;
  } else {
    event.promoCodes.push(entry);
  }
  await event.save();

  res.status(201).json({ success: true, promoCodes: serializeEventPromosForClient(event.promoCodes) });
});

export const joinEventWaitlist = asyncHandler(async (req, res) => {
  const { tierName = '', seatsRequested = 1 } = req.body || {};
  const qty = Math.min(4, Math.max(1, Number(seatsRequested) || 1));

  const event = await Event.findById(req.params.id);
  if (!event) throw new ApiError(404, 'Event not found.');
  assertEventOpenForRegistration(event, ApiError);

  const existing = (event.waitlist || []).find(
    (w) => String(w.user) === String(req.user._id) && !w.notified
  );
  if (existing) {
    return res.json({
      success: true,
      alreadyWaitlisted: true,
      message: 'You are already on the priority waitlist for this show.',
      waitlistCount: event.waitlist.filter((w) => !w.notified).length
    });
  }

  event.waitlist.push({
    user: req.user._id,
    name: req.user.name,
    email: req.user.email,
    tierName: String(tierName || event.ticketTiers?.[0]?.name || 'General').trim(),
    seatsRequested: qty,
    notified: false,
    createdAt: new Date()
  });
  await event.save();

  await Notification.create({
    user: req.user._id,
    title: 'Added to Priority Seat Waitlist',
    message: `You will be notified immediately if ${qty} seat(s) free up for "${event.title}".`,
    type: 'ticket',
    link: `/events/${event._id}`
  });

  sendEmail({
    to: req.user.email,
    subject: `Waitlist Confirmed — ${event.title}`,
    text: `Hi ${req.user.name},\n\nYou are on the priority waitlist for "${event.title}" (${qty} seat(s)). We will alert you by email as soon as seats open up.\n\n— Eventra India`
  }).catch(() => {});

  res.status(201).json({
    success: true,
    message: 'Added to priority waitlist. We will notify you as soon as seats become available.',
    waitlistCount: event.waitlist.filter((w) => !w.notified).length
  });
});
