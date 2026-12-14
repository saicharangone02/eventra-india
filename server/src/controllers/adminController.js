import crypto from 'crypto';
import { User } from '../models/User.js';
import { Event } from '../models/Event.js';
import { Ticket } from '../models/Ticket.js';
import { Payment } from '../models/Payment.js';
import { AuditLog } from '../models/AuditLog.js';
import { ContactInquiry } from '../models/ContactInquiry.js';
import { VendorTask } from '../models/VendorTask.js';
import { StaffAssignment } from '../models/StaffAssignment.js';
import { Notification } from '../models/Notification.js';
import { getSingletonConfig } from '../models/PlatformConfig.js';
import { ALL_ROLES, ROLES } from '../constants/roles.js';
import { getAIEngineStatus } from '../services/aiService.js';
import { sendKycDecisionEmail, sendGroundStaffWelcomeEmail } from '../services/emailService.js';
import { closeEndedEventPolls } from './interactionController.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { createSafeSearchRegex, ensureMinLengthPassword } from '../utils/security.js';
import { buildPartnerPlanSubdoc, findPlanForRole } from '../utils/partnerPlans.js';
import { ensureVendorPaymentProfile, recordVendorTaskSettlementInLedger } from '../services/vendorFinanceService.js';

export const getPlatformOverview = asyncHandler(async (_req, res) => {
  const [usersCount, eventsCount, pendingEventsCount, pendingKycCount, openInquiriesCount, tickets, vendorTasks, auditLogs, usersByRole, config] =
    await Promise.all([
      User.countDocuments(),
      Event.countDocuments(),
      Event.countDocuments({ moderationStatus: 'pending_review' }),
      User.countDocuments({
        verificationStatus: 'pending_review',
        $or: [{ role: { $ne: ROLES.ORGANIZER } }, { 'partnerPlan.status': { $ne: 'pending_payment' } }],
        'kycDocuments.1': { $exists: true }
      }),
      ContactInquiry.countDocuments({ status: { $ne: 'resolved' } }),
      Ticket.find({ status: { $ne: 'cancelled' } }),
      VendorTask.find(),
      AuditLog.find().sort({ createdAt: -1 }).limit(30),
      User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]),
      getSingletonConfig()
    ]);

  const roleMap = Object.fromEntries(usersByRole.map((r) => [r._id, r.count]));
  const grossRevenue = tickets.reduce((s, t) => s + t.totalPaid, 0);
  const sponsorshipPipeline = vendorTasks.reduce((s, v) => s + (v.sponsorshipValue || 0), 0);

  res.json({
    success: true,
    overview: {
      usersCount,
      organizersCount: roleMap[ROLES.ORGANIZER] || 0,
      vendorsCount: roleMap[ROLES.VENDOR] || 0,
      staffCount: roleMap[ROLES.STAFF] || 0,
      attendeesCount: roleMap[ROLES.ATTENDEE] || 0,
      eventsCount,
      pendingEventsCount,
      pendingKycCount,
      openInquiriesCount,
      ticketsIssued: tickets.reduce((s, t) => s + t.quantity, 0),
      grossRevenue,
      sponsorshipPipeline,
      aiEngine: getAIEngineStatus(),
      usersByRole
    },
    config,
    auditLogs
  });
});

