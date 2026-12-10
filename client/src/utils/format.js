export function formatINR(amount = 0) {
  const num = Number(amount) || 0;
  return `₹${num.toLocaleString('en-IN')}`;
}

export function formatMoney(inrAmount = 0) {
  return formatINR(Math.round(Number(inrAmount) || 0));
}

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
      registrationClosedReason: 'Registrations are closed because this event was cancelled.'
    };
  }

  if (status === 'draft') {
    return {
      phase: 'draft',
      canRegister: false,
      isLive: false,
      isUpcoming: false,
      hasEnded: false,
      registrationClosedReason: 'This event is not published for registration yet.'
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
  { label: 'Virtual Symposium Studio', url: '/images/events/medtech-symposium.jpg' }
];
