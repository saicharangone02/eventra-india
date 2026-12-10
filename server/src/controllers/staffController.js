import crypto from 'crypto';
import { StaffAssignment } from '../models/StaffAssignment.js';
import { Event } from '../models/Event.js';
import { User } from '../models/User.js';
import { Ticket } from '../models/Ticket.js';
import { Payment } from '../models/Payment.js';
import { Notification } from '../models/Notification.js';
import { AuditLog } from '../models/AuditLog.js';
import { getSingletonConfig } from '../models/PlatformConfig.js';
import { ROLES } from '../constants/roles.js';
import { createTicketCode, signQrPayload, generateQrDataUrl } from '../services/qrService.js';
import { sendGroundStaffWelcomeEmail, sendTicketConfirmationEmail } from '../services/emailService.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { createSafeSearchRegex, ensureMinLengthPassword } from '../utils/security.js';
import { getEffectivePartnerPrivileges } from '../utils/partnerPlans.js';

export const getOrganizerStaffRoster = asyncHandler(async (req, res) => {
  const filter = req.user.role === ROLES.SUPER_ADMIN ? {} : { organizer: req.user._id };
  if (req.query.eventId) filter.event = req.query.eventId;

  const [assignments, staffDirectory] = await Promise.all([
    StaffAssignment.find(filter)
      .populate('event', 'title startDate venue mode coverImage')
      .populate('staffUser', 'name email phone title status')
      .sort({ createdAt: -1 }),
    User.find({ role: ROLES.STAFF, status: 'active' }).select('name email phone title organization')
  ]);

  res.json({ success: true, assignments, staffDirectory });
});