export const listUsers = asyncHandler(async (req, res) => {
  const { role, status, verificationStatus, search } = req.query;
  const filter = {};
  if (role && role !== 'all') {
    filter.role = role;
  } else {
    // Ground Staff are managed & assigned from Organizer Studio, not Platform Admin
    filter.role = { $ne: ROLES.STAFF };
  }
  if (status && status !== 'all') filter.status = status;
  if (verificationStatus && verificationStatus !== 'all') {
    if (verificationStatus === 'pending_review') {
      filter.$or = [
        { verificationStatus: 'pending_review' },
        { 'kycUpdateRequest.requested': true },
        { 'kycUpdateRequest.submittedAt': { $exists: true, $ne: null } }
      ];
    } else {
      filter.verificationStatus = verificationStatus;
    }
  }
  const regex = createSafeSearchRegex(search);
  if (regex) {
    const searchOr = [{ name: regex }, { email: regex }, { organization: regex }];
    if (filter.$or) {
      filter.$and = [{ $or: filter.$or }, { $or: searchOr }];
      delete filter.$or;
    } else {
      filter.$or = searchOr;
    }
  }

  const [users, eventCounts, vendorCounts, ticketCounts, staffCounts] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }),
    Event.aggregate([{ $group: { _id: '$organizer', count: { $sum: 1 } } }]),
    VendorTask.aggregate([{ $group: { _id: '$vendor', count: { $sum: 1 } } }]),
    Ticket.aggregate([
      { $match: { status: { $ne: 'cancelled' } } },
      { $group: { _id: '$attendee', count: { $sum: '$quantity' }, spend: { $sum: '$totalPaid' } } }
    ]),
    StaffAssignment.aggregate([{ $group: { _id: '$staffUser', count: { $sum: 1 } } }])
  ]);

  const evMap = new Map(eventCounts.map((e) => [String(e._id), e.count]));
  const vnMap = new Map(vendorCounts.map((v) => [String(v._id), v.count]));
  const tkMap = new Map(ticketCounts.map((t) => [String(t._id), { count: t.count, spend: t.spend }]));
  const stMap = new Map(staffCounts.map((s) => [String(s._id), s.count]));

  const enriched = users.map((u) => {
    const safe = u.toSafeJSON();
    const id = String(u._id);
    safe.metrics = {
      eventsCreated: evMap.get(id) || 0,
      vendorContracts: vnMap.get(id) || 0,
      ticketsPurchased: tkMap.get(id)?.count || 0,
      totalSpent: tkMap.get(id)?.spend || 0,
      staffShifts: stMap.get(id) || 0
    };
    return safe;
  });

  res.json({ success: true, users: enriched });
});

