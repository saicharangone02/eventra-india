import crypto from 'crypto';
import mongoose from 'mongoose';
import { StaffAssignment, STAFF_PERMISSIONS } from '../models/StaffAssignment.js';
import { Event } from '../models/Event.js';
import { User } from '../models/User.js';
import { Ticket } from '../models/Ticket.js';
import { Payment } from '../models/Payment.js';
import { Notification } from '../models/Notification.js';
import { AuditLog } from '../models/AuditLog.js';
import { getSingletonConfig } from '../models/PlatformConfig.js';
import { ROLES } from '../constants/roles.js';
import { resolveClientBaseUrl } from '../config/env.js';
import { createTicketCode, signQrPayload, generateQrDataUrl } from '../services/qrService.js';
import { sendGroundStaffWelcomeEmail, sendTicketConfirmationEmail } from '../services/emailService.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { createSafeSearchRegex } from '../utils/security.js';
import { getEffectivePartnerPrivileges } from '../utils/partnerPlans.js';
import { assertOrganizerOwnsEvent } from '../utils/organizerIsolation.js';
import { assertEventOpenForRegistration } from '../utils/eventLifecycle.js';

function sanitizePermissions(rawPermissions) {
  if (!Array.isArray(rawPermissions) || rawPermissions.length === 0) {
    return [...STAFF_PERMISSIONS];
  }
  const filtered = [...new Set(rawPermissions.filter((p) => STAFF_PERMISSIONS.includes(p)))];
  if (!filtered.length) {
    throw new ApiError(400, 'Please assign at least one valid staff permission.');
  }
  return filtered;
}

async function assertStaffEventPermission(user, eventId, requiredPermission = null) {
  const assignment = await StaffAssignment.findOne({ event: eventId, staffUser: user._id });
  if (!assignment || ['revoked', 'inactive'].includes(assignment.status) || assignment.invitationStatus === 'revoked') {
    throw new ApiError(403, 'Your access to this event has not been assigned or has been revoked.');
  }
  if (requiredPermission && !(assignment.permissions || []).includes(requiredPermission)) {
    throw new ApiError(403, `Access denied: you lack the "${requiredPermission}" permission for this event.`);
  }
  return assignment;
}

function createInviteTokenPair() {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
  return { rawToken, tokenHash, expiresAt };
}

export const getOrganizerStaffRoster = asyncHandler(async (req, res) => {
  const isAdmin = req.user.role === ROLES.SUPER_ADMIN;
  const filter = isAdmin ? {} : { organizer: req.user._id };
  if (req.query.eventId) {
    if (!mongoose.Types.ObjectId.isValid(req.query.eventId)) {
      throw new ApiError(400, 'Invalid eventId.');
    }
    if (!isAdmin) {
      const ev = await Event.findById(req.query.eventId).populate('organizer', 'organization organizerId');
      assertOrganizerOwnsEvent(req.user, ev, 'inspect staff roster');
    }
    filter.event = req.query.eventId;
  }

  const staffDirFilter = isAdmin
    ? { role: ROLES.STAFF }
    : { role: ROLES.STAFF, employedBy: req.user._id };

  const [assignments, staffDirectory] = await Promise.all([
    StaffAssignment.find(filter)
      .populate('event', 'title startDate venue mode coverImage')
      .populate('staffUser', 'name email phone title status staffActivated')
      .sort({ createdAt: -1 }),
    User.find(staffDirFilter).select('name email phone title organization employedBy status staffActivated')
  ]);

  res.json({ success: true, assignments, staffDirectory, availablePermissions: STAFF_PERMISSIONS });
});

