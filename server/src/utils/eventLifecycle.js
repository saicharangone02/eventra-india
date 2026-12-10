export function getEventLifecycle(event, nowMs = Date.now()) {
  if (!event) {
    return {
      phase: 'unknown',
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

  if (status === 'cancelled') {
    return {
      phase: 'cancelled',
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
      canRegister: false,
      isLive: false,
      isUpcoming: false,
      hasEnded: false,
      registrationClosedReason: 'This event is still a draft and not open for registration.'
    };
  }

  if (status === 'completed' || (endMs !== null && Number.isFinite(endMs) && nowMs >= endMs)) {
    return {
      phase: 'ended',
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
      canRegister: false,
      isLive: true,
      isUpcoming: false,
      hasEnded: false,
      registrationClosedReason: 'Registrations are closed because this event has already started and is currently live.'
    };
  }

  if (status === 'live') {
    // Event status marked live while startDate is still slightly in the future
    return {
      phase: 'upcoming',
      canRegister: true,
      isLive: false,
      isUpcoming: true,
      hasEnded: false,
      registrationClosedReason: ''
    };
  }

  return {
    phase: 'upcoming',
    canRegister: true,
    isLive: false,
    isUpcoming: true,
    hasEnded: false,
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
