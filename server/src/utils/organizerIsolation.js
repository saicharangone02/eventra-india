import { ROLES } from '../constants/roles.js';
import { ApiError } from '../middleware/errorHandler.js';

export function normalizeOrgName(val = '') {
  return String(val || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function assertOrganizerOwnsEvent(user, event, actionLabel = 'access this event') {
  if (!event) {
    throw new ApiError(404, 'Event not found.');
  }
  if (!user) {
    throw new ApiError(401, 'Authentication required.');
  }
  if (user.role === ROLES.SUPER_ADMIN) {
    return;
  }
  if (user.role !== ROLES.ORGANIZER) {
    throw new ApiError(403, `Only event organisers can ${actionLabel}.`);
  }

  const eventOwnerId = String(event.organizer?._id || event.organizer || '');
  if (!eventOwnerId || eventOwnerId !== String(user._id)) {
    throw new ApiError(
      403,
      `Organisation isolation enforced: you can only ${actionLabel} belonging to your own organisation.`
    );
  }

  const ownerOrg = normalizeOrgName(event.organizer?.organization);
  const actorOrg = normalizeOrgName(user.organization);
  if (ownerOrg && actorOrg && ownerOrg !== actorOrg) {
    throw new ApiError(
      403,
      `Organisation isolation enforced: event belongs to a different organisation (${event.organizer.organization}).`
    );
  }
}

export function enforceOrganizerAssignedVenue(user, mode, incomingVenue = {}) {
  if (!user || user.role !== ROLES.ORGANIZER) {
    return incomingVenue;
  }
  const assigned = user.assignedVenue;
  const hasLockedVenue = Boolean(assigned?.name && String(assigned.name).trim());
  if (!hasLockedVenue) {
    return incomingVenue;
  }

  const lockedName = String(assigned.name).trim();
  const lockedCity = String(assigned.city || '').trim();
  const lockedAddress = String(assigned.address || '').trim();

  const reqName = String(incomingVenue?.name || '').trim();
  const reqCity = String(incomingVenue?.city || '').trim();

  if (reqName && normalizeOrgName(reqName) !== normalizeOrgName(lockedName)) {
    throw new ApiError(
      403,
      `Organisation venue isolation enforced: "${user.organization || user.name}" is authorised strictly for "${lockedName}${lockedCity ? `, ${lockedCity}` : ''}" and cannot select a different venue.`
    );
  }
  if (reqCity && lockedCity && normalizeOrgName(reqCity) !== normalizeOrgName(lockedCity)) {
    throw new ApiError(
      403,
      `Organisation venue isolation enforced: "${user.organization || user.name}" is authorised strictly in "${lockedCity}".`
    );
  }

  return {
    ...(incomingVenue && typeof incomingVenue === 'object' ? incomingVenue : {}),
    name: lockedName,
    city: lockedCity || reqCity || 'India',
    country: incomingVenue?.country || 'India',
    address: String(incomingVenue?.address || lockedAddress || lockedCity || '').trim()
  };
}