export const assignOrCreateStaff = asyncHandler(async (req, res) => {
  const {
    eventId,
    existingStaffId,
    name,
    email,
    phone = '',
    staffRole = 'Gate Check-In Officer',
    assignedGate = 'Gate A - Main Entry',
    shiftStart = '08:00',
    shiftEnd = '18:00',
    counterNotes = '',
    permissions,
    sendEmailNow = true
  } = req.body;

  if (!eventId) throw new ApiError(400, 'Please select an event.');
  const event = await Event.findById(eventId).populate('organizer', 'organization organizerId');
  assertOrganizerOwnsEvent(req.user, event, 'assign ground staff');

  const resolvedPermissions = sanitizePermissions(permissions);

  let staffUser = null;
  let isNewAccount = false;
  if (existingStaffId) {
    staffUser = await User.findById(existingStaffId);
    if (!staffUser) throw new ApiError(404, 'Selected staff member not found.');
    if (staffUser.role !== ROLES.STAFF) {
      throw new ApiError(400, 'Selected account is not a Ground Staff user.');
    }
    if (
      req.user.role === ROLES.ORGANIZER &&
      staffUser.employedBy &&
      String(staffUser.employedBy) !== String(req.user._id)
    ) {
      throw new ApiError(403, 'You can only assign ground staff from your own organization roster.');
    }
    if (staffUser.status === 'suspended') {
      staffUser.status = 'active';
      await staffUser.save();
    }
  } else {
    if (!name || !email) {
      throw new ApiError(400, 'Staff name and email are required to create and invite ground staff.');
    }
    const cleanEmail = email.toLowerCase().trim();
    staffUser = await User.findOne({ email: cleanEmail });
    if (staffUser) {
      if (staffUser.role !== ROLES.STAFF) {
        throw new ApiError(409, `Email ${cleanEmail} already belongs to a ${staffUser.role} account.`);
      }
      if (
        req.user.role === ROLES.ORGANIZER &&
        staffUser.employedBy &&
        String(staffUser.employedBy) !== String(req.user._id)
      ) {
        throw new ApiError(403, `Ground staff email ${cleanEmail} is already assigned to another organiser.`);
      }
      const dupAssignment = await StaffAssignment.exists({ event: event._id, staffUser: staffUser._id });
      if (dupAssignment) {
        throw new ApiError(409, `A Ground Staff assignment already exists for ${cleanEmail} on this event.`);
      }
      if (staffUser.status === 'suspended') {
        staffUser.status = 'active';
        await staffUser.save();
      }
    } else {
      isNewAccount = true;
      staffUser = await User.create({
        name: name.trim(),
        email: cleanEmail,
        // Unguessable internal hash placeholder until staff sets their own password via single-use invitation link
        password: crypto.randomBytes(24).toString('hex'),
        phone,
        role: ROLES.STAFF,
        staffActivated: false,
        title: staffRole,
        organization: req.user.organization || 'Event Operations Crew',
        employedBy: req.user._id
      });
    }
  }

  const existingAssignment = await StaffAssignment.findOne({ event: event._id, staffUser: staffUser._id });
  if (!existingAssignment && req.user.role === ROLES.ORGANIZER) {
    const config = await getSingletonConfig();
    const privileges = getEffectivePartnerPrivileges(req.user, config);
    const assignedCount = await StaffAssignment.countDocuments({
      event: event._id,
      status: { $ne: 'revoked' }
    });
    if (assignedCount >= privileges.maxStaffPerEvent) {
      throw new ApiError(
        403,
        `Your ${privileges.planName} package allows up to ${privileges.maxStaffPerEvent} active ground staff per event. Upgrade your plan to add more crew.`
      );
    }
  }

  const clientBaseUrl = resolveClientBaseUrl(req);
  const needsActivation = staffUser.staffActivated === false;
  const invitePair = needsActivation ? createInviteTokenPair() : null;

  if (existingAssignment) {
    existingAssignment.staffRole = staffRole;
    existingAssignment.assignedGate = assignedGate;
    existingAssignment.shiftStart = shiftStart;
    existingAssignment.shiftEnd = shiftEnd;
    existingAssignment.counterNotes = String(counterNotes || '').trim();
    existingAssignment.permissions = resolvedPermissions;
    existingAssignment.status = 'active';
    existingAssignment.revokedAt = undefined;
    existingAssignment.revokedBy = undefined;

    if (invitePair) {
      existingAssignment.invitationStatus = 'pending';
      existingAssignment.inviteTokenHash = invitePair.tokenHash;
      existingAssignment.inviteTokenExpiresAt = invitePair.expiresAt;
      existingAssignment.invitedAt = new Date();
    } else if (existingAssignment.invitationStatus === 'revoked') {
      existingAssignment.invitationStatus = 'accepted';
    }

    let emailDelivery = { sent: false, mode: 'skipped', loginUrl: `${clientBaseUrl}/staff-portal/login` };
    if (sendEmailNow) {
      emailDelivery = await sendGroundStaffWelcomeEmail({
        to: staffUser.email,
        name: staffUser.name,
        employerName: req.user.organization || req.user.name,
        employeeCode: existingAssignment.employeeCode,
        eventTitle: event.title,
        eventDate: event.startDate ? new Date(event.startDate).toLocaleString('en-IN') : '',
        eventVenue: event.venue ? `${event.venue.name || ''}${event.venue.city ? `, ${event.venue.city}` : ''}` : '',
        staffRole,
        assignedGate,
        shiftStart,
        shiftEnd,
        permissions: resolvedPermissions,
        counterNotes: existingAssignment.counterNotes,
        inviteToken: invitePair?.rawToken || '',
        isNewAccount,
        clientBaseUrl
      });
      emailDelivery.loginUrl = `${clientBaseUrl}/staff-portal/login`;
      if (emailDelivery.sent) {
        existingAssignment.lastCredentialsEmailedAt = new Date();
      }
    }
    await existingAssignment.save();

    const populated = await StaffAssignment.findById(existingAssignment._id)
      .populate('event', 'title startDate venue mode coverImage')
      .populate('staffUser', 'name email phone title status staffActivated');
    return res.json({ success: true, assignment: populated, updated: true, emailSent: emailDelivery.sent, emailDelivery });
  }

  const employeeCode = `EMP-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const assignment = await StaffAssignment.create({
    organizer: req.user._id,
    event: event._id,
    staffUser: staffUser._id,
    employeeCode,
    staffRole,
    permissions: resolvedPermissions,
    assignedGate,
    shiftStart,
    shiftEnd,
    counterNotes: String(counterNotes || '').trim(),
    invitationStatus: invitePair ? 'pending' : 'accepted',
    inviteTokenHash: invitePair?.tokenHash || '',
    inviteTokenExpiresAt: invitePair?.expiresAt || undefined,
    invitedAt: invitePair ? new Date() : undefined,
    activatedAt: invitePair ? undefined : new Date()
  });

  await Notification.create({
    user: staffUser._id,
    title: 'Ground Staff Shift Assigned',
    message: `Assigned as ${staffRole} at ${assignedGate} for "${event.title}" (${shiftStart} - ${shiftEnd}).`,
    type: 'event',
    link: '/staff/dashboard'
  });

  let emailDelivery = { sent: false, mode: 'skipped', loginUrl: `${clientBaseUrl}/staff-portal/login` };
  if (sendEmailNow) {
    emailDelivery = await sendGroundStaffWelcomeEmail({
      to: staffUser.email,
      name: staffUser.name,
      employerName: req.user.organization || req.user.name,
      employeeCode,
      eventTitle: event.title,
      eventDate: event.startDate ? new Date(event.startDate).toLocaleString('en-IN') : '',
      eventVenue: event.venue ? `${event.venue.name || ''}${event.venue.city ? `, ${event.venue.city}` : ''}` : '',
      staffRole,
      assignedGate,
      shiftStart,
      shiftEnd,
      permissions: resolvedPermissions,
      counterNotes: String(counterNotes || '').trim(),
      inviteToken: invitePair?.rawToken || '',
      isNewAccount,
      clientBaseUrl
    });
    emailDelivery.loginUrl = `${clientBaseUrl}/staff-portal/login`;
    if (emailDelivery.sent) {
      assignment.lastCredentialsEmailedAt = new Date();
      await assignment.save();
    }
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: invitePair ? 'STAFF_INVITED' : 'STAFF_ASSIGNED',
    targetType: 'StaffAssignment',
    targetId: employeeCode,
    details: `${invitePair ? 'Invited' : 'Assigned'} ${staffUser.name} (${staffRole}) to ${assignedGate} for "${event.title}" [${event._id}]`
  });

  const populated = await StaffAssignment.findById(assignment._id)
    .populate('event', 'title startDate venue mode coverImage')
    .populate('staffUser', 'name email phone title status staffActivated');

  res.status(201).json({ success: true, assignment: populated, emailSent: emailDelivery.sent, emailDelivery });
});

export const sendStaffCredentialsEmail = asyncHandler(async (req, res) => {
  const { resetPassword = false, customMessage = '' } = req.body || {};

  const assignment = await StaffAssignment.findById(req.params.id)
    .populate('event', 'title startDate venue mode coverImage')
    .populate('staffUser');
  if (!assignment || !assignment.staffUser) {
    throw new ApiError(404, 'Staff assignment or staff account not found.');
  }

  const isOrg = String(assignment.organizer) === String(req.user._id);
  if (!isOrg && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'You can only resend invitations to your own assigned ground staff.');
  }
  if (['revoked', 'inactive'].includes(assignment.status)) {
    throw new ApiError(400, 'Cannot invite revoked or inactive staff. Reactivate the assignment first.');
  }

  const staffUser = await User.findById(assignment.staffUser._id).select('+password +refreshTokens');
  if (!staffUser) throw new ApiError(404, 'Ground staff user account not found.');

  let invitePair = null;
  let staffUserDirty = false;
  if (staffUser.status === 'suspended') {
    staffUser.status = 'active';
    staffUserDirty = true;
  }
  if (resetPassword || staffUser.staffActivated === false) {
    invitePair = createInviteTokenPair();
    staffUser.staffActivated = false;
    staffUser.tokenVersion = Number(staffUser.tokenVersion || 0) + 1;
    staffUser.refreshTokens = [];
    staffUserDirty = true;

    assignment.invitationStatus = 'pending';
    assignment.inviteTokenHash = invitePair.tokenHash;
    assignment.inviteTokenExpiresAt = invitePair.expiresAt;
    assignment.invitedAt = new Date();
  }
  if (staffUserDirty) {
    await staffUser.save();
  }

  const clientBaseUrl = resolveClientBaseUrl(req);
  const emailDelivery = await sendGroundStaffWelcomeEmail({
    to: staffUser.email,
    name: staffUser.name,
    employerName: req.user.organization || req.user.name,
    employeeCode: assignment.employeeCode,
    eventTitle: assignment.event?.title || 'Event Operations Desk',
    eventDate: assignment.event?.startDate ? new Date(assignment.event.startDate).toLocaleString('en-IN') : '',
    eventVenue: assignment.event?.venue
      ? `${assignment.event.venue.name || ''}${assignment.event.venue.city ? `, ${assignment.event.venue.city}` : ''}`
      : '',
    staffRole: assignment.staffRole,
    assignedGate: assignment.assignedGate,
    shiftStart: assignment.shiftStart,
    shiftEnd: assignment.shiftEnd,
    permissions: assignment.permissions || STAFF_PERMISSIONS,
    counterNotes: assignment.counterNotes,
    customMessage: String(customMessage || '').trim(),
    inviteToken: invitePair?.rawToken || '',
    isNewAccount: Boolean(invitePair),
    clientBaseUrl
  });

  if (!emailDelivery.sent) {
    throw new ApiError(502, `Could not send invitation email: ${emailDelivery.error || 'SMTP delivery failed'}`);
  }

  assignment.lastCredentialsEmailedAt = new Date();
  await assignment.save();

  await Notification.create({
    user: staffUser._id,
    title: invitePair ? 'Staff Account Activation Link Sent' : 'Ground Staff Portal Link Sent',
    message: `${req.user.organization || req.user.name} sent your Ground Staff ${invitePair ? 'activation invitation' : 'shift access link'} for "${assignment.event?.title || 'your shift'}".`,
    type: 'system',
    link: '/staff/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'STAFF_INVITATION_SENT',
    targetType: 'StaffAssignment',
    targetId: assignment.employeeCode,
    details: `Sent secure ${invitePair ? 'activation invitation' : 'portal link'} to ${staffUser.email} for "${assignment.event?.title || 'Event'}"`
  });

  const populated = await StaffAssignment.findById(assignment._id)
    .populate('event', 'title startDate venue mode coverImage')
    .populate('staffUser', 'name email phone title status staffActivated');

  res.json({
    success: true,
    assignment: populated,
    emailDelivery: {
      sent: emailDelivery.sent,
      mode: emailDelivery.mode,
      recipient: staffUser.email,
      loginUrl: `${clientBaseUrl}/staff-portal/login`
    }
  });
});

export const updateStaffAssignment = asyncHandler(async (req, res) => {
  const assignment = await StaffAssignment.findById(req.params.id).populate('event', 'title');
  if (!assignment) throw new ApiError(404, 'Staff assignment not found.');

  const isOrg = String(assignment.organizer) === String(req.user._id);
  const isSelf = String(assignment.staffUser) === String(req.user._id);
  if (!isOrg && !isSelf && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Unauthorized.');
  }

  const staffUser = await User.findById(assignment.staffUser).select('+refreshTokens');
  if (!staffUser) throw new ApiError(404, 'Staff user not found.');

  if (isSelf && !isOrg && req.user.role !== ROLES.SUPER_ADMIN) {
    if (['active', 'on_break', 'off_duty'].includes(req.body.status) && !['inactive', 'revoked'].includes(assignment.status)) {
      assignment.status = req.body.status;
    } else if (req.body.status !== undefined) {
      throw new ApiError(403, 'You cannot change activation or revocation status yourself.');
    }
  } else {
    const allowed = ['staffRole', 'assignedGate', 'shiftStart', 'shiftEnd', 'counterNotes', 'status'];
    for (const field of allowed) {
      if (req.body[field] !== undefined) {
        assignment[field] = req.body[field];
      }
    }
    if (req.body.permissions !== undefined) {
      assignment.permissions = sanitizePermissions(req.body.permissions);
    }

    if (['inactive', 'revoked'].includes(assignment.status)) {
      if (assignment.status === 'revoked') {
        assignment.invitationStatus = 'revoked';
        assignment.inviteTokenHash = '';
        assignment.revokedAt = new Date();
        assignment.revokedBy = req.user._id;
      }
      staffUser.tokenVersion = Number(staffUser.tokenVersion || 0) + 1;
      staffUser.refreshTokens = [];
      if (req.body.suspendAccount) {
        staffUser.status = 'suspended';
      }
      await staffUser.save();
    } else if (assignment.status === 'active') {
      if (staffUser.status === 'suspended' && req.body.reactivateAccount !== false) {
        staffUser.status = 'active';
        await staffUser.save();
      }
      if (assignment.invitationStatus === 'revoked') {
        assignment.invitationStatus = staffUser.staffActivated ? 'accepted' : 'pending';
      }
      assignment.revokedAt = undefined;
      assignment.revokedBy = undefined;
    }
  }

  await assignment.save();

  if (isOrg || req.user.role === ROLES.SUPER_ADMIN) {
    await AuditLog.create({
      actor: req.user._id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'STAFF_ASSIGNMENT_UPDATED',
      targetType: 'StaffAssignment',
      targetId: assignment.employeeCode,
      details: `Updated ${staffUser.email} on "${assignment.event?.title || 'Event'}" (status: ${assignment.status})`
    });
  }

  const populated = await StaffAssignment.findById(assignment._id)
    .populate('event', 'title startDate venue mode coverImage')
    .populate('staffUser', 'name email phone title status staffActivated');

  res.json({ success: true, assignment: populated });
});

export const revokeStaffAccess = asyncHandler(async (req, res) => {
  const { revokeGlobalAccount = false, reason = 'Access revoked by organiser' } = req.body || {};
  const assignment = await StaffAssignment.findById(req.params.id).populate('event', 'title');
  if (!assignment) throw new ApiError(404, 'Staff assignment not found.');

  const isOrg = String(assignment.organizer) === String(req.user._id);
  if (!isOrg && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'You can only revoke access for your own ground staff.');
  }

  const now = new Date();
  assignment.status = 'revoked';
  assignment.invitationStatus = 'revoked';
  assignment.inviteTokenHash = '';
  assignment.inviteTokenExpiresAt = undefined;
  assignment.revokedAt = now;
  assignment.revokedBy = req.user._id;
  await assignment.save();

  const staffUser = await User.findById(assignment.staffUser).select('+refreshTokens');
  if (staffUser) {
    staffUser.tokenVersion = Number(staffUser.tokenVersion || 0) + 1;
    staffUser.refreshTokens = [];
    const remainingActive = await StaffAssignment.countDocuments({
      staffUser: staffUser._id,
      _id: { $ne: assignment._id },
      status: { $nin: ['revoked', 'inactive'] }
    });
    if (revokeGlobalAccount || remainingActive === 0) {
      staffUser.status = 'suspended';
    }
    await staffUser.save();
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'STAFF_ACCESS_REVOKED',
    targetType: 'StaffAssignment',
    targetId: assignment.employeeCode,
    details: `Revoked ${staffUser?.email || assignment.employeeCode} from "${assignment.event?.title || 'Event'}" (${reason})`
  });

  res.json({ success: true, message: 'Staff access revoked and active sessions invalidated.', assignment });
});

export const removeStaffAssignment = asyncHandler(async (req, res) => {
  const assignment = await StaffAssignment.findById(req.params.id).populate('event', 'title');
  if (!assignment) throw new ApiError(404, 'Staff assignment not found.');

  const isOrg = String(assignment.organizer) === String(req.user._id);
  if (!isOrg && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Unauthorized.');
  }

  const staffUser = await User.findById(assignment.staffUser).select('+refreshTokens');
  await StaffAssignment.deleteOne({ _id: assignment._id });

  if (staffUser) {
    staffUser.tokenVersion = Number(staffUser.tokenVersion || 0) + 1;
    staffUser.refreshTokens = [];
    await staffUser.save();
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'STAFF_REMOVED_FROM_EVENT',
    targetType: 'StaffAssignment',
    targetId: assignment.employeeCode,
    details: `Removed ${staffUser?.email || assignment.employeeCode} from "${assignment.event?.title || 'Event'}"`
  });

  res.json({ success: true, message: 'Staff member removed from event and active session refreshed.' });
});

export const getStaffActivityLogs = asyncHandler(async (req, res) => {
  const isAdmin = req.user.role === ROLES.SUPER_ADMIN;
  const assignFilter = isAdmin ? {} : { organizer: req.user._id };
  if (req.query.eventId) {
    if (!mongoose.Types.ObjectId.isValid(req.query.eventId)) {
      throw new ApiError(400, 'Invalid eventId.');
    }
    if (!isAdmin) {
      const ev = await Event.findById(req.query.eventId).populate('organizer', 'organization organizerId');
      assertOrganizerOwnsEvent(req.user, ev, 'view staff activity logs');
    }
    assignFilter.event = req.query.eventId;
  }

  const assignments = await StaffAssignment.find(assignFilter).select('staffUser employeeCode');
  const staffIds = assignments.map((a) => a.staffUser);
  const empCodes = assignments.map((a) => a.employeeCode);

  const filter = {
    action: {
      $in: [
        'STAFF_INVITED',
        'STAFF_ASSIGNED',
        'STAFF_INVITATION_SENT',
        'STAFF_ACCOUNT_ACTIVATED',
        'STAFF_ASSIGNMENT_UPDATED',
        'STAFF_ACCESS_REVOKED',
        'STAFF_REMOVED_FROM_EVENT',
        'MANUAL_COUNTER_TICKET_ISSUED',
        'CASH_PAYMENT_RECORDED',
        'CASH_PAYMENT_CONFIRMED'
      ]
    },
    ...(isAdmin
      ? {}
      : {
          $or: [
            { actor: req.user._id },
            { actor: { $in: staffIds } },
            { targetId: { $in: empCodes } }
          ]
        })
  };

  if (req.query.staffUserId && mongoose.Types.ObjectId.isValid(req.query.staffUserId)) {
    filter.actor = req.query.staffUserId;
  }

  const logs = await AuditLog.find(filter).sort({ createdAt: -1 }).limit(100);
  res.json({ success: true, logs });
});

export const getMyStaffAssignments = asyncHandler(async (req, res) => {
  const filter =
    req.user.role === ROLES.STAFF
      ? { staffUser: req.user._id, status: { $nin: ['revoked', 'inactive'] } }
      : { organizer: req.user._id };

  const assignments = await StaffAssignment.find(filter)
    .populate('event', 'title startDate endDate venue mode coverImage stats ticketTiers status')
    .populate('organizer', 'name email organization bankDetails')
    .sort({ createdAt: -1 });

  const nowMs = Date.now();
  const activeAssignments = assignments.filter(
    (a) =>
      a.event &&
      !['completed', 'cancelled'].includes(a.event.status) &&
      (!a.event.endDate || new Date(a.event.endDate).getTime() > nowMs)
  );

  res.json({ success: true, assignments: activeAssignments });
});

export const reportGateIncident = asyncHandler(async (req, res) => {
  const { message, severity = 'medium' } = req.body;
  if (!message) throw new ApiError(400, 'Incident message is required.');

  const assignment = await StaffAssignment.findById(req.params.id).populate('event', 'title organizer');
  if (!assignment) throw new ApiError(404, 'Staff assignment not found.');

  const isSelf = String(assignment.staffUser) === String(req.user._id);
  const isOrg = String(assignment.organizer) === String(req.user._id);
  if (!isSelf && !isOrg && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Unauthorized.');
  }
  if (isSelf && ['revoked', 'inactive'].includes(assignment.status)) {
    throw new ApiError(403, 'Your event staff access has been revoked or deactivated.');
  }

  assignment.incidents.unshift({ message: message.trim(), severity, reportedAt: new Date() });
  await assignment.save();

  await Notification.create({
    user: assignment.organizer,
    title: `Gate Alert (${assignment.assignedGate})`,
    message: `${req.user.name} [${severity.toUpperCase()}]: ${message}`,
    type: 'event',
    link: '/organizer/dashboard'
  });

  const io = req.app.get('io');
  io?.to(`event:${assignment.event._id}`).emit('staff:incident', {
    eventId: assignment.event._id,
    gate: assignment.assignedGate,
    reporter: req.user.name,
    severity,
    message
  });

  res.status(201).json({ success: true, assignment });
});

export const counterLookupTickets = asyncHandler(async (req, res) => {
  const { eventId, q = '' } = req.query;
  if (!eventId) throw new ApiError(400, 'Event ID is required for manual counter lookup.');

  const event = await Event.findById(eventId);
  if (!event) throw new ApiError(404, 'Event not found.');

  if (req.user.role === ROLES.STAFF) {
    await assertStaffEventPermission(req.user, event._id, 'view_bookings');
  } else if (req.user.role === ROLES.ORGANIZER && String(event.organizer) !== String(req.user._id)) {
    throw new ApiError(403, 'Not authorized for this event.');
  }

  const query = { event: event._id };
  const rx = createSafeSearchRegex(q);
  if (rx) {
    query.$or = [
      { ticketCode: rx },
      { 'guestDetails.fullName': rx },
      { 'guestDetails.email': rx },
      { 'guestDetails.phone': rx },
      { seats: rx }
    ];
  }

  const tickets = await Ticket.find(query)
    .populate('attendee', 'name email phone organization')
    .populate('payment', 'transactionId paymentMethod paymentStatus cashCollected cashCollectedAt totalAmount')
    .sort({ createdAt: -1 })
    .limit(40);

  res.json({ success: true, tickets });
});

export const issueManualCounterTicket = asyncHandler(async (req, res) => {
  const {
    eventId,
    tierId,
    fullName,
    phone,
    email = '',
    organizationOrRole = '',
    dietaryPreference = 'Veg',
    kitSize = 'L',
    quantity = 1,
    collectionMode = 'cash',
    paymentMethod,
    cashCollected = false,
    counterNotes = '',
    admitNow = true
  } = req.body || {};

  if (!eventId || !fullName || !phone) {
    throw new ApiError(400, 'Event, guest full name, and mobile number are required on the on-location booking form.');
  }

  const event = await Event.findById(eventId).populate('organizer', 'name email organization bankDetails');
  if (!event) throw new ApiError(404, 'Event not found.');
  assertEventOpenForRegistration(event, ApiError);

  const resolvedMethod = String(paymentMethod || collectionMode || 'cash').toLowerCase();
  const isCashPayment = ['cash', 'cash_at_counter', 'cash_counter'].includes(resolvedMethod);
  const isComplimentary = resolvedMethod === 'complimentary_vip';
  const isCounterUpi = resolvedMethod === 'counter_upi' || resolvedMethod === 'upi';

  const organizerId = event.organizer?._id || event.organizer;
  let assignment = null;
  if (req.user.role === ROLES.STAFF) {
    assignment = await assertStaffEventPermission(req.user, event._id, 'on_location_booking');
    if (isCashPayment && !(assignment.permissions || []).includes('cash_collection')) {
      throw new ApiError(403, 'You do not have Cash Collection permission for this event.');
    }
    if (isCashPayment && cashCollected === true && !(assignment.permissions || []).includes('cash_confirmation')) {
      throw new ApiError(403, 'You can create Pending cash bookings, but lack Cash Confirmation permission to mark them Paid.');
    }
  } else if (req.user.role === ROLES.ORGANIZER && String(organizerId) !== String(req.user._id)) {
    throw new ApiError(403, 'Not authorized for this event.');
  }

  const qty = Math.min(4, Math.max(1, Number(quantity) || 1));
  const tier = (event.ticketTiers || []).find((t) => String(t._id) === String(tierId)) || event.ticketTiers?.[0];
  if (!tier) throw new ApiError(400, 'No ticket tier configured for this event.');

  const reserved = await Event.findOneAndUpdate(
    {
      _id: event._id,
      ticketTiers: { $elemMatch: { _id: tier._id, sold: { $lte: tier.capacity - qty } } }
    },
    { $inc: { 'ticketTiers.$.sold': qty } },
    { new: true }
  );
  if (!reserved) {
    throw new ApiError(409, `Insufficient remaining capacity in ${tier.name}.`);
  }

  const unitPrice = isComplimentary ? 0 : tier.price;
  const subtotal = unitPrice * qty;
  const now = new Date();
  const ticketCode = createTicketCode();
  const qrPayload = signQrPayload({
    ticketCode,
    eventId: event._id,
    attendeeId: req.user._id,
    tierName: tier.name
  });

  // Never automatically mark a cash booking as Paid without explicit confirmation!
  const isCashConfirmedPaid = isCashPayment ? (subtotal === 0 ? true : Boolean(cashCollected)) : true;
  const canAdmitNow = Boolean(admitNow && isCashConfirmedPaid);
  if (canAdmitNow && assignment && !(assignment.permissions || []).includes('attendance_management')) {
    throw new ApiError(403, 'Missing Attendance Management permission to auto-check-in guests.');
  }

  const cleanGuest = {
    seat: 'Counter Walk-In',
    fullName: String(fullName).trim(),
    email: String(email || '').trim().toLowerCase(),
    phone: String(phone).trim(),
    ageGroup: '26-35',
    dietaryPreference: ['Veg', 'Non-Veg', 'Jain', 'Vegan', 'None'].includes(dietaryPreference) ? dietaryPreference : 'Veg',
    kitSize: ['XS', 'S', 'M', 'L', 'XL', 'XXL'].includes(kitSize) ? kitSize : 'L',
    accessibilityNeeds: String(counterNotes || 'None').trim() || 'None',
    organizationOrRole: String(organizationOrRole || 'Walk-In Delegate').trim()
  };

  const gateLabel = assignment?.assignedGate || 'Box Office Counter';
  const ticketStatus = !isCashConfirmedPaid ? 'pending_payment' : canAdmitNow ? 'checked_in' : 'confirmed';

  const ticket = await Ticket.create({
    event: event._id,
    attendee: req.user._id,
    bookedByStaff: req.user._id,
    tierId: tier._id,
    tierName: tier.name,
    seats: [],
    guestDetails: Array.from({ length: qty }, () => ({ ...cleanGuest })),
    quantity: qty,
    unitPrice,
    discountAmount: 0,
    totalPaid: subtotal,
    ticketCode,
    qrPayload,
    status: ticketStatus,
    checkedInAt: canAdmitNow ? now : undefined,
    checkedInBy: canAdmitNow ? req.user._id : undefined,
    checkInGate: canAdmitNow ? gateLabel : ''
  });

  if (canAdmitNow && assignment) {
    await StaffAssignment.updateOne({ _id: assignment._id }, { $inc: { checkInsProcessed: 1 } });
  }
  if (canAdmitNow) {
    await Event.updateOne({ _id: event._id }, { $inc: { 'stats.checkIns': 1 } });
  }

  const orgDoc = event.organizer || {};
  const orgBank = orgDoc.bankDetails || {};
  const orgAccountLabel = orgDoc.organization || orgDoc.name || 'Event Organiser';
  const routedAccountTarget = isComplimentary
    ? `Complimentary VIP Counter (${orgAccountLabel})`
    : isCounterUpi
      ? (orgBank.upiId ? `${orgAccountLabel} UPI (${orgBank.upiId})` : `${orgAccountLabel} Direct UPI`)
      : `${orgAccountLabel} Box Office Cash (${gateLabel})`;

  const txnId = `PAY-CTR-${Date.now().toString().slice(-6)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const payment = await Payment.create({
    transactionId: txnId,
    gatewayOrderId: `ctr_${crypto.randomBytes(5).toString('hex')}`,
    gatewayProvider: 'eventra_gateway',
    paymentType: 'ticket_booking',
    event: event._id,
    user: req.user._id,
    staffMember: req.user._id,
    ticket: ticket._id,
    tierName: `${tier.name} (On-Location Counter • No GST)`,
    seats: [],
    attendeeDetails: ticket.guestDetails,
    quantity: qty,
    subtotal,
    discountAmount: 0,
    platformFee: 0,
    platformCommission: 0,
    organizerNetShare: subtotal,
    taxAmount: 0,
    totalAmount: subtotal,
    collectedInto: 'ORGANIZER_DIRECT_ACCOUNT',
    settlementStatus: 'direct_to_organizer',
    payoutReference: isCashConfirmedPaid ? routedAccountTarget : 'Pending Cash Collection',
    payoutReleasedAt: isCashConfirmedPaid ? now : undefined,
    currency: 'INR',
    paymentMethod: isCounterUpi ? 'upi' : 'cash',
    cashCollected: isCashPayment ? isCashConfirmedPaid : false,
    cashCollectedAt: isCashPayment && isCashConfirmedPaid ? now : undefined,
    cashConfirmedBy: isCashPayment && isCashConfirmedPaid ? req.user._id : undefined,
    cardBrand: isCounterUpi ? (orgBank.upiId || 'Counter UPI') : isComplimentary ? 'Complimentary' : 'Cash',
    payerName: cleanGuest.fullName,
    payerEmail: cleanGuest.email || req.user.email,
    paymentStatus: isCashConfirmedPaid ? 'paid' : 'pending',
    paidAt: isCashConfirmedPaid ? now : undefined,
    statusTimeline: [
      {
        stage: isCashConfirmedPaid ? 'cash_confirmed' : 'cash_pending',
        label: isCashConfirmedPaid
          ? 'Payment Confirmed • Direct to Organiser'
          : 'Cash Payment Pending Collection',
        note: isCashConfirmedPaid
          ? `₹${subtotal.toLocaleString('en-IN')} collected & confirmed at ${gateLabel} by ${req.user.name}.`
          : `₹${subtotal.toLocaleString('en-IN')} cash booking created at ${gateLabel}; awaiting cash collection confirmation.`,
        status: isCashConfirmedPaid ? 'completed' : 'in_progress',
        timestamp: now
      }
    ]
  });

  ticket.payment = payment._id;
  await ticket.save();

  if (organizerId && subtotal > 0 && isCashConfirmedPaid) {
    await Notification.create({
      user: organizerId,
      title: `On-Location Cash Collected (${gateLabel})`,
      message: `${qty}x ${tier.name} for ${cleanGuest.fullName} — ₹${subtotal.toLocaleString('en-IN')} confirmed by ${req.user.name}.`,
      type: 'ticket',
      link: '/organizer/dashboard'
    });
  }

  if (cleanGuest.email && isCashConfirmedPaid) {
    sendTicketConfirmationEmail({
      to: cleanGuest.email,
      name: cleanGuest.fullName,
      eventTitle: event.title,
      venueName: event.venue ? `${event.venue.name}, ${event.venue.city}` : gateLabel,
      startDate: event.startDate,
      ticketCode,
      tierName: `${qty}x ${tier.name} (On-Location Pass)`,
      totalPaid: subtotal
    }).catch(() => {});
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: isCashConfirmedPaid ? 'MANUAL_COUNTER_TICKET_ISSUED' : 'CASH_PAYMENT_RECORDED',
    targetType: 'Payment',
    targetId: ticketCode,
    details: `${req.user.name} recorded ${qty}x ${tier.name} (${isCounterUpi ? 'UPI' : 'Cash'} • ${isCashConfirmedPaid ? 'Paid' : 'Pending'}) for ${cleanGuest.fullName} on "${event.title}" [${event._id}]`
  });

  const qrDataUrl = isCashConfirmedPaid ? await generateQrDataUrl(qrPayload) : '';
  res.status(201).json({
    success: true,
    ticket: { ...ticket.toObject(), qrDataUrl },
    payment,
    cashConfirmed: isCashConfirmedPaid,
    billingSummary: {
      gstExcluded: true,
      taxAmount: 0,
      platformFee: 0,
      paymentStatus: payment.paymentStatus,
      collectedInto: 'ORGANIZER_DIRECT_ACCOUNT',
      routedTo: routedAccountTarget
    }
  });
});

