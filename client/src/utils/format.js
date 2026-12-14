export function formatINR(amount = 0) {
  const num = Number(amount) || 0;
  return `₹${num.toLocaleString('en-IN')}`;
}

export function formatINRPaise(paise = 0) {
  const inr = (Number(paise) || 0) / 100;
  return `₹${inr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatMoney(inrAmount = 0) {
  return formatINR(Math.round(Number(inrAmount) || 0));
}

export const PUBLISHED_EDIT_LOCK_MESSAGE = 'This event has already been published and can no longer be edited.';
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

export function toDateTimeLocalValue(dateLike) {
  if (!dateLike) return '';
  const d = new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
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
      registrationClosedReason: 'Registrations are closed because this event was cancelled.'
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
      registrationClosedReason: 'This event is a draft and not published yet.'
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
        ? `Scheduled to publish on ${new Date(pubMs).toLocaleString('en-IN')}.`
        : 'This event is scheduled and not published yet.'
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

  const bookingClosesAt =
    startMs !== null && Number.isFinite(startMs)
      ? new Date(startMs - BOOKING_CUTOFF_MS).toISOString()
      : null;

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
      bookingClosesAt,
      registrationClosedReason: 'Registrations are closed because this event has already started and is currently live.'
    };
  }

  const withinCutoffWindow =
    startMs !== null &&
    Number.isFinite(startMs) &&
    nowMs >= startMs - BOOKING_CUTOFF_MS &&
    nowMs < startMs;

  if (withinCutoffWindow) {
    return {
      phase: 'cutoff',
      publishStatus: 'published',
      isPublishedLocked: true,
      canEdit: false,
      canRegister: false,
      isLive: false,
      isUpcoming: true,
      hasEnded: false,
      bookingClosesAt,
      registrationClosedReason: `Ticket bookings closed ${BOOKING_CUTOFF_HOURS} hours before the scheduled event start time.`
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
    bookingClosesAt,
    registrationClosedReason: ''
  };
}

export function isEventLiveNow(event, nowMs = Date.now()) {
  return getEventLifecycle(event, nowMs).isLive;
}

export function getProposalWindowStatus(rfp, nowMs = Date.now()) {
  const opensMs = rfp?.proposalOpensAt ? new Date(rfp.proposalOpensAt).getTime() : null;
  const closeMs = rfp?.proposalDeadline ? new Date(rfp.proposalDeadline).getTime() : null;
  const ev = rfp?.event;
  const evEndMs = ev?.endDate ? new Date(ev.endDate).getTime() : null;

  if (ev && (ev.status === 'completed' || ev.status === 'cancelled' || (evEndMs !== null && Number.isFinite(evEndMs) && nowMs >= evEndMs))) {
    return {
      state: 'event_ended',
      isOpen: false,
      badgeColor: 'rose',
      badgeLabel: 'Event Ended',
      message: 'This event has already ended.'
    };
  }

  if (opensMs !== null && Number.isFinite(opensMs) && nowMs < opensMs) {
    return {
      state: 'upcoming',
      isOpen: false,
      badgeColor: 'amber',
      badgeLabel: `Opens ${new Date(opensMs).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`,
      message: `Proposal window is not open yet. Dedicated window opens on ${new Date(opensMs).toLocaleString('en-IN')}.`
    };
  }

  if (closeMs !== null && Number.isFinite(closeMs) && nowMs > closeMs) {
    return {
      state: 'closed',
      isOpen: false,
      badgeColor: 'rose',
      badgeLabel: 'Proposal Window Closed',
      message: `Dedicated proposal window closed on ${new Date(closeMs).toLocaleString('en-IN')}. Proposals can no longer be sent or accepted.`
    };
  }

  return {
    state: 'open',
    isOpen: true,
    badgeColor: 'emerald',
    badgeLabel:
      closeMs !== null && Number.isFinite(closeMs)
        ? `Open Until ${new Date(closeMs).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`
        : 'Proposal Window Open',
    message: ''
  };
}

export const MAX_UPLOAD_BYTES = 1024 * 1024; // 1 MB

export function readValidatedUploadFile(file, { allowPdf = true } = {}) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('No file selected.'));
      return;
    }
    const allowed = allowPdf
      ? ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf']
      : ['image/jpeg', 'image/jpg', 'image/png'];
    const normalizedType = String(file.type || '').toLowerCase();
    const ext = (file.name || '').split('.').pop()?.toLowerCase();
    const validExt = allowPdf ? ['jpg', 'jpeg', 'png', 'pdf'].includes(ext) : ['jpg', 'jpeg', 'png'].includes(ext);

    if ((!normalizedType && !validExt) || (normalizedType && !allowed.includes(normalizedType))) {
      reject(new Error(allowPdf ? 'Only JPEG, PNG, and PDF files are allowed.' : 'Only JPEG and PNG images are allowed.'));
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      reject(new Error(`File "${file.name}" exceeds the 1 MB upload limit.`));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      resolve({
        fileName: file.name,
        mimeType: normalizedType === 'image/jpg' ? 'image/jpeg' : normalizedType || (ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : 'image/jpeg'),
        fileContentBase64: String(reader.result || '')
      });
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export const EVENT_IMAGE_PRESETS = [
  { label: 'Bengaluru Tech Conference', url: '/images/events/ai-summit-bengaluru.jpg' },
  { label: 'Mumbai Live Concert', url: '/images/events/mumbai-concert.jpg' },
  { label: 'Bengaluru Design Exhibition', url: '/images/events/design-week-bengaluru.jpg' },
  { label: 'New Delhi Convention Hall', url: '/images/events/founders-conclave-delhi.jpg' },
  { label: 'Hyderabad Cinema Premiere', url: '/images/events/cinema-premiere-hyderabad.jpg' },
  { label: 'Hyderabad Convention Symposium', url: '/images/events/medtech-symposium.jpg' }
];
