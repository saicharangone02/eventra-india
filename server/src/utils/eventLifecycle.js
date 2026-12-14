export const BOOKING_CUTOFF_HOURS = 6;
export const BOOKING_CUTOFF_MS = BOOKING_CUTOFF_HOURS * 60 * 60 * 1000;

export function hasEventBeenPublished(event, nowMs = Date.now()) {
  if (!event) return false;
  const status = String(event.status || 'published');
  if (['published', 'cutoff', 'live', 'completed', 'settled'].includes(status)) {
    return true;
  }
  if (status === 'scheduled' && event.publishedAt) {
    const pubMs = new Date(event.publishedAt).getTime();
    return Number.isFinite(pubMs) && pubMs <= nowMs;
  }
  return false;
}

export function getPublishStatus(event, nowMs = Date.now()) {
  if (!event) return 'draft';
  if (hasEventBeenPublished(event, nowMs)) return 'published';
  const status = String(event.status || 'draft');
  if (status === 'scheduled') return 'scheduled';
  if (status === 'cancelled') return 'cancelled';
  return 'draft';
}

export function getEventLifecycle(event, nowMs = Date.now()) {
  if (!event) {
    return {
      phase: 'unknown',
      publishStatus: 'draft',
      isPublishedLocked: false,
      canEdit: false,
      canRegister: false,
      isLive: false,
      isUpcoming: false,
      hasEnded: true,
      registrationClosedReason: 'Event not found.'
    };
  }

  const status = String(event.status || 'published');
  const startMs = event.startDate ? new Date(event.startDate).getTime() : null;
  const endMs = event.endDate ? new Date(event.endDate).getTime() : null;
  const pubMs = event.publishedAt ? new Date(event.publishedAt).getTime() : null;
  const publishStatus = getPublishStatus(event, nowMs);
  const isPublishedLocked = publishStatus === 'published';

  if (status === 'cancelled') {
    return {
      phase: 'cancelled',
      publishStatus: 'cancelled',
      isPublishedLocked: true,
      canEdit: false,
      canRegister: false,
      isLive: false,
      isUpcoming: false,
      hasEnded: true,
      registrationClosedReason: 'Registrations are closed because this event has been cancelled.'
    };
  }

  if (status === 'draft') {
    return {
      phase: 'draft',
      publishStatus: 'draft',
      isPublishedLocked: false,
      canEdit: true,
      canRegister: false,
      isLive: false,
      isUpcoming: false,
      hasEnded: false,
      registrationClosedReason: 'This event is still a draft and not open for registration.'
    };
  }

  if (status === 'scheduled' && !isPublishedLocked) {
    return {
      phase: 'scheduled',
      publishStatus: 'scheduled',
      isPublishedLocked: false,
      canEdit: true,
      canRegister: false,
      isLive: false,
      isUpcoming: false,
      hasEnded: false,
      registrationClosedReason: pubMs && Number.isFinite(pubMs)
        ? `This event is scheduled to publish on ${new Date(pubMs).toLocaleString('en-IN')}.`
        : 'This event is scheduled for future publication.'
    };
  }

  if (status === 'completed' || (endMs !== null && Number.isFinite(endMs) && nowMs >= endMs)) {
    return {
      phase: 'ended',
      publishStatus: 'published',
      isPublishedLocked: true,
      canEdit: false,
      canRegister: false,
      isLive: false,
      isUpcoming: false,
      hasEnded: true,
      registrationClosedReason: 'Registrations are closed because this event has already ended.'
    };
  }

  const withinLiveWindow =
    startMs !== null &&
    Number.isFinite(startMs) &&
    nowMs >= startMs &&
    (endMs === null || !Number.isFinite(endMs) || nowMs < endMs);

  if (withinLiveWindow) {
    return {
      phase: 'live',
      publishStatus: 'published',
      isPublishedLocked: true,
      canEdit: false,
      canRegister: false,
      isLive: true,
      isUpcoming: false,
      hasEnded: false,
      bookingClosesAt: startMs !== null ? new Date(startMs - BOOKING_CUTOFF_MS) : null,
      registrationClosedReason: 'Registrations are closed because this event has already started and is currently live.'
    };
  }

  const bookingCutoffMs =
    startMs !== null && Number.isFinite(startMs) ? startMs - BOOKING_CUTOFF_MS : null;

  if (bookingCutoffMs !== null && nowMs >= bookingCutoffMs && nowMs < startMs) {
    return {
      phase: 'cutoff',
      publishStatus: 'published',
      isPublishedLocked: true,
      canEdit: false,
      canRegister: false,
      isLive: false,
      isUpcoming: true,
      hasEnded: false,
      bookingClosesAt: new Date(bookingCutoffMs),
      registrationClosedReason:
        'Ticket bookings close 6 hours before the scheduled event start time. Booking is now closed.'
    };
  }

  return {
    phase: 'upcoming',
    publishStatus: 'published',
    isPublishedLocked: true,
    canEdit: false,
    canRegister: true,
    isLive: false,
    isUpcoming: true,
    hasEnded: false,
    bookingClosesAt: bookingCutoffMs !== null ? new Date(bookingCutoffMs) : null,
    registrationClosedReason: ''
  };
}

export function isEventLiveNow(event, nowMs = Date.now()) {
  return getEventLifecycle(event, nowMs).isLive;
}

export function hasEventEnded(event, nowMs = Date.now()) {
  return getEventLifecycle(event, nowMs).hasEnded;
}

export function isEventOpenForRegistration(event, nowMs = Date.now()) {
  return getEventLifecycle(event, nowMs).canRegister;
}

export function assertEventOpenForRegistration(event, ApiErrorClass, nowMs = Date.now()) {
  const lifecycle = getEventLifecycle(event, nowMs);
  if (!lifecycle.canRegister) {
    throw new ApiErrorClass(
      400,
      lifecycle.registrationClosedReason || 'Event registration is currently closed.'
    );
  }
  return lifecycle;
}

export const PUBLISHED_EDIT_LOCK_MESSAGE = 'This event has already been published and can no longer be edited.';