export const listEventCashPayments = asyncHandler(async (req, res) => {
  const { eventId, status = 'all' } = req.query;
  if (!eventId) throw new ApiError(400, 'eventId is required.');

  const event = await Event.findById(eventId).select('organizer title');
  if (!event) throw new ApiError(404, 'Event not found.');

  if (req.user.role === ROLES.STAFF) {
    await assertStaffEventPermission(req.user, event._id, 'view_bookings');
  } else if (req.user.role === ROLES.ORGANIZER && String(event.organizer) !== String(req.user._id)) {
    throw new ApiError(403, 'Not authorized for this event.');
  }

  const filter = {
    event: event._id,
    paymentMethod: { $in: ['cash', 'cash_counter'] }
  };
  if (status === 'pending') filter.paymentStatus = 'pending';
  if (status === 'paid') filter.paymentStatus = { $in: ['paid', 'succeeded'] };

  const payments = await Payment.find(filter)
    .populate('ticket', 'ticketCode status quantity tierName guestDetails')
    .populate('staffMember', 'name email')
    .populate('cashConfirmedBy', 'name email')
    .sort({ createdAt: -1 })
    .limit(200);

  res.json({ success: true, eventId: event._id, eventTitle: event.title, payments });
});

export const confirmCashPayment = asyncHandler(async (req, res) => {
  const payment = await Payment.findById(req.params.paymentId).populate('event', 'organizer title startDate venue');
  if (!payment) throw new ApiError(404, 'Cash payment record not found.');

  if (!['cash', 'cash_counter'].includes(payment.paymentMethod)) {
    throw new ApiError(400, 'Only Cash bookings can be confirmed via cash confirmation.');
  }
  if (['paid', 'succeeded'].includes(payment.paymentStatus)) {
    throw new ApiError(400, 'This cash payment has already been confirmed as Paid.');
  }
  if (payment.paymentStatus === 'failed' || payment.paymentStatus === 'refunded') {
    throw new ApiError(400, 'Failed or refunded payments cannot be marked as Paid.');
  }

  const event = payment.event;
  if (!event) throw new ApiError(404, 'Associated event not found.');

  if (req.user.role === ROLES.STAFF) {
    await assertStaffEventPermission(req.user, event._id, 'cash_confirmation');
  } else if (req.user.role === ROLES.ORGANIZER && String(event.organizer) !== String(req.user._id)) {
    throw new ApiError(403, 'Not authorized to confirm cash payments for another organiser event.');
  }

  const now = new Date();
  const updated = await Payment.findOneAndUpdate(
    { _id: payment._id, paymentStatus: 'pending' },
    {
      $set: {
        paymentStatus: 'paid',
        cashCollected: true,
        cashCollectedAt: now,
        cashConfirmedBy: req.user._id,
        paidAt: now,
        payoutReleasedAt: now,
        payoutReference: `Cash Confirmed by ${req.user.name}`
      },
      $push: {
        statusTimeline: {
          stage: 'cash_confirmed',
          label: 'Cash Payment Confirmed (Paid)',
          note: `₹${(payment.totalAmount || 0).toLocaleString('en-IN')} cash received & confirmed by ${req.user.name}.`,
          status: 'completed',
          timestamp: now
        }
      }
    },
    { new: true }
  );

  if (!updated) {
    throw new ApiError(409, 'Cash payment status already updated.');
  }

  let linkedTicket = null;
  if (updated.ticket) {
    linkedTicket = await Ticket.findOneAndUpdate(
      { _id: updated.ticket, status: 'pending_payment' },
      { $set: { status: 'confirmed' } },
      { new: true }
    );
  }

  if (updated.payerEmail && linkedTicket) {
    sendTicketConfirmationEmail({
      to: updated.payerEmail,
      name: updated.payerName || 'Guest',
      eventTitle: event.title,
      venueName: event.venue ? `${event.venue.name || ''}, ${event.venue.city || ''}` : 'Box Office',
      startDate: event.startDate,
      ticketCode: linkedTicket.ticketCode,
      tierName: `${linkedTicket.quantity}x ${linkedTicket.tierName} (Cash Paid)`,
      totalPaid: updated.totalAmount
    }).catch(() => {});
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'CASH_PAYMENT_CONFIRMED',
    targetType: 'Payment',
    targetId: updated.transactionId,
    details: `${req.user.name} confirmed ₹${updated.totalAmount} cash payment for "${event.title}" [${event._id}]`
  });

  const qrDataUrl = linkedTicket?.qrPayload ? await generateQrDataUrl(linkedTicket.qrPayload) : '';
  res.json({
    success: true,
    payment: updated,
    ticket: linkedTicket ? { ...linkedTicket.toObject(), qrDataUrl } : null
  });
});