export const createUserByAdmin = asyncHandler(async (req, res) => {
  const {
    name,
    email,
    password,
    role = ROLES.ORGANIZER,
    organization = '',
    title = '',
    phone = '',
    eventId = '',
    staffRole = 'Gate Check-In Officer',
    assignedGate = 'Gate A - Main Entry',
    shiftStart = '08:00',
    shiftEnd = '18:00',
    counterNotes = ''
  } = req.body;
  if (!name || !email) throw new ApiError(400, 'Name and email are required.');
  ensureMinLengthPassword(password, ApiError);
  if (!ALL_ROLES.includes(role)) throw new ApiError(400, 'Invalid role specified.');

  const cleanEmail = email.toLowerCase().trim();
  const exists = await User.findOne({ email: cleanEmail });
  if (exists) throw new ApiError(409, 'An account with this email already exists.');

  const isPartner = role === ROLES.ORGANIZER || role === ROLES.VENDOR;
  const user = await User.create({
    name: name.trim(),
    email: cleanEmail,
    password,
    role,
    organization: organization || (role === ROLES.STAFF ? 'Eventra Ground Operations' : ''),
    title: title || (role === ROLES.STAFF ? staffRole : ''),
    phone,
    employedBy: role === ROLES.STAFF ? req.user._id : undefined,
    verificationStatus: isPartner ? 'approved' : 'not_required',
    kycReviewedAt: isPartner ? new Date() : undefined,
    kycReviewedBy: isPartner ? req.user._id : undefined
  });

  let createdAssignment = null;
  if (role === ROLES.STAFF) {
    let targetEvent = null;
    if (eventId) {
      targetEvent = await Event.findById(eventId);
    }
    const employeeCode = `EMP-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    if (targetEvent) {
      createdAssignment = await StaffAssignment.create({
        organizer: req.user._id,
        event: targetEvent._id,
        staffUser: user._id,
        employeeCode,
        staffRole,
        assignedGate,
        shiftStart,
        shiftEnd,
        counterNotes: String(counterNotes || '').trim()
      });
    }

    await Notification.create({
      user: user._id,
      title: 'Ground Staff Workspace Created',
      message: targetEvent
        ? `Your Ground Staff account (${employeeCode}) is ready for "${targetEvent.title}" at ${assignedGate}.`
        : `Your Ground Staff account is active. Open your workspace to view assigned gates.`,
      type: 'event',
      link: '/dashboard'
    });

    sendGroundStaffWelcomeEmail({
      to: user.email,
      name: user.name,
      password,
      employerName: req.user.organization || req.user.name || 'Super Admin',
      employeeCode,
      eventTitle: targetEvent?.title || 'Eventra Gate Operations (Awaiting Event Counter Assignment)',
      staffRole,
      assignedGate,
      shiftStart,
      shiftEnd,
      counterNotes: String(counterNotes || '').trim(),
      isNewAccount: true
    }).catch(() => {});
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'ADMIN_USER_PROVISIONED',
    targetType: 'User',
    targetId: user._id.toString(),
    details: `Provisioned ${user.email} as ${role}`
  });

  res.status(201).json({ success: true, user: user.toSafeJSON(), assignment: createdAssignment });
});

export const updateUserRoleOrStatus = asyncHandler(async (req, res) => {
  const { role, status } = req.body;
  const target = await User.findById(req.params.id);
  if (!target) throw new ApiError(404, 'User not found.');

  if (String(target._id) === String(req.user._id) && status === 'suspended') {
    throw new ApiError(400, 'You cannot suspend your own Super Admin account.');
  }

  const changes = [];
  if (role && ALL_ROLES.includes(role) && role !== target.role) {
    if (role === ROLES.STAFF) {
      throw new ApiError(400, 'Ground staff are hired and assigned strictly through an Organizer studio.');
    }
    changes.push(`role: ${target.role} -> ${role}`);
    target.role = role;
  }
  if (status && ['active', 'suspended'].includes(status) && status !== target.status) {
    changes.push(`status: ${target.status} -> ${status}`);
    target.status = status;
  }

  await target.save();

  if (decision === 'approved' && target.role === ROLES.VENDOR) {
    const profile = await ensureVendorPaymentProfile(target._id);
    if (target.bankDetails?.ifscCode && (target.bankDetails?.accountNumberMasked || target.bankDetails?.upiId)) {
      profile.bankVerificationStatus = 'verified';
      profile.bankVerifiedAt = new Date();
      profile.bankVerifiedBy = req.user._id;
      await profile.save();
    }
  }

  if (changes.length) {
    await AuditLog.create({
      actor: req.user._id,
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: 'USER_RBAC_UPDATED',
      targetType: 'User',
      targetId: target._id.toString(),
      details: `${target.email} (${changes.join(', ')})`
    });
  }

  res.json({ success: true, user: target.toSafeJSON() });
});

export const verifyUserKyc = asyncHandler(async (req, res) => {
  const { decision, reason = '' } = req.body;
  if (!['approved', 'rejected'].includes(decision)) {
    throw new ApiError(400, 'Decision must be either "approved" or "rejected".');
  }

  const target = await User.findById(req.params.id);
  if (!target) throw new ApiError(404, 'User account not found.');

  if (
    decision === 'approved' &&
    target.role === ROLES.ORGANIZER &&
    target.partnerPlan?.status === 'pending_payment'
  ) {
    throw new ApiError(
      400,
      `Partner must complete subscription payment for "${target.partnerPlan.planName || 'selected package'}" before entering KYC approval.`
    );
  }
  if (
    decision === 'approved' &&
    [ROLES.ORGANIZER, ROLES.VENDOR].includes(target.role) &&
    (!Array.isArray(target.kycDocuments) || target.kycDocuments.length < 2)
  ) {
    throw new ApiError(400, 'Partner must upload at least 2 valid KYC documents before approval.');
  }

  target.verificationStatus = decision;
  target.kycReviewedAt = new Date();
  target.kycReviewedBy = req.user._id;
  target.kycRejectionReason = decision === 'rejected' ? (reason || 'Submitted KYC documents did not pass compliance checks.') : '';
  if (decision === 'approved') {
    if (Array.isArray(target.kycDocuments)) {
      target.kycDocuments = target.kycDocuments.map((d) => ({ ...d.toObject(), verified: true }));
    }
    target.kycUpdateRequest = {
      requested: false,
      requestedDocs: [],
      reason: '',
      submittedAt: undefined
    };
  }
  await target.save();

  if (decision === 'approved' && target.role === ROLES.VENDOR) {
    const profile = await ensureVendorPaymentProfile(target._id);
    if (target.bankDetails?.ifscCode && (target.bankDetails?.accountNumberMasked || target.bankDetails?.upiId)) {
      profile.bankVerificationStatus = 'verified';
      profile.bankVerifiedAt = new Date();
      profile.bankVerifiedBy = req.user._id;
      await profile.save();
    }
  }

  sendKycDecisionEmail({
    to: target.email,
    name: target.name,
    organization: target.organization,
    decision,
    reason: target.kycRejectionReason
  }).catch(() => {});

  await Notification.create({
    user: target._id,
    title: decision === 'approved' ? 'Partner KYC Verification Approved' : 'Partner KYC Verification Rejected',
    message:
      decision === 'approved'
        ? 'Your business KYC documents have been approved by Super Admin. Your workspace dashboard is now unlocked.'
        : `Your KYC application requires attention: ${target.kycRejectionReason}`,
    type: 'system',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: decision === 'approved' ? 'KYC_APPROVED' : 'KYC_REJECTED',
    targetType: 'User',
    targetId: target._id.toString(),
    details: `${target.email} (${target.role}) KYC ${decision}${reason ? `: ${reason}` : ''}`
  });

  res.json({ success: true, user: target.toSafeJSON() });
});

export const requestUserKycUpdate = asyncHandler(async (req, res) => {
  const { requestedDocs = [], reason = '' } = req.body || {};
  const target = await User.findById(req.params.id);
  if (!target) throw new ApiError(404, 'User account not found.');
  if (![ROLES.ORGANIZER, ROLES.VENDOR].includes(target.role)) {
    throw new ApiError(400, 'Re-KYC document requests apply only to Organizer and Vendor partner accounts.');
  }

  const cleanDocs = (Array.isArray(requestedDocs) ? requestedDocs : [])
    .map((d) => String(d || '').trim())
    .filter(Boolean);
  const cleanReason = String(reason || '').trim();
  if (!cleanDocs.length && !cleanReason) {
    throw new ApiError(400, 'Select at least one document type or provide a request note.');
  }

  target.kycUpdateRequest = {
    requested: true,
    requestedDocs: cleanDocs,
    reason: cleanReason || `Please upload updated ${cleanDocs.join(', ')} for compliance verification.`,
    requestedAt: new Date(),
    requestedBy: req.user._id,
    submittedAt: undefined
  };
  await target.save();

  if (decision === 'approved' && target.role === ROLES.VENDOR) {
    const profile = await ensureVendorPaymentProfile(target._id);
    if (target.bankDetails?.ifscCode && (target.bankDetails?.accountNumberMasked || target.bankDetails?.upiId)) {
      profile.bankVerificationStatus = 'verified';
      profile.bankVerifiedAt = new Date();
      profile.bankVerifiedBy = req.user._id;
      await profile.save();
    }
  }

  await Notification.create({
    user: target._id,
    title: 'Admin Requested Updated KYC Document',
    message: `Super Admin requested an update for ${cleanDocs.length ? cleanDocs.join(', ') : 'compliance documents'}: ${target.kycUpdateRequest.reason}. Your workspace remains active.`,
    type: 'system',
    link: '/profile'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'KYC_UPDATE_REQUESTED',
    targetType: 'User',
    targetId: target._id.toString(),
    details: `Requested ${cleanDocs.join(', ') || 'document update'} from ${target.email} (workspace kept active)`
  });

  res.json({ success: true, user: target.toSafeJSON() });
});

export const deleteUserAccount = asyncHandler(async (req, res) => {
  const target = await User.findById(req.params.id);
  if (!target) throw new ApiError(404, 'User not found.');
  if (String(target._id) === String(req.user._id)) {
    throw new ApiError(400, 'You cannot delete your own active Super Admin account.');
  }

  await User.deleteOne({ _id: target._id });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'USER_DELETED',
    targetType: 'User',
    targetId: target._id.toString(),
    details: `Removed ${target.email} (${target.role})`
  });

  res.json({ success: true, message: `Account ${target.email} deleted.` });
});

export const moderateEvent = asyncHandler(async (req, res) => {
  const { moderationStatus, featured, status } = req.body;
  const event = await Event.findById(req.params.id);
  if (!event) throw new ApiError(404, 'Event not found.');

  if (moderationStatus) event.moderationStatus = moderationStatus;
  if (status) {
    event.status = status;
    if (status === 'published' && !event.publishedAt) {
      event.publishedAt = new Date();
    } else if (status === 'draft') {
      event.publishedAt = null;
    }
  }
  if (typeof featured === 'boolean') event.featured = featured;
  await event.save();
  await closeEndedEventPolls(event, req.app.get('io'));

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'EVENT_MODERATED',
    targetType: 'Event',
    targetId: event._id.toString(),
    details: `${event.title} -> status=${event.moderationStatus}, lifecycle=${event.status}, featured=${event.featured}`
  });

  res.json({ success: true, event });
});

export const getPlatformConfig = asyncHandler(async (_req, res) => {
  const config = await getSingletonConfig();
  res.json({ success: true, config });
});

export const updatePlatformConfig = asyncHandler(async (req, res) => {
  const config = await getSingletonConfig();
  const editableFields = [
    'platformName',
    'treasuryAccountName',
    'treasuryUpiId',
    'treasuryBankName',
    'treasuryAccountNumberMasked',
    'treasuryIfsc',
    'ticketPlatformCommissionPercent',
    'ticketConvenienceFeePercent',
    'vendorFacilitationFeePercent',
    'gstRatePercent',
    'requireKycForPartners',
    'requireAdminEventApproval',
    'organizerPlans'
  ];

  for (const field of editableFields) {
    if (req.body[field] !== undefined) {
      config[field] = req.body[field];
    }
  }
  config.vendorPlans = [];
  await config.save();

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'PLATFORM_CONFIG_UPDATED',
    targetType: 'PlatformConfig',
    targetId: config._id.toString(),
    details: `Updated treasury & monetization rules (Commission ${config.ticketPlatformCommissionPercent}%, Buyer Fee ${config.ticketConvenienceFeePercent}%, GST ${config.gstRatePercent}%)`
  });

  res.json({ success: true, config });
});

export const releaseOrganizerEscrow = asyncHandler(async (req, res) => {
  const { organizerId, utrReference } = req.body;
  if (!organizerId) throw new ApiError(400, 'organizerId is required.');

  const organizer = await User.findById(organizerId);
  if (!organizer) throw new ApiError(404, 'Organizer not found.');

  const orgEvents = await Event.find({ organizer: organizer._id }).select('_id title');
  const eventIds = orgEvents.map((e) => e._id);

  const heldPayments = await Payment.find({
    event: { $in: eventIds },
    paymentStatus: 'succeeded',
    paymentType: { $in: ['ticket_booking', 'vendor_sponsorship'] },
    settlementStatus: { $in: ['held_in_treasury', 'payout_requested'] }
  });

  if (!heldPayments.length) {
    throw new ApiError(400, 'No pending escrow funds held in Admin Treasury for this organizer.');
  }

  throw new ApiError(
    400,
    'Simulated treasury releases are disabled. Use Razorpay Checkout via POST /api/payments/create-order with { organizerId }.'
  );
});

export const getAdminFinancialHub = asyncHandler(async (_req, res) => {
  const [partners, planPayments, vendorContracts, allInboundPayments, config] = await Promise.all([
    User.find({ role: { $in: [ROLES.ORGANIZER, ROLES.VENDOR] } })
      .select('name email role organization verificationStatus partnerPlan bankDetails kycDocuments createdAt')
      .sort({ createdAt: -1 }),
    Payment.find({
      paymentType: { $in: ['organizer_plan', 'vendor_plan'] }
    })
      .populate('user', 'name email organization role')
      .sort({ createdAt: -1 })
      .limit(100),
    VendorTask.find()
      .populate('event', 'title startDate venue status')
      .populate('vendor', 'name email organization bankDetails verificationStatus partnerPlan')
      .populate('organizer', 'name email organization')
      .sort({ updatedAt: -1 })
      .limit(150),
    Payment.find({ paymentStatus: { $in: ['succeeded', 'paid'] } }).select(
      'paymentType totalAmount subtotal taxAmount platformFee platformCommission organizerNetShare collectedInto settlementStatus'
    ),
    getSingletonConfig()
  ]);

  const moneyFlow = {
    attendeeOnlineEscrow: 0,
    directCounterOrganizer: 0,
    subscriptionRevenue: 0,
    vendorShopInflows: 0,
    vendorRfpEscrowHeld: 0,
    vendorEscrowReleased: 0,
    organizerEscrowHeld: 0,
    organizerEscrowReleased: 0,
    gstCollected: 0
  };

  for (const p of allInboundPayments) {
    moneyFlow.gstCollected += p.taxAmount || 0;
    if (p.collectedInto === 'ORGANIZER_DIRECT_ACCOUNT' || p.settlementStatus === 'direct_to_organizer') {
      moneyFlow.directCounterOrganizer += p.totalAmount || 0;
      continue;
    }
    if (p.paymentType === 'organizer_plan' || p.paymentType === 'vendor_plan') {
      moneyFlow.subscriptionRevenue += p.totalAmount || 0;
    } else if (p.paymentType === 'ticket_booking') {
      moneyFlow.attendeeOnlineEscrow += p.totalAmount || 0;
      const share = p.organizerNetShare || 0;
      if (p.settlementStatus === 'released_to_partner') moneyFlow.organizerEscrowReleased += share;
      else if (['held_in_treasury', 'payout_requested'].includes(p.settlementStatus)) moneyFlow.organizerEscrowHeld += share;
    } else if (p.paymentType === 'vendor_sponsorship') {
      moneyFlow.vendorShopInflows += p.totalAmount || 0;
      const share = p.organizerNetShare || 0;
      if (p.settlementStatus === 'released_to_partner') moneyFlow.organizerEscrowReleased += share;
      else if (['held_in_treasury', 'payout_requested'].includes(p.settlementStatus)) moneyFlow.organizerEscrowHeld += share;
    } else if (p.paymentType === 'vendor_payout') {
      const share = p.organizerNetShare || 0;
      if (p.settlementStatus === 'released_to_partner') moneyFlow.vendorEscrowReleased += share;
      else if (['held_in_treasury', 'payout_requested'].includes(p.settlementStatus)) moneyFlow.vendorRfpEscrowHeld += share;
    }
  }

  res.json({
    success: true,
    moneyFlow,
    partners: partners.map((p) => p.toSafeJSON()),
    planPayments,
    vendorContracts,
    plans: {
      organizerPlans: config.organizerPlans || [],
      vendorPlans: []
    },
    vendorFacilitationFeePercent: config.vendorFacilitationFeePercent ?? 4
  });
});

export const adminAssignPartnerPlan = asyncHandler(async (req, res) => {
  const { planKey, status = 'active' } = req.body || {};
  const target = await User.findById(req.params.id);
  if (!target) throw new ApiError(404, 'Partner account not found.');
  if (target.role === ROLES.VENDOR) {
    throw new ApiError(400, 'Vendor accounts have ₹0 subscription plans. Adjust Vendor Commission % in Commission & Rules instead.');
  }
  if (target.role !== ROLES.ORGANIZER) {
    throw new ApiError(400, 'Partner subscription packages apply only to Organizer accounts.');
  }

  const config = await getSingletonConfig();
  const matchedPlan = findPlanForRole(config, target.role, planKey);
  if (!matchedPlan) throw new ApiError(404, 'Selected package tier not found for this role.');

  target.partnerPlan = buildPartnerPlanSubdoc(matchedPlan, {
    status: ['active', 'pending_payment', 'expired'].includes(status) ? status : 'active'
  });
  await target.save();

  if (decision === 'approved' && target.role === ROLES.VENDOR) {
    const profile = await ensureVendorPaymentProfile(target._id);
    if (target.bankDetails?.ifscCode && (target.bankDetails?.accountNumberMasked || target.bankDetails?.upiId)) {
      profile.bankVerificationStatus = 'verified';
      profile.bankVerifiedAt = new Date();
      profile.bankVerifiedBy = req.user._id;
      await profile.save();
    }
  }

  await Notification.create({
    user: target._id,
    title: 'Subscription Package Updated by Super Admin',
    message: `Super Admin set your ${target.role} package to "${matchedPlan.name}" (${target.partnerPlan.status.replace('_', ' ')}).`,
    type: 'system',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'ADMIN_PARTNER_PLAN_UPDATED',
    targetType: 'User',
    targetId: target._id.toString(),
    details: `Set ${target.email} (${target.role}) package -> ${matchedPlan.name} (${target.partnerPlan.status})`
  });

  res.json({ success: true, user: target.toSafeJSON() });
});

export const adminReleaseVendorPayout = asyncHandler(async (req, res) => {
  const { utrReference = '', notes = '' } = req.body || {};
  const task = await VendorTask.findById(req.params.taskId)
    .populate('event', 'title')
    .populate('vendor', 'name email organization');
  if (!task) throw new ApiError(404, 'Vendor contract not found.');
  if (!task.vendor) throw new ApiError(400, 'No vendor assigned to this contract.');
  if (task.paymentStatus === 'settled' || task.rfpStatus === 'released') {
    throw new ApiError(400, 'Payout for this vendor contract has already been settled.');
  }

  const ref = String(utrReference || '').trim() || `UTR-ADM-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const netReleased =
    task.contractType === 'rfp_escrow'
      ? (task.clearedPayoutAmount || Math.max(0, (task.escrowAmount || task.sponsorshipValue) - (task.platformCutAmount || 0)))
      : (task.netPayableAmount || task.sponsorshipValue || 0);

  task.status = 'approved';
  task.milestoneProgress = 100;
  task.paymentStatus = 'settled';
  task.payoutRequestStatus = 'released';
  if (task.contractType === 'rfp_escrow') {
    task.rfpStatus = 'released';
  }
  task.settlementReference = ref;
  task.settledAt = new Date();
  task.messages.push({
    sender: req.user._id,
    senderName: 'Eventra Super Admin Treasury',
    senderRole: req.user.role,
    text: `Super Admin verified & released ₹${netReleased.toLocaleString('en-IN')} vendor payout (${ref}).${notes ? ` Note: ${notes}` : ''}`
  });
  await task.save();

  await Payment.updateMany(
    { vendorTask: task._id, settlementStatus: { $in: ['held_in_treasury', 'payout_requested'] } },
    { settlementStatus: 'released_to_partner', payoutReference: ref, payoutReleasedAt: new Date() }
  );

  await Notification.create({
    user: task.vendor._id,
    title: 'Vendor Payout Released by Super Admin',
    message: `₹${netReleased.toLocaleString('en-IN')} (${ref}) settled for "${task.deliverableTitle}".`,
    type: 'vendor',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'ADMIN_VENDOR_PAYOUT_RELEASED',
    targetType: 'VendorTask',
    targetId: ref,
    details: `Super Admin released ₹${netReleased} to ${task.companyName} (${task.deliverableTitle})`
  });

  await recordVendorTaskSettlementInLedger({
    task,
    payerUser: req.user,
    utrReference: ref,
    paymentMethod: 'bank_transfer',
    grossInr: task.contractType === 'rfp_escrow' ? (task.escrowAmount || task.sponsorshipValue) : (task.netPayableAmount || task.sponsorshipValue),
    sourceLabel: 'Super Admin Treasury Vendor Release'
  }).catch(() => {});

  res.json({ success: true, task, utrReference: ref, releasedAmount: netReleased });
});

export const listContactInquiries = asyncHandler(async (_req, res) => {
  const [inquiries, organizers] = await Promise.all([
    ContactInquiry.find()
      .populate('senderUser', 'name email role organization')
      .populate('relatedOrganizer', 'name email organization organizerId')
      .populate('relatedEvent', 'title startDate venue.city')
      .sort({ updatedAt: -1 })
      .limit(200),
    User.find({ role: ROLES.ORGANIZER, status: 'active' })
      .select('name email organization organizerId')
      .sort({ organization: 1, name: 1 })
  ]);
  res.json({ success: true, inquiries, organizers });
});

export const updateContactInquiryStatus = asyncHandler(async (req, res) => {
  const { status, adminNote, relatedOrganizerId, relatedEventId, priority } = req.body || {};
  const inquiry = await ContactInquiry.findById(req.params.id);
  if (!inquiry) throw new ApiError(404, 'Contact inquiry not found.');

  if (status !== undefined) {
    if (!['open', 'in_progress', 'resolved'].includes(status)) {
      throw new ApiError(400, 'Status must be open, in_progress, or resolved.');
    }
    inquiry.status = status;
    if (status === 'resolved') {
      inquiry.resolvedBy = req.user._id;
      inquiry.resolvedAt = new Date();
    }
  }

  if (priority && ['normal', 'high', 'urgent'].includes(priority)) {
    inquiry.priority = priority;
  }

  if (adminNote !== undefined) {
    inquiry.adminNote = String(adminNote).trim();
  }

  let newlyAssignedOrg = null;
  if (relatedOrganizerId !== undefined) {
    if (!relatedOrganizerId) {
      inquiry.relatedOrganizer = undefined;
    } else {
      const org = await User.findById(relatedOrganizerId).select('name email organization role');
      if (!org || org.role !== ROLES.ORGANIZER) {
        throw new ApiError(404, 'Assigned organizer account not found.');
      }
      if (String(inquiry.relatedOrganizer || '') !== String(org._id)) {
        newlyAssignedOrg = org;
      }
      inquiry.relatedOrganizer = org._id;
      if (inquiry.status === 'open') {
        inquiry.status = 'in_progress';
      }
    }
  }

  if (relatedEventId) {
    const ev = await Event.findById(relatedEventId).select('_id organizer');
    if (ev) {
      inquiry.relatedEvent = ev._id;
      if (!inquiry.relatedOrganizer && ev.organizer) {
        inquiry.relatedOrganizer = ev.organizer;
      }
    }
  }

  const updateSummaryParts = [];
  if (newlyAssignedOrg) {
    updateSummaryParts.push(`Assigned complaint thread to Organiser ${newlyAssignedOrg.organization || newlyAssignedOrg.name}.`);
  }
  if (status) {
    updateSummaryParts.push(`Updated status to ${status.replace('_', ' ').toUpperCase()}.`);
  }
  if (adminNote && String(adminNote).trim()) {
    updateSummaryParts.push(`Resolution Note: ${String(adminNote).trim()}`);
  }
  if (updateSummaryParts.length) {
    inquiry.messages.push({
      sender: req.user._id,
      senderName: req.user.name || 'Super Admin',
      senderRole: req.user.role,
      text: updateSummaryParts.join(' ')
    });
  }

  await inquiry.save();

  if (newlyAssignedOrg) {
    await Notification.create({
      user: newlyAssignedOrg._id,
      title: `Complaint Assigned (${inquiry.referenceId})`,
      message: `Super Admin assigned "${inquiry.topic}" from ${inquiry.name} to your organisation for resolution.`,
      type: 'system',
      link: '/organizer/dashboard'
    });
  }

  if (status === 'resolved' && inquiry.email) {
    import('../services/emailService.js').then(({ sendEmail }) =>
      sendEmail({
        to: inquiry.email,
        subject: `Eventra Complaint Resolved [${inquiry.referenceId}]`,
        text: `Hi ${inquiry.name},\n\nYour support / complaint reference ${inquiry.referenceId} (${inquiry.topic}) has been marked RESOLVED.\n${inquiry.adminNote ? `\nResolution Summary: ${inquiry.adminNote}\n` : ''}\nThank you for helping us keep Eventra India reliable.\n— Eventra Support`
      }).catch(() => {})
    );
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'INQUIRY_COMPLAINT_UPDATED',
    targetType: 'ContactInquiry',
    targetId: inquiry.referenceId,
    details: updateSummaryParts.join(' ') || `Updated ${inquiry.referenceId}`
  });

  const populated = await ContactInquiry.findById(inquiry._id)
    .populate('senderUser', 'name email role organization')
    .populate('relatedOrganizer', 'name email organization organizerId')
    .populate('relatedEvent', 'title startDate venue.city');

  req.app?.get('io')?.to(`inquiry:${inquiry._id}`).emit('inquiry:updated', populated);

  res.json({ success: true, inquiry: populated });
});