export const assignOrCreateStaff = asyncHandler(async (req, res) => {
  const {
    eventId,
    existingStaffId,
    name,
    email,
    password = '',
    phone = '',
    staffRole = 'Gate Check-In Officer',
    assignedGate = 'Gate A - Main Entry',
    shiftStart = '08:00',
    shiftEnd = '18:00',
    counterNotes = '',
    sendEmailNow = true
  } = req.body;

  if (!eventId) throw new ApiError(400, 'Please select an event.');
  const event = await Event.findById(eventId);
  if (!event) throw new ApiError(404, 'Event not found.');

  const isOwner = String(event.organizer) === String(req.user._id);
  if (!isOwner && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'You can only assign ground staff to your own events.');
  }

  let staffUser = null;
  let isNewAccount = false;
  if (existingStaffId) {
    staffUser = await User.findById(existingStaffId);
    if (!staffUser) throw new ApiError(404, 'Selected staff member not found.');
  } else {
    if (!name || !email) {
      throw new ApiError(400, 'Employee name and email are required to add new ground staff.');
    }
    const cleanEmail = email.toLowerCase().trim();
    staffUser = await User.findOne({ email: cleanEmail });
    if (staffUser) {
      if (staffUser.role !== ROLES.STAFF) {
        throw new ApiError(409, `Email ${cleanEmail} already belongs to a ${staffUser.role} account.`);
      }
    } else {
      ensureMinLengthPassword(password, ApiError);
      isNewAccount = true;
      staffUser = await User.create({
        name: name.trim(),
        email: cleanEmail,
        password,
        phone,
        role: ROLES.STAFF,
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
    const assignedCount = await StaffAssignment.countDocuments({ event: event._id });
    if (assignedCount >= privileges.maxStaffPerEvent) {
      throw new ApiError(
        403,
        `Your ${privileges.planName} package allows up to ${privileges.maxStaffPerEvent} ground staff per event. Upgrade your plan to add more crew.`
      );
    }
  }
  if (existingAssignment) {
    existingAssignment.staffRole = staffRole;
    existingAssignment.assignedGate = assignedGate;
    existingAssignment.shiftStart = shiftStart;
    existingAssignment.shiftEnd = shiftEnd;
    existingAssignment.counterNotes = String(counterNotes || '').trim();
    existingAssignment.status = 'active';
    let emailDelivery = { sent: false, mode: 'skipped' };
    if (sendEmailNow) {
      emailDelivery = await sendGroundStaffWelcomeEmail({
        to: staffUser.email,
        name: staffUser.name,
        password: isNewAccount ? password : '',
        employerName: req.user.organization || req.user.name,
        employeeCode: existingAssignment.employeeCode,
        eventTitle: event.title,
        staffRole,
        assignedGate,
        shiftStart,
        shiftEnd,
        counterNotes: existingAssignment.counterNotes,
        isNewAccount
      });
      if (emailDelivery.sent) {
        existingAssignment.lastCredentialsEmailedAt = new Date();
      }
    }
    await existingAssignment.save();

    const populated = await StaffAssignment.findById(existingAssignment._id)
      .populate('event', 'title startDate venue mode coverImage')
      .populate('staffUser', 'name email phone title status');
    return res.json({ success: true, assignment: populated, updated: true, emailSent: emailDelivery.sent, emailDelivery });
  }

  const employeeCode = `EMP-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const assignment = await StaffAssignment.create({
    organizer: req.user._id,
    event: event._id,
    staffUser: staffUser._id,
    employeeCode,
    staffRole,
    assignedGate,
    shiftStart,
    shiftEnd,
    counterNotes: String(counterNotes || '').trim()
  });

  await Notification.create({
    user: staffUser._id,
    title: 'Ground Staff Shift Assigned',
    message: `Assigned as ${staffRole} at ${assignedGate} for "${event.title}" (${shiftStart} - ${shiftEnd}).`,
    type: 'event',
    link: '/dashboard'
  });

  let emailDelivery = { sent: false, mode: 'skipped' };
  if (sendEmailNow) {
    emailDelivery = await sendGroundStaffWelcomeEmail({
      to: staffUser.email,
      name: staffUser.name,
      password: isNewAccount ? password : '',
      employerName: req.user.organization || req.user.name,
      employeeCode,
      eventTitle: event.title,
      staffRole,
      assignedGate,
      shiftStart,
      shiftEnd,
      counterNotes: String(counterNotes || '').trim(),
      isNewAccount
    });
    if (emailDelivery.sent) {
      assignment.lastCredentialsEmailedAt = new Date();
      await assignment.save();
    }
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'STAFF_ASSIGNED',
    targetType: 'StaffAssignment',
    targetId: employeeCode,
    details: `Assigned ${staffUser.name} (${staffRole}) to ${assignedGate} for ${event.title}${emailDelivery.sent ? ' & emailed login link' : ''}`
  });

  const populated = await StaffAssignment.findById(assignment._id)
    .populate('event', 'title startDate venue mode coverImage')
    .populate('staffUser', 'name email phone title status');

  res.status(201).json({ success: true, assignment: populated, emailSent: emailDelivery.sent, emailDelivery });
});

export const sendStaffCredentialsEmail = asyncHandler(async (req, res) => {
  const { resetPassword = true, temporaryPassword = '', customMessage = '' } = req.body || {};

  const assignment = await StaffAssignment.findById(req.params.id)
    .populate('event', 'title startDate venue mode coverImage')
    .populate('staffUser');
  if (!assignment || !assignment.staffUser) {
    throw new ApiError(404, 'Staff assignment or staff account not found.');
  }

  const isOrg = String(assignment.organizer) === String(req.user._id);
  if (!isOrg && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'You can only email credentials to your own assigned ground staff.');
  }

  const staffUser = await User.findById(assignment.staffUser._id).select('+password +refreshTokens');
  if (!staffUser) throw new ApiError(404, 'Ground staff user account not found.');

  let passwordToSend = '';
  let generatedTemporaryPassword = '';
  if (resetPassword) {
    if (temporaryPassword) {
      ensureMinLengthPassword(temporaryPassword, ApiError);
      passwordToSend = String(temporaryPassword);
    } else {
      passwordToSend = String(crypto.randomInt(100000, 1000000));
      generatedTemporaryPassword = passwordToSend;
    }
    staffUser.password = passwordToSend;
    staffUser.refreshTokens = [];
    await staffUser.save();
  }

  const emailDelivery = await sendGroundStaffWelcomeEmail({
    to: staffUser.email,
    name: staffUser.name,
    password: passwordToSend,
    employerName: req.user.organization || req.user.name,
    employeeCode: assignment.employeeCode,
    eventTitle: assignment.event?.title || 'Event Operations Desk',
    staffRole: assignment.staffRole,
    assignedGate: assignment.assignedGate,
    shiftStart: assignment.shiftStart,
    shiftEnd: assignment.shiftEnd,
    counterNotes: assignment.counterNotes,
    customMessage: String(customMessage || '').trim(),
    isNewAccount: Boolean(passwordToSend)
  });

  if (!emailDelivery.sent) {
    throw new ApiError(502, `Could not send credentials email: ${emailDelivery.error || 'SMTP delivery failed'}`);
  }

  assignment.lastCredentialsEmailedAt = new Date();
  await assignment.save();

  await Notification.create({
    user: staffUser._id,
    title: 'Ground Staff Login Details Sent',
    message: `${req.user.organization || req.user.name} sent your Eventra login credentials & portal link for "${assignment.event?.title || 'your shift'}".`,
    type: 'system',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'STAFF_CREDENTIALS_EMAILED',
    targetType: 'StaffAssignment',
    targetId: assignment.employeeCode,
    details: `Emailed ${passwordToSend ? 'fresh credentials & login link' : 'shift & login link'} to ${staffUser.email} via ${emailDelivery.mode}`
  });

  const populated = await StaffAssignment.findById(assignment._id)
    .populate('event', 'title startDate venue mode coverImage')
    .populate('staffUser', 'name email phone title status');

  res.json({
    success: true,
    assignment: populated,
    emailDelivery: {
      sent: emailDelivery.sent,
      mode: emailDelivery.mode,
      recipient: staffUser.email
    },
    ...(generatedTemporaryPassword ? { generatedTemporaryPassword } : {})
  });
});

export const updateStaffAssignment = asyncHandler(async (req, res) => {
  const assignment = await StaffAssignment.findById(req.params.id);
  if (!assignment) throw new ApiError(404, 'Staff assignment not found.');

  const isOrg = String(assignment.organizer) === String(req.user._id);
  const isSelf = String(assignment.staffUser) === String(req.user._id);
  if (!isOrg && !isSelf && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Unauthorized.');
  }

  const allowed = isSelf && !isOrg && req.user.role !== ROLES.SUPER_ADMIN
    ? ['status']
    : ['staffRole', 'assignedGate', 'shiftStart', 'shiftEnd', 'status'];

  for (const field of allowed) {
    if (req.body[field] !== undefined) {
      assignment[field] = req.body[field];
    }
  }
  await assignment.save();

  res.json({ success: true, assignment });
});

export const removeStaffAssignment = asyncHandler(async (req, res) => {
  const assignment = await StaffAssignment.findById(req.params.id);
  if (!assignment) throw new ApiError(404, 'Staff assignment not found.');

  const isOrg = String(assignment.organizer) === String(req.user._id);
  if (!isOrg && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Unauthorized.');
  }

  await StaffAssignment.deleteOne({ _id: assignment._id });
  res.json({ success: true, message: 'Staff assignment removed.' });
});

export const getMyStaffAssignments = asyncHandler(async (req, res) => {
  const filter = req.user.role === ROLES.STAFF ? { staffUser: req.user._id } : {};
  const assignments = await StaffAssignment.find(filter)
    .populate('event', 'title startDate endDate venue mode coverImage stats ticketTiers')
    .populate('organizer', 'name email organization bankDetails')
    .sort({ createdAt: -1 });

  res.json({ success: true, assignments });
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

  assignment.incidents.unshift({ message: message.trim(), severity, reportedAt: new Date() });
  await assignment.save();

  await Notification.create({
    user: assignment.organizer,
    title: `Gate Alert (${assignment.assignedGate})`,
    message: `${req.user.name} [${severity.toUpperCase()}]: ${message}`,
    type: 'event',
    link: '/dashboard'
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
    const assigned = await StaffAssignment.findOne({ event: event._id, staffUser: req.user._id });
    if (!assigned) throw new ApiError(403, 'You are not assigned to this event counter.');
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
    collectionMode = 'cash_at_counter',
    counterNotes = '',
    admitNow = true
  } = req.body || {};

  if (!eventId || !fullName || !phone) {
    throw new ApiError(400, 'Event, guest full name, and mobile number are required on the manual counter form.');
  }

  const event = await Event.findById(eventId).populate('organizer', 'name email organization bankDetails');
  if (!event) throw new ApiError(404, 'Event not found.');
  if (['cancelled', 'completed'].includes(event.status) || (event.endDate && new Date(event.endDate) <= new Date())) {
    throw new ApiError(400, 'Event has ended or is cancelled. Counter issuance is closed.');
  }

  const organizerId = event.organizer?._id || event.organizer;
  let assignment = null;
  if (req.user.role === ROLES.STAFF) {
    assignment = await StaffAssignment.findOne({ event: event._id, staffUser: req.user._id });
    if (!assignment) throw new ApiError(403, 'You are not assigned to this event counter.');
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

  const unitPrice = collectionMode === 'complimentary_vip' ? 0 : tier.price;
  const subtotal = unitPrice * qty;
  const now = new Date();
  const ticketCode = createTicketCode();
  const qrPayload = signQrPayload({
    ticketCode,
    eventId: event._id,
    attendeeId: req.user._id,
    tierName: tier.name
  });

  const cleanGuest = {
    seat: 'Counter Walk-In',
    fullName: String(fullName).trim(),
    email: String(email || '').trim().toLowerCase(),
    phone: String(phone).trim(),
    ageGroup: '26-35',
    dietaryPreference: ['Veg', 'Non-Veg', 'Jain', 'Vegan', 'None'].includes(dietaryPreference) ? dietaryPreference : 'Veg',
    kitSize: ['XS', 'S', 'M', 'L', 'XL', 'XXL'].includes(kitSize) ? kitSize : 'L',
    accessibilityNeeds: String(counterNotes || 'None').trim() || 'None',
    organizationOrRole: String(organizationOrRole || 'Walk-In Counter Delegate').trim()
  };

  const gateLabel = assignment?.assignedGate || 'Box Office Counter';
  const ticket = await Ticket.create({
    event: event._id,
    attendee: req.user._id,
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
    status: admitNow ? 'checked_in' : 'confirmed',
    checkedInAt: admitNow ? now : undefined,
    checkedInBy: admitNow ? req.user._id : undefined,
    checkedInGate: admitNow ? gateLabel : ''
  });

  if (admitNow && assignment) {
    await StaffAssignment.updateOne({ _id: assignment._id }, { $inc: { checkInsProcessed: 1 } });
  }
  if (admitNow) {
    await Event.updateOne({ _id: event._id }, { $inc: { 'stats.checkIns': 1 } });
  }

  const orgDoc = event.organizer || {};
  const orgBank = orgDoc.bankDetails || {};
  const orgAccountLabel = orgDoc.organization || orgDoc.name || 'Event Organizer';
  const routedAccountTarget =
    collectionMode === 'complimentary_vip'
      ? `Complimentary VIP Counter (${orgAccountLabel})`
      : collectionMode === 'counter_upi'
        ? (orgBank.upiId ? `${orgAccountLabel} UPI (${orgBank.upiId})` : `${orgAccountLabel} Direct UPI`)
        : `${orgAccountLabel}${orgBank.bankName ? ` (${orgBank.bankName}${orgBank.accountNumberMasked ? ` • ${orgBank.accountNumberMasked}` : ''})` : ' Box Office Cash'}`;

  const txnId = `PAY-CTR-${Date.now().toString().slice(-6)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const payment = await Payment.create({
    transactionId: txnId,
    gatewayOrderId: `ctr_${crypto.randomBytes(5).toString('hex')}`,
    gatewayProvider: 'eventra_gateway',
    paymentType: 'ticket_booking',
    event: event._id,
    user: req.user._id,
    ticket: ticket._id,
    tierName: `${tier.name} (Manual Counter • No GST)`,
    seats: [],
    attendeeDetails: ticket.guestDetails,
    quantity: qty,
    subtotal,
    discountAmount: 0,
    platformFee: 0,
    platformCommission: 0,
    organizerNetShare: subtotal,
    taxAmount: 0, // GST excluded for manual on-site counter bookings
    totalAmount: subtotal,
    collectedInto: 'ORGANIZER_DIRECT_ACCOUNT',
    settlementStatus: 'direct_to_organizer',
    payoutReference: routedAccountTarget,
    payoutReleasedAt: now,
    currency: 'INR',
    paymentMethod: collectionMode === 'counter_upi' ? 'upi' : 'cash_counter',
    cardBrand:
      collectionMode === 'counter_upi'
        ? (orgBank.upiId || 'Organizer Direct UPI')
        : collectionMode === 'complimentary_vip'
          ? 'Complimentary'
          : 'Box Office Cash',
    payerName: cleanGuest.fullName,
    payerEmail: cleanGuest.email || req.user.email,
    paymentStatus: 'succeeded',
    paidAt: now,
    statusTimeline: [
      {
        stage: 'direct_organizer_settlement',
        label: 'GST Excluded • Direct to Organizer Account',
        note: `₹${subtotal.toLocaleString('en-IN')} collected at ${gateLabel} (0% GST, ₹0 platform fee) routed directly to ${routedAccountTarget}.`,
        status: 'completed',
        timestamp: now
      }
    ]
  });

  ticket.payment = payment._id;
  await ticket.save();

  if (organizerId && subtotal > 0) {
    await Notification.create({
      user: organizerId,
      title: `Counter Booking Credited Directly (${gateLabel})`,
      message: `${qty}x ${tier.name} for ${cleanGuest.fullName} collected ₹${subtotal.toLocaleString('en-IN')} (GST excluded) directly to ${routedAccountTarget}.`,
      type: 'ticket',
      link: '/dashboard'
    });
  }

  if (cleanGuest.email) {
    sendTicketConfirmationEmail({
      to: cleanGuest.email,
      name: cleanGuest.fullName,
      eventTitle: event.title,
      venueName: event.venue ? `${event.venue.name}, ${event.venue.city}` : gateLabel,
      startDate: event.startDate,
      ticketCode,
      tierName: `${qty}x ${tier.name} (Counter Pass • GST Excluded)`,
      totalPaid: subtotal
    }).catch(() => {});
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'MANUAL_COUNTER_TICKET_ISSUED',
    targetType: 'Ticket',
    targetId: ticketCode,
    details: `${req.user.name} issued ${qty}x ${tier.name} at ${gateLabel} for ${cleanGuest.fullName} (${collectionMode}, GST excluded, ₹${subtotal} -> ${routedAccountTarget})`
  });

  const qrDataUrl = await generateQrDataUrl(qrPayload);
  res.status(201).json({
    success: true,
    ticket: { ...ticket.toObject(), qrDataUrl },
    payment,
    billingSummary: {
      gstExcluded: true,
      taxAmount: 0,
      platformFee: 0,
      collectedInto: 'ORGANIZER_DIRECT_ACCOUNT',
      routedTo: routedAccountTarget
    }
  });
});
