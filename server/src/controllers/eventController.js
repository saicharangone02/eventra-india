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
  normalizeEventPromos,
  validatePromoCodeForUser,
  getUserRedeemedPromoSet,
  serializeEventPromosForClient,
  sanitizeEventForResponse
} from '../utils/promoHelper.js';
import {
  assertEventOpenForRegistration,
  hasEventBeenPublished,
  hasEventEnded,
  PUBLISHED_EDIT_LOCK_MESSAGE
} from '../utils/eventLifecycle.js';
import { assertOrganizerOwnsEvent, enforceOrganizerAssignedVenue } from '../utils/organizerIsolation.js';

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
  const now = new Date(nowMs);

  // Always check scheduled events whose publish timestamp has arrived (even across restarts / closed browser)
  const dueScheduled = await Event.find({
    status: 'scheduled',
    publishedAt: { $lte: now }
  }).select('_id').lean();

  if (dueScheduled.length) {
    const dueIds = dueScheduled.map((e) => e._id);
    await Event.updateMany(
      { _id: { $in: dueIds }, status: 'scheduled' },
      { $set: { status: 'published' } }
    );
    io?.emit('events:published', { eventIds: dueIds.map(String) });
  }

  if (!force && !dueScheduled.length && process.env.NODE_ENV !== 'test' && nowMs - lastEventSweepAt < 30000) {
    return [];
  }
  if (activeEventSweepPromise) {
    return activeEventSweepPromise;
  }

  activeEventSweepPromise = (async () => {
    lastEventSweepAt = Date.now();
    const sweepNow = new Date();

    // Mark published events currently inside [startDate, endDate) as live
    await Event.updateMany(
      {
        status: 'published',
        startDate: { $lte: sweepNow },
        endDate: { $gt: sweepNow }
      },
      { $set: { status: 'live' } }
    );

    // Expire any published/live events once endDate is reached
    const expired = await Event.find({
      status: { $in: ['published', 'live'] },
      endDate: { $lte: sweepNow }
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
  if (
    req.user?.role === ROLES.ORGANIZER &&
    organizer &&
    organizer !== 'me' &&
    String(organizer) !== String(req.user._id)
  ) {
    throw new ApiError(403, 'Organisation isolation enforced: you can only inspect events hosted by your own organisation.');
  }
  const filter = {};
  const now = new Date();
  const hasSearch = Boolean(search && search.trim());
  const isAdmin = req.user?.role === ROLES.SUPER_ADMIN;
  const isOwnOrganizerView = Boolean(
    req.user &&
      (isAdmin || (organizer && (organizer === 'me' || String(organizer) === String(req.user._id))))
  );

  if (status === 'completed') {
    return res.json({ success: true, count: 0, events: [] });
  }

  if (!isOwnOrganizerView) {
    filter.moderationStatus = 'approved';
    const publicStatuses = ['published', 'live'];
    if (status && status !== 'all' && publicStatuses.includes(status)) {
      filter.status = status;
    } else {
      filter.status = { $in: publicStatuses };
    }
    filter.endDate = { $gt: now };
  } else {
    filter.status = status && status !== 'all' ? status : { $ne: 'completed' };
    filter.endDate = { $gt: now };
  }

  if (category && category !== 'all') {
    filter.category = category;
  }
  if (mode && mode !== 'all') {
    filter.mode = mode;
  }
  if (featured === 'true') {
    filter.featured = true;
    if (!isOwnOrganizerView) {
      filter.endDate = { $gt: now };
      filter.status = { $in: ['published', 'live'] };
    }
  }
  if (organizer) {
    if (organizer === 'me' && req.user) {
      filter.organizer = req.user._id;
    } else if (isAdmin) {
      filter.organizer = organizer;
    } else if (req.user && String(organizer) === String(req.user._id)) {
      filter.organizer = req.user._id;
    } else if (mongoose.Types.ObjectId.isValid(organizer)) {
      // Strictly show only public approved/published events if filtering by another organizer
      filter.organizer = organizer;
    } else {
      filter.organizer = null;
    }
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

  if (!isOwnOrganizerView) {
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

  const event = await Event.findOne(query).populate('organizer', 'name email organization title role');
  if (!event) {
    throw new ApiError(404, 'Event not found.');
  }

  const nowMs = Date.now();
  let statusDirty = false;
  if (event.status === 'scheduled' && event.publishedAt && new Date(event.publishedAt).getTime() <= nowMs) {
    event.status = 'published';
    statusDirty = true;
    req.app?.get('io')?.emit('events:published', { eventIds: [String(event._id)] });
  }

  const isOwner = Boolean(req.user && String(event.organizer?._id || event.organizer) === String(req.user._id));
  const isAdmin = req.user?.role === ROLES.SUPER_ADMIN;
  if (['draft', 'scheduled'].includes(event.status) && !isOwner && !isAdmin) {
    throw new ApiError(404, 'Event not found.');
  }

  event.stats = event.stats || { views: 0, bookmarks: 0, checkIns: 0 };
  event.stats.views = (event.stats.views || 0) + 1;

  if (event.endDate && new Date(event.endDate).getTime() <= nowMs && ['published', 'live'].includes(event.status)) {
    event.status = 'completed';
    statusDirty = true;
    await closeEndedEventPolls(event, req.app?.get('io')).catch(() => {});
  } else if (
    event.status === 'published' &&
    event.startDate &&
    new Date(event.startDate).getTime() <= nowMs &&
    (!event.endDate || new Date(event.endDate).getTime() > nowMs)
  ) {
    event.status = 'live';
    statusDirty = true;
  }

  if (statusDirty || !['draft', 'scheduled'].includes(event.status)) {
    await event.save();
  }

  if (event.status === 'completed' || (event.endDate && new Date(event.endDate).getTime() <= nowMs)) {
    throw new ApiError(404, 'This event has ended and is no longer shown.');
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
    mode = 'in-person',
    status = 'published',
    publishedAt = null,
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

  if (mode && mode !== 'in-person') {
    throw new ApiError(400, 'This platform hosts in-person venue events only. Virtual and hybrid formats are disabled.');
  }
  const resolvedMode = 'in-person';
  if (!['draft', 'scheduled', 'published'].includes(status)) {
    throw new ApiError(400, 'Initial event status must be draft, scheduled, or published.');
  }

  const parsedStart = new Date(startDate);
  const parsedEnd = new Date(endDate);
  if (Number.isNaN(parsedStart.getTime()) || Number.isNaN(parsedEnd.getTime())) {
    throw new ApiError(400, 'Please provide valid ISO event start and closing date/times.');
  }
  if (parsedEnd.getTime() <= parsedStart.getTime()) {
    throw new ApiError(400, 'Event closing date and time must be strictly after the start date and time.');
  }
  const now = new Date();
  if (status !== 'draft' && parsedEnd.getTime() <= now.getTime()) {
    throw new ApiError(400, 'Event closing date and time must be in the future.');
  }

  let resolvedPublishedAt = null;
  if (status === 'scheduled') {
    if (!publishedAt) {
      throw new ApiError(400, 'Please provide a scheduled publishing date and time.');
    }
    const parsedPub = new Date(publishedAt);
    if (Number.isNaN(parsedPub.getTime())) {
      throw new ApiError(400, 'Please provide a valid scheduled publishing date and time.');
    }
    if (parsedPub.getTime() <= now.getTime()) {
      throw new ApiError(400, 'Scheduled publishing date and time must be in the future.');
    }
    if (parsedPub.getTime() >= parsedEnd.getTime()) {
      throw new ApiError(400, 'Scheduled publishing date and time must be before the event closing time.');
    }
    resolvedPublishedAt = parsedPub;
  } else if (status === 'published') {
    resolvedPublishedAt = now;
  }

  if (req.user.role === ROLES.ORGANIZER) {
    const config = await getSingletonConfig();
    const privileges = getEffectivePartnerPrivileges(req.user, config);
    const activeEventCount = await Event.countDocuments({
      organizer: req.user._id,
      status: { $in: ['draft', 'scheduled', 'published', 'live'] },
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
    : [{ name: 'General Registration', description: 'Event access pass', price: 0, capacity: 100, perks: ['Event Access'], color: 'cyan' }];

  const categoryCoverMap = {
    'AI & Tech': '/images/events/ai-summit-bengaluru.jpg',
    'Music & Culture': '/images/events/mumbai-concert.jpg',
    'Design & Creative': '/images/events/design-week-bengaluru.jpg',
    'Startup & VC': '/images/events/founders-conclave-delhi.jpg',
    'Health & Science': '/images/events/medtech-symposium.jpg',
    'Business & Leadership': '/images/events/founders-conclave-delhi.jpg'
  };

  let resolvedSeatMap = {
    enabled: false,
    stageLabel: String(seatMap?.stageLabel || '').trim(),
    layoutType: String(seatMap?.layoutType || 'custom').trim() || 'custom',
    sections: [],
    bookedSeats: []
  };

  if (seatMap?.enabled) {
    const customSections = Array.isArray(seatMap.sections) ? seatMap.sections.filter((s) => s?.name && String(s.name).trim()) : [];
    if (!customSections.length) {
      throw new ApiError(400, 'Please add at least 1 custom seat section or switch reserved seating off.');
    }
    resolvedSeatMap = {
      enabled: true,
      stageLabel: String(seatMap.stageLabel || 'STAGE').trim(),
      layoutType: String(seatMap.layoutType || 'custom').trim() || 'custom',
      sections: customSections,
      bookedSeats: Array.isArray(seatMap.bookedSeats) ? seatMap.bookedSeats : []
    };
  }

  const { syncedTiers, syncedSeatMap } = syncTiersFromSeatMap(resolvedSeatMap, normalizedTiers);
  const isolatedVenue = enforceOrganizerAssignedVenue(req.user, resolvedMode, venue);

  const resolvedCategory = String(category ?? 'AI & Tech').trim();
  if (!resolvedCategory) {
    throw new ApiError(400, 'Please enter an event category.');
  }

  const cleanTitle = String(title).trim();
  const escapedTitle = cleanTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const duplicateEvent = await Event.findOne({
    organizer: req.user._id,
    status: { $ne: 'cancelled' },
    startDate: parsedStart,
    title: { $regex: new RegExp(`^${escapedTitle}$`, 'i') }
  }).select('_id title');
  if (duplicateEvent) {
    throw new ApiError(
      409,
      `Event "${duplicateEvent.title}" is already posted for this schedule. Duplicate event creation is not allowed.`
    );
  }

  const event = await Event.create({
    title: cleanTitle,
    slug: makeSlug(title),
    tagline,
    description,
    category: resolvedCategory,
    mode: resolvedMode,
    status,
    publishedAt: resolvedPublishedAt,
    featured: req.user.role === ROLES.SUPER_ADMIN && status === 'published' ? featured : false,
    coverGradient,
    coverImage: coverImage || categoryCoverMap[resolvedCategory] || '/images/events/ai-summit-bengaluru.jpg',
    organizer: req.user._id,
    startDate: parsedStart,
    endDate: parsedEnd,
    venue: isolatedVenue,
    tags,
    promoCodes: normalizeEventPromos(promoCodes),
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
    details: `Created "${event.title}" (${event.status}${resolvedPublishedAt && event.status === 'scheduled' ? ` for ${resolvedPublishedAt.toISOString()}` : ''})`
  });

  const io = req.app.get('io');
  if (event.status === 'published') {
    io?.emit('event:created', { eventId: event._id, title: event.title });
  }

  res.status(201).json({ success: true, event });
});

export const updateEvent = asyncHandler(async (req, res) => {
  const event = await Event.findById(req.params.id).populate('organizer', 'organization organizerId');
  if (!event) {
    throw new ApiError(404, 'Event not found.');
  }

  assertOrganizerOwnsEvent(req.user, event, 'update events');

  const nowMs = Date.now();
  if (event.status === 'scheduled' && event.publishedAt && new Date(event.publishedAt).getTime() <= nowMs) {
    event.status = 'published';
    await event.save();
    req.app?.get('io')?.emit('events:published', { eventIds: [String(event._id)] });
    throw new ApiError(400, PUBLISHED_EDIT_LOCK_MESSAGE);
  }

  if (hasEventBeenPublished(event, nowMs)) {
    throw new ApiError(400, PUBLISHED_EDIT_LOCK_MESSAGE);
  }

  if (event.status === 'cancelled') {
    throw new ApiError(400, 'Cancelled events cannot be edited.');
  }

  if (req.body.mode !== undefined && req.body.mode !== 'in-person') {
    throw new ApiError(400, 'This platform hosts in-person venue events only. Virtual and hybrid formats are disabled.');
  }

  const updatable = [
    'title', 'tagline', 'description', 'category', 'status', 'publishedAt',
    'coverGradient', 'coverImage', 'startDate', 'endDate', 'venue', 'tags',
    'promoCodes', 'ticketTiers', 'seatMap', 'agenda', 'sponsors', 'aiMetadata'
  ];
  for (const key of updatable) {
    if (req.body[key] !== undefined) {
      event[key] = req.body[key];
    }
  }
  if (req.body.category !== undefined) {
    const trimmedCat = String(req.body.category || '').trim();
    if (!trimmedCat) {
      throw new ApiError(400, 'Event category cannot be empty.');
    }
    event.category = trimmedCat;
  }
  event.mode = 'in-person';

  if (!['draft', 'scheduled', 'published'].includes(event.status)) {
    throw new ApiError(400, 'Event status must be draft, scheduled, or published.');
  }

  const checkStart = new Date(event.startDate);
  const checkEnd = new Date(event.endDate);
  if (Number.isNaN(checkStart.getTime()) || Number.isNaN(checkEnd.getTime()) || checkEnd <= checkStart) {
    throw new ApiError(400, 'Event closing date & time must be strictly after start date & time.');
  }
  if (event.status !== 'draft' && checkEnd.getTime() <= nowMs) {
    throw new ApiError(400, 'Event closing date & time must be in the future.');
  }

  if (event.status === 'scheduled') {
    if (!event.publishedAt) {
      throw new ApiError(400, 'Please provide a scheduled publishing date and time.');
    }
    const parsedPub = new Date(event.publishedAt);
    if (Number.isNaN(parsedPub.getTime())) {
      throw new ApiError(400, 'Please provide a valid scheduled publishing date and time.');
    }
    if (parsedPub.getTime() <= nowMs) {
      throw new ApiError(400, 'Scheduled publishing date and time must be in the future.');
    }
    if (parsedPub.getTime() >= checkEnd.getTime()) {
      throw new ApiError(400, 'Scheduled publishing date and time must be before event closing time.');
    }
    event.publishedAt = parsedPub;
  } else if (event.status === 'published') {
    event.publishedAt = new Date(nowMs);
  } else {
    event.publishedAt = null;
  }

  if (req.user.role === ROLES.SUPER_ADMIN) {
    if (req.body.featured !== undefined) event.featured = req.body.featured;
    if (req.body.moderationStatus !== undefined) event.moderationStatus = req.body.moderationStatus;
  }

  if (event.seatMap?.enabled) {
    const rawSeatMap = event.seatMap.toObject ? event.seatMap.toObject() : event.seatMap;
    if (!Array.isArray(rawSeatMap.sections) || !rawSeatMap.sections.length) {
      throw new ApiError(400, 'Please configure at least 1 custom seat section or disable reserved seating.');
    }
    const { syncedTiers, syncedSeatMap } = syncTiersFromSeatMap(rawSeatMap, event.ticketTiers);
    event.seatMap = syncedSeatMap;
    event.ticketTiers = syncedTiers;
  }

  if (req.user.role === ROLES.ORGANIZER) {
    event.venue = enforceOrganizerAssignedVenue(req.user, 'in-person', event.venue);
  }

  await event.save();
  await closeEndedEventPolls(event, req.app.get('io'));
  if (event.status === 'published') {
    req.app?.get('io')?.emit('events:published', { eventIds: [String(event._id)] });
  }
  res.json({ success: true, event });
});

export const deleteEvent = asyncHandler(async (req, res) => {
  const event = await Event.findById(req.params.id).populate('organizer', 'organization organizerId');
  if (!event) {
    throw new ApiError(404, 'Event not found.');
  }
  assertOrganizerOwnsEvent(req.user, event, 'delete events');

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
  if (['cancelled', 'completed'].includes(event.status) || hasEventEnded(event)) {
    throw new ApiError(400, 'Cannot send announcements for a cancelled or ended event.');
  }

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
  if (req.query.eventId) {
    if (!mongoose.Types.ObjectId.isValid(req.query.eventId)) {
      throw new ApiError(400, 'Invalid eventId.');
    }
    const targetEv = await Event.findById(req.query.eventId).select('organizer');
    if (!targetEv) throw new ApiError(404, 'Event not found.');
    if (req.user.role !== ROLES.SUPER_ADMIN && String(targetEv.organizer) !== String(req.user._id)) {
      throw new ApiError(403, 'Not authorized to inspect another organiser event analytics.');
    }
    matchFilter._id = targetEv._id;
  }
  const events = await Event.find(matchFilter).sort({ startDate: 1 });
  const eventIds = events.map((e) => e._id);

  const tickets = await Ticket.find({ event: { $in: eventIds }, status: { $nin: ['cancelled', 'pending_payment'] } });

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
  const subtotal = req.body?.subtotal !== undefined && req.body?.subtotal !== null ? Number(req.body.subtotal) : null;
  if (!code) throw new ApiError(400, 'Please enter a coupon code.');

  const event = await Event.findById(req.params.id).select('title status startDate endDate promoCodes');
  if (!event) throw new ApiError(404, 'Event not found.');
  assertEventOpenForRegistration(event, ApiError);

  const result = await validatePromoCodeForUser({
    event,
    code,
    userId: req.user?._id,
    subtotal
  });

  res.json({
    success: true,
    promo: {
      code: result.cleanCode,
      title: result.title,
      description: result.description,
      discountType: result.discountType,
      discountValue: result.discountValue,
      discountPercent: result.discountPercent,
      minBookingAmount: result.minBookingAmount,
      maxDiscountAmount: result.maxDiscountAmount,
      perUserLimit: result.perUserLimit,
      calculatedDiscount: result.calculatedDiscount,
      remainingUses: result.remainingUses,
      startsAt: result.startsAt,
      expiresAt: result.expiresAt
    }
  });
});

export const listEventCoupons = asyncHandler(async (req, res) => {
  const event = await Event.findById(req.params.id)
    .select('title organizer promoCodes')
    .populate('organizer', 'organization organizerId');
  if (!event) throw new ApiError(404, 'Event not found.');
  assertOrganizerOwnsEvent(req.user, event, 'view coupons');
  res.json({
    success: true,
    eventId: event._id,
    eventTitle: event.title,
    promoCodes: serializeEventPromosForClient(event.promoCodes || [])
  });
});

export const addOrUpdatePromoCode = asyncHandler(async (req, res) => {
  const {
    code,
    title = '',
    description = '',
    discountType = 'percentage',
    discountValue,
    discountPercent,
    minBookingAmount = 0,
    maxDiscountAmount = 0,
    maxUses = 100,
    perUserLimit = 1,
    startsAt = null,
    expiresAt = null,
    active = true
  } = req.body || {};

  const cleanCode = String(code || req.params.code || '').trim().toUpperCase();
  const safeType = discountType === 'fixed' ? 'fixed' : 'percentage';
  const resolvedVal = Number(discountValue !== undefined ? discountValue : discountPercent);

  if (!cleanCode || cleanCode.length < 2) {
    throw new ApiError(400, 'A valid coupon code (min 2 characters) is required.');
  }
  if (Number.isNaN(resolvedVal) || resolvedVal < 1 || (safeType === 'percentage' && resolvedVal > 100)) {
    throw new ApiError(
      400,
      safeType === 'percentage'
        ? 'Percentage discount value must be between 1 and 100.'
        : 'Fixed discount amount must be at least ₹1.'
    );
  }
  if (startsAt && expiresAt && new Date(expiresAt) <= new Date(startsAt)) {
    throw new ApiError(400, 'Coupon expiry date/time must be after start date/time.');
  }

  const event = await Event.findById(req.params.id).populate('organizer', 'organization organizerId');
  if (!event) throw new ApiError(404, 'Event not found.');
  assertOrganizerOwnsEvent(req.user, event, 'manage coupons');

  const idx = (event.promoCodes || []).findIndex((p) => p.code.toUpperCase() === cleanCode);
  const existing = idx >= 0 ? event.promoCodes[idx] : null;
  const entry = {
    code: cleanCode,
    title: String(title || existing?.title || '').trim(),
    description: String(description || existing?.description || '').trim(),
    discountType: safeType,
    discountValue: resolvedVal,
    discountPercent: safeType === 'percentage' ? resolvedVal : 0,
    minBookingAmount: Math.max(0, Number(minBookingAmount) || 0),
    maxDiscountAmount: Math.max(0, Number(maxDiscountAmount) || 0),
    maxUses: Math.max(1, Number(maxUses) || 100),
    perUserLimit: Math.max(1, Number(perUserLimit) || 1),
    usedCount: existing?.usedCount || 0,
    totalDiscountGranted: existing?.totalDiscountGranted || 0,
    usedBy: existing?.usedBy || [],
    redemptions: existing?.redemptions || [],
    startsAt: startsAt ? new Date(startsAt) : undefined,
    expiresAt: expiresAt ? new Date(expiresAt) : undefined,
    active: Boolean(active)
  };
  if (idx >= 0) {
    event.promoCodes[idx] = entry;
  } else {
    event.promoCodes.push(entry);
  }
  await event.save();

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: idx >= 0 ? 'COUPON_UPDATED' : 'COUPON_CREATED',
    targetType: 'Event',
    targetId: event._id.toString(),
    details: `${idx >= 0 ? 'Updated' : 'Created'} event coupon ${cleanCode} (${safeType === 'fixed' ? `₹${resolvedVal}` : `${resolvedVal}%`}) for "${event.title}"`
  });

  res.status(idx >= 0 ? 200 : 201).json({ success: true, promoCodes: serializeEventPromosForClient(event.promoCodes) });
});

export const deleteEventPromoCode = asyncHandler(async (req, res) => {
  const cleanCode = String(req.params.code || '').trim().toUpperCase();
  const event = await Event.findById(req.params.id).populate('organizer', 'organization organizerId');
  if (!event) throw new ApiError(404, 'Event not found.');
  assertOrganizerOwnsEvent(req.user, event, 'delete coupons');

  const prevLen = (event.promoCodes || []).length;
  event.promoCodes = (event.promoCodes || []).filter((p) => String(p.code || '').toUpperCase() !== cleanCode);
  if (event.promoCodes.length === prevLen) {
    throw new ApiError(404, `Coupon "${cleanCode}" not found on this event.`);
  }
  await event.save();

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'COUPON_DELETED',
    targetType: 'Event',
    targetId: event._id.toString(),
    details: `Deleted event coupon ${cleanCode} from "${event.title}"`
  });

  res.json({ success: true, promoCodes: serializeEventPromosForClient(event.promoCodes) });
});

export const joinEventWaitlist = asyncHandler(async (req, res) => {
  const { tierName = '', seatsRequested = 1 } = req.body || {};
  const qty = Math.min(4, Math.max(1, Number(seatsRequested) || 1));

  const event = await Event.findById(req.params.id);
  if (!event) throw new ApiError(404, 'Event not found.');
  if (['cancelled', 'completed'].includes(event.status) || hasEventEnded(event)) {
    throw new ApiError(400, 'Cannot send announcements for a cancelled or ended event.');
  }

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
