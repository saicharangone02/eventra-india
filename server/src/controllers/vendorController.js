import crypto from 'crypto';
import { VendorTask } from '../models/VendorTask.js';
import { Event } from '../models/Event.js';
import { Ticket } from '../models/Ticket.js';
import { User } from '../models/User.js';
import { Payment } from '../models/Payment.js';
import { Notification } from '../models/Notification.js';
import { AuditLog } from '../models/AuditLog.js';
import { getSingletonConfig } from '../models/PlatformConfig.js';
import { generateSowContractClauses } from '../services/aiService.js';
import { ROLES } from '../constants/roles.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { getEffectivePartnerPrivileges } from '../utils/partnerPlans.js';
import { assertOrganizerOwnsEvent } from '../utils/organizerIsolation.js';
import {
  assertProposalWindowOpen,
  validateAndResolveProposalWindow
} from '../utils/proposalWindow.js';
import { recordVendorTaskSettlementInLedger } from '../services/vendorFinanceService.js';

function formatINRSimple(n) {
  return `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
}

export const getVendorTasks = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.user.role === ROLES.VENDOR) {
    filter.vendor = req.user._id;
  } else if (req.user.role === ROLES.ORGANIZER) {
    filter.organizer = req.user._id;
  }
  if (req.query.eventId) {
    if (req.user.role === ROLES.ORGANIZER) {
      const ev = await Event.findById(req.query.eventId).populate('organizer', 'organization organizerId');
      assertOrganizerOwnsEvent(req.user, ev, 'view vendor contracts');
    }
    filter.event = req.query.eventId;
  }

  const tasks = await VendorTask.find(filter)
    .populate('event', 'title startDate venue mode status coverImage')
    .populate('vendor', 'name email organization title')
    .populate('organizer', 'name email organization')
    .sort({ createdAt: -1 });

  res.json({ success: true, tasks });
});

export const createVendorTask = asyncHandler(async (req, res) => {
  const {
    eventId,
    vendorId,
    companyName,
    contractType = 'service_payout',
    shopCategory = 'Stage & AV Production',
    packageTier = 'av_production',
    boothCode = 'CONTRACT-01',
    deliverableTitle,
    deliverableNotes = '',
    dueDate,
    stallRent = 35000,
    setupCost = 15000,
    securityDeposit = 0,
    sponsorshipValue
  } = req.body;

  if (!eventId || !deliverableTitle) {
    throw new ApiError(400, 'eventId and deliverableTitle are required.');
  }

  const event = await Event.findById(eventId).populate('organizer', 'organization organizerId');
  assertOrganizerOwnsEvent(req.user, event, 'assign vendor contracts');

  let targetVendor = null;
  if (vendorId) {
    targetVendor = await User.findById(vendorId);
  } else {
    targetVendor = await User.findOne({ role: ROLES.VENDOR, status: 'active' });
  }
  if (!targetVendor) throw new ApiError(404, 'No active vendor account found.');

  const rent = Math.max(0, Number(stallRent) || 0);
  const setup = Math.max(0, Number(setupCost) || 0);
  const deposit = contractType === 'service_payout' ? 0 : Math.max(0, Number(securityDeposit) || 0);
  const baseVal = sponsorshipValue !== undefined ? Math.max(0, Number(sponsorshipValue) || 0) : rent + setup;
  const gstAmount = Math.round(baseVal * 0.18);
  const tdsAmount = contractType === 'service_payout' ? Math.round(baseVal * 0.1) : 0;
  const netPayableAmount =
    contractType === 'service_payout' ? baseVal + gstAmount - tdsAmount : baseVal + gstAmount + deposit;
  const invoiceNumber = `INV-VEN-${Date.now().toString().slice(-6)}`;

  const { clauses } = await generateSowContractClauses({
    title: deliverableTitle,
    scope: deliverableNotes,
    companyName: companyName || targetVendor.organization || targetVendor.name,
    amount: netPayableAmount,
    eventTitle: event.title
  });

  const task = await VendorTask.create({
    event: event._id,
    vendor: targetVendor._id,
    organizer: event.organizer?._id || event.organizer || req.user._id,
    companyName: companyName || targetVendor.organization || targetVendor.name,
    contractType,
    shopCategory,
    packageTier,
    boothCode,
    deliverableTitle: deliverableTitle.trim(),
    deliverableNotes,
    dueDate,
    stallRent: rent || baseVal,
    setupCost: setup,
    securityDeposit: deposit,
    sponsorshipValue: baseVal,
    invoiceNumber,
    gstAmount,
    tdsAmount,
    netPayableAmount,
    sowClauses: clauses,
    paymentStatus: contractType === 'service_payout' ? 'unpaid' : 'invoice_sent',
    messages: [
      {
        sender: req.user._id,
        senderName: req.user.organization || req.user.name,
        senderRole: req.user.role,
        text: `Issued ${contractType === 'service_payout' ? 'direct vendor work order' : 'exhibitor booth agreement'}: "${deliverableTitle.trim()}". Please review deliverables and message here with any clarifications.`
      }
    ]
  });

  await Notification.create({
    user: targetVendor._id,
    title: contractType === 'service_payout' ? 'New Organizer Service Work Order' : 'New Exhibitor Booth Agreement',
    message: `"${deliverableTitle}" at ${event.title} (${invoiceNumber} • ${formatINRSimple(netPayableAmount)})`,
    type: 'vendor',
    link: '/dashboard'
  });

  const populated = await VendorTask.findById(task._id)
    .populate('event', 'title startDate venue mode status coverImage')
    .populate('vendor', 'name email organization title')
    .populate('organizer', 'name email organization');

  res.status(201).json({ success: true, task: populated });
});

export const updateVendorTask = asyncHandler(async (req, res) => {
  const task = await VendorTask.findById(req.params.id);
  if (!task) throw new ApiError(404, 'Vendor contract not found.');

  const isVendor = String(task.vendor) === String(req.user._id);
  const isOrganizer = String(task.organizer) === String(req.user._id);
  if (!isVendor && !isOrganizer && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Not authorized to update this contract.');
  }

  const allowed = ['status', 'deliverableNotes', 'boothCode', 'milestoneProgress', 'deliveryProofUrl', 'deliveryNotes'];
  for (const field of allowed) {
    if (req.body[field] !== undefined) {
      task[field] = req.body[field];
    }
  }
  await task.save();

  const io = req.app.get('io');
  io?.to(`vendorTask:${task._id}`).emit('vendor:updated', task);

  res.json({ success: true, task });
});

export const postVendorMessage = asyncHandler(async (req, res) => {
  const { text, attachmentUrl = '' } = req.body;
  if (!text || !text.trim()) {
    throw new ApiError(400, 'Message text cannot be empty.');
  }

  const task = await VendorTask.findById(req.params.id).populate('event', 'title');
  if (!task) throw new ApiError(404, 'Vendor contract or RFP not found.');

  const isOrganizer = String(task.organizer) === String(req.user._id);
  const isAssignedVendor = task.vendor && String(task.vendor) === String(req.user._id);
  const isVerifiedVendorPreBid =
    req.user.role === ROLES.VENDOR && task.contractType === 'rfp_escrow' && task.rfpStatus === 'open_rfp';

  if (!isOrganizer && !isAssignedVendor && !isVerifiedVendorPreBid && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Not authorized to message on this vendor contract.');
  }

  const msg = {
    sender: req.user._id,
    senderName: req.user.organization ? `${req.user.name} (${req.user.organization})` : req.user.name,
    senderRole: req.user.role,
    text: text.trim(),
    attachmentUrl: String(attachmentUrl || '').trim(),
    createdAt: new Date()
  };

  task.messages.push(msg);
  await task.save();

  const savedMsg = task.messages[task.messages.length - 1];
  const recipientId = isOrganizer ? task.vendor : task.organizer;
  if (recipientId) {
    await Notification.create({
      user: recipientId,
      title: `New Message on "${task.deliverableTitle}"`,
      message: `${msg.senderName}: ${msg.text.slice(0, 120)}`,
      type: 'vendor',
      link: '/dashboard'
    });
  }

  const io = req.app.get('io');
  io?.to(`vendorTask:${task._id}`).emit('vendor:message', { taskId: task._id, message: savedMsg });

  res.status(201).json({ success: true, message: savedMsg, task });
});

export const settleVendorPayout = asyncHandler(async (req, res) => {
  const { utrReference } = req.body;
  const task = await VendorTask.findById(req.params.id)
    .populate('event', 'title organizer')
    .populate('vendor', 'name email organization');
  if (!task) throw new ApiError(404, 'Vendor contract not found.');

  const isOrganizer = String(task.organizer) === String(req.user._id);
  if (!isOrganizer && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the organizer or admin can release vendor payouts.');
  }
  if (task.event) assertOrganizerOwnsEvent(req.user, task.event, 'release vendor payouts');
  if (task.contractType !== 'service_payout') {
    throw new ApiError(400, 'Exhibitor booth invoices are paid by the vendor via Razorpay Checkout.');
  }
  if (task.paymentStatus === 'settled') {
    throw new ApiError(400, 'This vendor payout has already been settled.');
  }

  throw new ApiError(
    400,
    'Direct payout bypass is disabled. Settle this work order through Razorpay Checkout via POST /api/payments/create-order with { vendorPayoutTaskId }.'
  );
});

export const listVendorsDirectory = asyncHandler(async (_req, res) => {
  const [vendors, stats] = await Promise.all([
    User.find({ role: ROLES.VENDOR, status: 'active' })
      .select('name email organization title bio verificationStatus interests skills'),
    VendorTask.aggregate([
      { $match: { vendor: { $ne: null } } },
      {
        $group: {
          _id: '$vendor',
          totalContracts: { $sum: 1 },
          completedContracts: {
            $sum: {
              $cond: [{ $in: ['$rfpStatus', ['delivered', 'released']] }, 1, 0]
            }
          },
          totalContractValue: { $sum: { $ifNull: ['$netPayableAmount', '$sponsorshipValue'] } }
        }
      }
    ])
  ]);
  const statMap = new Map(stats.map((s) => [String(s._id), s]));
  const enriched = vendors.map((v) => {
    const obj = v.toObject();
    const s = statMap.get(String(v._id));
    obj.metrics = {
      totalContracts: s?.totalContracts || 0,
      completedContracts: s?.completedContracts || 0,
      totalContractValue: s?.totalContractValue || 0
    };
    return obj;
  });
  res.json({ success: true, vendors: enriched });
});

export const listRfps = asyncHandler(async (req, res) => {
  const filter = { contractType: 'rfp_escrow' };
  if (req.user.role === ROLES.ORGANIZER) {
    filter.organizer = req.user._id;
  } else if (req.user.role === ROLES.VENDOR) {
    filter.$or = [
      { rfpStatus: { $in: ['open_rfp', 'bid_submitted'] } },
      { vendor: req.user._id },
      { 'proposals.vendor': req.user._id }
    ];
  }
  if (req.query.eventId) {
    if (req.user.role === ROLES.ORGANIZER) {
      const ev = await Event.findById(req.query.eventId).populate('organizer', 'organization organizerId');
      assertOrganizerOwnsEvent(req.user, ev, 'view RFPs');
    }
    filter.event = req.query.eventId;
  }

  const rfps = await VendorTask.find(filter)
    .populate('event', 'title startDate endDate status venue mode coverImage')
    .populate('vendor', 'name email organization')
    .populate('organizer', 'name email organization')
    .sort({ createdAt: -1 });

  const nowMs = Date.now();
  const activeEventRfps = rfps.filter(
    (r) =>
      r.event &&
      r.event.status !== 'completed' &&
      (!r.event.endDate || new Date(r.event.endDate).getTime() > nowMs)
  );

  res.json({ success: true, rfps: activeEventRfps });
});

export const createRfp = asyncHandler(async (req, res) => {
  const {
    eventId,
    deliverableTitle,
    shopCategory = 'Stage & AV Production',
    deliverableNotes = '',
    budgetEstimate = 150000,
    dueDate,
    proposalOpensAt,
    proposalDeadline
  } = req.body;
  if (!eventId || !deliverableTitle) {
    throw new ApiError(400, 'Event and RFP title are required.');
  }

  const event = await Event.findById(eventId).populate('organizer', 'organization organizerId');
  assertOrganizerOwnsEvent(req.user, event, 'post vendor RFPs');

  const cleanTitle = deliverableTitle.trim();
  const cleanCategory = String(shopCategory || '').trim() || 'Custom Tender';
  const existingDuplicateRfp = await VendorTask.findOne({
    event: event._id,
    contractType: 'rfp_escrow',
    shopCategory: { $regex: new RegExp(`^${cleanCategory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
    deliverableTitle: { $regex: new RegExp(`^${cleanTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
  });
  if (existingDuplicateRfp) {
    throw new ApiError(
      409,
      `Tender "${existingDuplicateRfp.deliverableTitle}" (${existingDuplicateRfp.boothCode}) is already posted for this event.`
    );
  }

  const resolvedWindow = validateAndResolveProposalWindow(
    { proposalOpensAt, proposalDeadline, event },
    ApiError
  );

  const budget = Math.max(1000, Number(budgetEstimate) || 150000);
  const { clauses } = await generateSowContractClauses({
    title: cleanTitle,
    scope: deliverableNotes,
    companyName: 'Selected Vendor',
    amount: budget,
    eventTitle: event.title
  });

  const windowSummary = `${resolvedWindow.proposalOpensAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} to ${resolvedWindow.proposalDeadline.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`;

  const rfp = await VendorTask.create({
    event: event._id,
    organizer: event.organizer?._id || event.organizer || req.user._id,
    companyName: 'Open RFP — Accepting Vendor Bids',
    contractType: 'rfp_escrow',
    rfpStatus: 'open_rfp',
    shopCategory: cleanCategory,
    packageTier: 'av_production',
    boothCode: `RFP-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    deliverableTitle: cleanTitle,
    deliverableNotes,
    dueDate,
    proposalOpensAt: resolvedWindow.proposalOpensAt,
    proposalDeadline: resolvedWindow.proposalDeadline,
    stallRent: 0,
    setupCost: 0,
    sponsorshipValue: budget,
    escrowAmount: budget,
    netPayableAmount: budget,
    invoiceNumber: `RFP-IN-${Date.now().toString().slice(-6)}`,
    paymentStatus: 'unpaid',
    sowClauses: clauses,
    messages: [
      {
        sender: req.user._id,
        senderName: req.user.organization || req.user.name,
        senderRole: req.user.role,
        text: `Published Vendor RFP "${cleanTitle}" (Budget ${formatINRSimple(budget)}). Dedicated proposal window: ${windowSummary}. Vendors can submit and Organiser can accept proposals strictly inside this window.`
      }
    ]
  });

  const populated = await VendorTask.findById(rfp._id)
    .populate('event', 'title startDate endDate status venue coverImage')
    .populate('organizer', 'name email organization');

  res.status(201).json({ success: true, rfp: populated });
});

export const updateRfpProposalWindow = asyncHandler(async (req, res) => {
  const { proposalOpensAt, proposalDeadline } = req.body || {};
  if (!proposalOpensAt && !proposalDeadline) {
    throw new ApiError(400, 'Please provide proposalOpensAt and/or proposalDeadline.');
  }

  const rfp = await VendorTask.findById(req.params.id).populate('event', 'title startDate endDate status organizer');
  if (!rfp || rfp.contractType !== 'rfp_escrow') throw new ApiError(404, 'RFP contract not found.');
  if (String(rfp.organizer) !== String(req.user._id) && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the event organizer can configure the RFP proposal window.');
  }
  if (rfp.event) assertOrganizerOwnsEvent(req.user, rfp.event, 'configure RFP proposal window');
  if (!['open_rfp', 'bid_submitted'].includes(rfp.rfpStatus)) {
    throw new ApiError(400, 'Cannot modify proposal window after escrow is funded.');
  }

  const resolvedWindow = validateAndResolveProposalWindow(
    {
      proposalOpensAt: proposalOpensAt || rfp.proposalOpensAt,
      proposalDeadline: proposalDeadline || rfp.proposalDeadline,
      event: rfp.event
    },
    ApiError
  );

  rfp.proposalOpensAt = resolvedWindow.proposalOpensAt;
  rfp.proposalDeadline = resolvedWindow.proposalDeadline;
  rfp.messages.push({
    sender: req.user._id,
    senderName: req.user.organization || req.user.name,
    senderRole: req.user.role,
    text: `Updated dedicated proposal window: ${resolvedWindow.proposalOpensAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} to ${resolvedWindow.proposalDeadline.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.`
  });
  await rfp.save();

  const io = req.app.get('io');
  io?.to(`vendorTask:${rfp._id}`).emit('vendor:updated', rfp);

  res.json({ success: true, rfp });
});

export const bidOnRfp = asyncHandler(async (req, res) => {
  const { bidAmount, proposalNotes = '', proposedDays = 7, customClauses } = req.body;
  const rfp = await VendorTask.findById(req.params.id).populate('event', 'title startDate endDate status');
  if (!rfp || rfp.contractType !== 'rfp_escrow') throw new ApiError(404, 'RFP not found.');
  if (!['open_rfp', 'bid_submitted'].includes(rfp.rfpStatus)) {
    throw new ApiError(400, 'This RFP has already been awarded and funded.');
  }
  assertProposalWindowOpen(rfp, 'submit proposals', ApiError);

  const alreadySubmitted = (rfp.proposals || []).some((p) => String(p.vendor) === String(req.user._id));
  if (alreadySubmitted) {
    throw new ApiError(409, 'You have already uploaded a proposal for this RFP. Multiple proposals are not allowed.');
  }

  const quote = Math.max(1000, Number(bidAmount) || rfp.sponsorshipValue);
  const days = Math.max(1, Math.min(180, Number(proposedDays) || 7));
  const company = req.user.organization || req.user.name;
  const { clauses } = customClauses?.length
    ? { clauses: customClauses }
    : await generateSowContractClauses({
        title: rfp.deliverableTitle,
        scope: proposalNotes || rfp.deliverableNotes,
        companyName: company,
        amount: quote,
        eventTitle: rfp.event?.title
      });

  const proposalDoc = {
    vendor: req.user._id,
    companyName: company,
    bidAmount: quote,
    proposedDays: days,
    proposalNotes: String(proposalNotes || '').trim(),
    sowClauses: clauses,
    submittedAt: new Date()
  };

  const setPatch = { rfpStatus: 'bid_submitted' };
  if (!rfp.vendor) {
    setPatch.vendor = req.user._id;
    setPatch.companyName = company;
    setPatch.sponsorshipValue = quote;
    setPatch.escrowAmount = quote;
    setPatch.netPayableAmount = quote;
    setPatch.deliverableNotes = proposalNotes || rfp.deliverableNotes;
    setPatch.sowClauses = clauses;
  }

  const updatedRfp = await VendorTask.findOneAndUpdate(
    {
      _id: rfp._id,
      contractType: 'rfp_escrow',
      rfpStatus: { $in: ['open_rfp', 'bid_submitted'] },
      'proposals.vendor': { $ne: req.user._id }
    },
    {
      $set: setPatch,
      $push: {
        proposals: proposalDoc,
        messages: {
          sender: req.user._id,
          senderName: company,
          senderRole: req.user.role,
          text: `Submitted proposal for ${formatINRSimple(quote)} (${days}-day delivery SLA). ${proposalNotes ? `Notes: ${proposalNotes}` : ''}`
        }
      }
    },
    { new: true }
  );

  if (!updatedRfp) {
    throw new ApiError(409, 'You have already uploaded a proposal for this RFP. Multiple proposals are not allowed.');
  }

  await Notification.create({
    user: updatedRfp.organizer,
    title: 'New Vendor Proposal Submitted',
    message: `${company} quoted ${formatINRSimple(quote)} (${days}d SLA) on "${updatedRfp.deliverableTitle}".`,
    type: 'vendor',
    link: '/dashboard'
  });

  res.json({ success: true, rfp: updatedRfp });
});

export const awardRfpProposal = asyncHandler(async (req, res) => {
  const { proposalId } = req.body;
  const rfp = await VendorTask.findById(req.params.id).populate('event', 'title organizer startDate endDate status');
  if (!rfp || rfp.contractType !== 'rfp_escrow') throw new ApiError(404, 'RFP contract not found.');
  if (String(rfp.organizer) !== String(req.user._id) && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the event organizer can award RFP proposals.');
  }
  if (rfp.event) assertOrganizerOwnsEvent(req.user, rfp.event, 'award RFP proposals');
  if (!['open_rfp', 'bid_submitted'].includes(rfp.rfpStatus)) {
    throw new ApiError(400, 'Cannot change awarded vendor after funding escrow.');
  }
  assertProposalWindowOpen(rfp, 'accept or award proposals', ApiError);
  const selected = (rfp.proposals || []).id(proposalId);
  if (!selected) throw new ApiError(404, 'Selected vendor proposal not found.');

  rfp.vendor = selected.vendor;
  rfp.companyName = selected.companyName;
  rfp.sponsorshipValue = selected.bidAmount;
  rfp.escrowAmount = selected.bidAmount;
  rfp.netPayableAmount = selected.bidAmount;
  rfp.deliverableNotes = selected.proposalNotes || rfp.deliverableNotes;
  rfp.sowClauses = selected.sowClauses?.length ? selected.sowClauses : rfp.sowClauses;
  rfp.rfpStatus = 'bid_submitted';
  rfp.messages.push({
    sender: req.user._id,
    senderName: req.user.organization || req.user.name,
    senderRole: req.user.role,
    text: `Awarded contract to ${selected.companyName} at ${formatINRSimple(selected.bidAmount)} (${selected.proposedDays}d SLA).`
  });
  await rfp.save();

  await Notification.create({
    user: selected.vendor,
    title: 'RFP Contract Awarded to You',
    message: `Organizer awarded "${rfp.deliverableTitle}" (${formatINRSimple(selected.bidAmount)}).`,
    type: 'vendor',
    link: '/dashboard'
  });

  res.json({ success: true, rfp });
});

export const fundRfpEscrow = asyncHandler(async (req, res) => {
  const rfp = await VendorTask.findById(req.params.id)
    .populate('event', 'title organizer')
    .populate('vendor', 'name email organization');
  if (!rfp || rfp.contractType !== 'rfp_escrow') throw new ApiError(404, 'RFP contract not found.');
  if (String(rfp.organizer) !== String(req.user._id) && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the organizer can fund escrow.');
  }
  if (rfp.event) assertOrganizerOwnsEvent(req.user, rfp.event, 'fund RFP escrow');
  if (!['bid_submitted', 'open_rfp'].includes(rfp.rfpStatus) || !rfp.vendor) {
    throw new ApiError(400, 'A vendor bid must be submitted before funding escrow.');
  }

  throw new ApiError(
    400,
    'Simulated escrow funding is disabled. Initiate Razorpay Checkout via POST /api/payments/create-order with { rfpTaskId }.'
  );
});

export const markRfpDelivered = asyncHandler(async (req, res) => {
  const { deliveryProofUrl = '', deliveryNotes = 'Site setup, soundcheck, and deliverable verification completed.' } = req.body || {};
  const rfp = await VendorTask.findById(req.params.id).populate('event', 'title');
  if (!rfp) throw new ApiError(404, 'RFP contract not found.');
  if (String(rfp.vendor) !== String(req.user._id) && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the contracted vendor can mark delivery.');
  }
  if (!['escrow_funded', 'revision_requested'].includes(rfp.rfpStatus)) {
    throw new ApiError(400, 'Escrow must be funded before submitting deliverables for sign-off.');
  }

  rfp.rfpStatus = 'delivered';
  rfp.status = 'submitted';
  rfp.milestoneProgress = 100;
  rfp.deliveryProofUrl = String(deliveryProofUrl || '').trim();
  rfp.deliveryNotes = String(deliveryNotes || '').trim();
  rfp.revisionFeedback = '';
  rfp.messages.push({
    sender: req.user._id,
    senderName: req.user.organization || req.user.name,
    senderRole: req.user.role,
    text: `Submitted deliverable for Organizer sign-off: ${rfp.deliveryNotes}`,
    attachmentUrl: rfp.deliveryProofUrl
  });
  await rfp.save();

  await Notification.create({
    user: rfp.organizer,
    title: 'Vendor Submitted Deliverables for Sign-Off',
    message: `${rfp.companyName} marked "${rfp.deliverableTitle}" delivered. Inspect deliverables & release escrow.`,
    type: 'vendor',
    link: '/dashboard'
  });

  const io = req.app.get('io');
  io?.to(`vendorTask:${rfp._id}`).emit('vendor:updated', rfp);

  res.json({ success: true, rfp });
});

export const requestRfpRevision = asyncHandler(async (req, res) => {
  const { feedback } = req.body;
  if (!feedback || !feedback.trim()) {
    throw new ApiError(400, 'Please enter specific revision feedback for the vendor.');
  }

  const rfp = await VendorTask.findById(req.params.id)
    .populate('event', 'title organizer')
    .populate('vendor', 'name email organization');
  if (!rfp) throw new ApiError(404, 'RFP contract not found.');
  if (String(rfp.organizer) !== String(req.user._id) && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the event organizer can request deliverable revisions.');
  }
  if (rfp.event) assertOrganizerOwnsEvent(req.user, rfp.event, 'request deliverable revisions');
  if (rfp.rfpStatus !== 'delivered') {
    throw new ApiError(400, 'Revisions can only be requested after a vendor submits deliverables.');
  }

  rfp.rfpStatus = 'revision_requested';
  rfp.status = 'in_progress';
  rfp.milestoneProgress = 75;
  rfp.revisionFeedback = feedback.trim();
  rfp.messages.push({
    sender: req.user._id,
    senderName: req.user.organization || req.user.name,
    senderRole: req.user.role,
    text: `Requested deliverable revision before payout release: ${feedback.trim()}`
  });
  await rfp.save();

  if (rfp.vendor?._id) {
    await Notification.create({
      user: rfp.vendor._id,
      title: 'Organizer Requested Deliverable Revision',
      message: `"${rfp.deliverableTitle}": ${feedback.trim()}`,
      type: 'vendor',
      link: '/dashboard'
    });
  }

  const io = req.app.get('io');
  io?.to(`vendorTask:${rfp._id}`).emit('vendor:updated', rfp);

  res.json({ success: true, rfp });
});

export const releaseRfpEscrow = asyncHandler(async (req, res) => {
  const rfp = await VendorTask.findById(req.params.id)
    .populate('event', 'title organizer')
    .populate('vendor', 'name email organization');
  if (!rfp) throw new ApiError(404, 'RFP contract not found.');
  if (String(rfp.organizer) !== String(req.user._id) && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the organizer or admin can release escrow.');
  }
  if (rfp.event) assertOrganizerOwnsEvent(req.user, rfp.event, 'release RFP escrow');
  if (!['delivered', 'escrow_funded', 'revision_requested'].includes(rfp.rfpStatus)) {
    throw new ApiError(400, 'Escrow is not funded or already released.');
  }

  const ref = `UTR-ESC-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const netReleased = rfp.clearedPayoutAmount || Math.max(0, (rfp.escrowAmount || rfp.sponsorshipValue) - (rfp.platformCutAmount || 0));

  rfp.rfpStatus = 'released';
  rfp.status = 'approved';
  rfp.milestoneProgress = 100;
  rfp.paymentStatus = 'settled';
  rfp.payoutRequestStatus = 'released';
  rfp.settlementReference = ref;
  rfp.settledAt = new Date();
  rfp.messages.push({
    sender: req.user._id,
    senderName: req.user.organization || req.user.name,
    senderRole: req.user.role,
    text: `Signed off deliverables and released ${formatINRSimple(netReleased)} net payout (${ref}).`
  });
  await rfp.save();

  await Payment.updateMany(
    { vendorTask: rfp._id, settlementStatus: 'held_in_treasury' },
    { settlementStatus: 'released_to_partner', payoutReference: ref, payoutReleasedAt: new Date() }
  );

  await Notification.create({
    user: rfp.vendor._id,
    title: 'Escrow Funds Released to Cleared Wallet',
    message: `${formatINRSimple(netReleased)} (${ref}) released after platform fee (${formatINRSimple(rfp.platformCutAmount)}).`,
    type: 'vendor',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'RFP_ESCROW_RELEASED',
    targetType: 'VendorTask',
    targetId: ref,
    details: `Released ${formatINRSimple(netReleased)} (cut ${formatINRSimple(rfp.platformCutAmount)}) to ${rfp.companyName} for ${rfp.deliverableTitle}`
  });

  await recordVendorTaskSettlementInLedger({
    task: rfp,
    payerUser: req.user,
    utrReference: ref,
    paymentMethod: 'razorpay',
    grossInr: rfp.escrowAmount || rfp.sponsorshipValue,
    sourceLabel: 'RFP Escrow Released'
  }).catch(() => {});

  res.json({ success: true, rfp, utrReference: ref, clearedAmount: netReleased });
});

export const sendAttendeeManifestToVendor = asyncHandler(async (req, res) => {
  const { arrangementNotes = '' } = req.body || {};
  const task = await VendorTask.findById(req.params.id)
    .populate('event', 'title startDate venue organizer')
    .populate('vendor', 'name email organization');
  if (!task) throw new ApiError(404, 'Vendor contract not found.');

  const isOrganizer = String(task.organizer) === String(req.user._id);
  if (!isOrganizer && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the event organizer can dispatch attendee rosters to vendors.');
  }
  if (task.event) assertOrganizerOwnsEvent(req.user, task.event, 'dispatch attendee rosters');

  const tickets = await Ticket.find({ event: task.event._id, status: { $ne: 'cancelled' } })
    .populate('attendee', 'name email phone organization');

  const dietaryCounts = { Veg: 0, 'Non-Veg': 0, Jain: 0, Vegan: 0, None: 0 };
  const kitSizeCounts = { XS: 0, S: 0, M: 0, L: 0, XL: 0, XXL: 0 };
  const accessibilityNotes = [];
  const guestLines = [];

  for (const t of tickets) {
    const rows = t.guestDetails?.length
      ? t.guestDetails
      : Array.from({ length: t.seats?.length || t.quantity || 1 }, (_, i) => ({
          seat: t.seats?.[i] || '',
          fullName: t.attendee?.name || 'Delegate',
          phone: t.attendee?.phone || '',
          dietaryPreference: 'Veg',
          kitSize: 'L',
          accessibilityNeeds: 'None'
        }));

    rows.forEach((g, idx) => {
      const meal = g.dietaryPreference || 'Veg';
      const size = g.kitSize || 'L';
      dietaryCounts[meal] = (dietaryCounts[meal] || 0) + 1;
      kitSizeCounts[size] = (kitSizeCounts[size] || 0) + 1;
      const seatLabel = g.seat || t.seats?.[idx] || `Pass-${idx + 1}`;
      guestLines.push(`• ${g.fullName || t.attendee?.name} [${seatLabel}]: ${meal} | Kit ${size}${g.accessibilityNeeds && g.accessibilityNeeds !== 'None' ? ` | Access: ${g.accessibilityNeeds}` : ''}`);
      if (g.accessibilityNeeds && g.accessibilityNeeds !== 'None') {
        accessibilityNotes.push(`${g.fullName} (${seatLabel}): ${g.accessibilityNeeds}`);
      }
    });
  }

  const totalGuests = guestLines.length;
  const dietSummary = Object.entries(dietaryCounts).filter(([, c]) => c > 0).map(([k, c]) => `${k}: ${c}`).join(', ') || 'None yet';
  const kitSummary = Object.entries(kitSizeCounts).filter(([, c]) => c > 0).map(([k, c]) => `${k}: ${c}`).join(', ') || 'None yet';
  const previewGuests = guestLines.slice(0, 12).join('\n');
  const suffix = guestLines.length > 12 ? `\n... +${guestLines.length - 12} more guests` : '';

  const briefText = [
    `EVENT ATTENDEE ARRANGEMENT BRIEF — ${task.event?.title} (${totalGuests} Confirmed Guests)`,
    `Dietary Totals: ${dietSummary}`,
    `Kit / T-Shirt Sizes: ${kitSummary}`,
    accessibilityNotes.length ? `Accessibility / Special Assistance: ${accessibilityNotes.join('; ')}` : 'Accessibility: Standard setup',
    arrangementNotes ? `Organizer Note: ${arrangementNotes.trim()}` : '',
    previewGuests ? `\nGuest Roster:\n${previewGuests}${suffix}` : ''
  ]
    .filter(Boolean)
    .join('\n');

  const msg = {
    sender: req.user._id,
    senderName: req.user.organization ? `${req.user.name} (${req.user.organization})` : req.user.name,
    senderRole: req.user.role,
    text: briefText,
    createdAt: new Date()
  };

  task.messages.push(msg);
  await task.save();
  const savedMsg = task.messages[task.messages.length - 1];

  if (task.vendor?._id) {
    await Notification.create({
      user: task.vendor._id,
      title: `Attendee Arrangement Roster Received (${totalGuests} Guests)`,
      message: `${req.user.name} shared event attendee catering, kit & accessibility details for "${task.deliverableTitle}".`,
      type: 'vendor',
      link: '/dashboard'
    });
  }

  const io = req.app.get('io');
  io?.to(`vendorTask:${task._id}`).emit('vendor:message', { taskId: task._id, message: savedMsg });
  io?.to(`vendorTask:${task._id}`).emit('vendor:updated', task);

  res.status(201).json({
    success: true,
    dispatchedCount: totalGuests,
    logisticsSummary: { totalGuests, dietaryCounts, kitSizeCounts, accessibilityNotes },
    message: savedMsg,
    task
  });
});

export const respondToVendorAssignment = asyncHandler(async (req, res) => {
  const { decision, notes = '' } = req.body || {};
  if (!['accept', 'decline'].includes(decision)) {
    throw new ApiError(400, 'Decision must be either "accept" or "decline".');
  }

  const task = await VendorTask.findById(req.params.id).populate('event', 'title');
  if (!task) throw new ApiError(404, 'Vendor contract or RFP assignment not found.');

  const isVendor = String(task.vendor || '') === String(req.user._id);
  if (!isVendor && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the assigned vendor can accept or decline this contract.');
  }

  const acceptance = decision === 'accept' ? 'accepted' : 'declined';
  task.vendorAcceptanceStatus = acceptance;
  task.vendorRespondedAt = new Date();
  task.vendorResponseNote = String(notes || '').trim();
  if (acceptance === 'accepted' && task.status === 'pending') {
    task.status = 'in_progress';
  }
  task.messages.push({
    sender: req.user._id,
    senderName: req.user.organization || req.user.name,
    senderRole: req.user.role,
    text:
      acceptance === 'accepted'
        ? `Vendor ACCEPTED contract & SOW terms.${notes ? ` Note: ${notes}` : ''}`
        : `Vendor DECLINED assignment.${notes ? ` Reason: ${notes}` : ''}`
  });
  await task.save();

  await Notification.create({
    user: task.organizer,
    title: `Vendor ${acceptance === 'accepted' ? 'Accepted' : 'Declined'} Contract`,
    message: `${task.companyName} ${acceptance} "${task.deliverableTitle}" (${task.event?.title || 'Event'}).`,
    type: 'vendor',
    link: '/dashboard'
  });

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: acceptance === 'accepted' ? 'VENDOR_CONTRACT_ACCEPTED' : 'VENDOR_CONTRACT_DECLINED',
    targetType: 'VendorTask',
    targetId: task._id.toString(),
    details: `${task.companyName} ${acceptance} ${task.deliverableTitle}`
  });

  const io = req.app.get('io');
  io?.to(`vendorTask:${task._id}`).emit('vendor:updated', task);

  res.json({ success: true, task });
});

export const requestVendorTaskPayout = asyncHandler(async (req, res) => {
  const { vendorInvoiceRef = '', notes = '' } = req.body || {};
  const task = await VendorTask.findById(req.params.id).populate('event', 'title');
  if (!task) throw new ApiError(404, 'Vendor contract not found.');

  const isVendor = String(task.vendor || '') === String(req.user._id);
  if (!isVendor && req.user.role !== ROLES.SUPER_ADMIN) {
    throw new ApiError(403, 'Only the assigned vendor can request payout release.');
  }
  if (task.paymentStatus === 'settled' || task.rfpStatus === 'released') {
    throw new ApiError(400, 'Payout for this contract has already been settled.');
  }
  if (task.contractType === 'exhibitor_booth' || task.contractType === 'sponsor_inbound') {
    throw new ApiError(400, 'Exhibition booth contracts are inbound payments rather than vendor payouts.');
  }
  if (task.contractType === 'rfp_escrow' && !['escrow_funded', 'delivered', 'revision_requested'].includes(task.rfpStatus)) {
    throw new ApiError(400, 'Organizer must fund escrow before payout release can be requested.');
  }

  task.payoutRequestStatus = 'requested';
  task.payoutRequestedAt = new Date();
  task.vendorInvoiceRef = String(vendorInvoiceRef || task.invoiceNumber || `VINV-${Date.now().toString().slice(-5)}`).trim();
  if (task.contractType === 'rfp_escrow' && task.rfpStatus === 'escrow_funded') {
    task.rfpStatus = 'delivered';
  }
  task.status = 'submitted';
  task.milestoneProgress = 100;
  task.messages.push({
    sender: req.user._id,
    senderName: req.user.organization || req.user.name,
    senderRole: req.user.role,
    text: `Vendor requested payout release (Invoice Ref: ${task.vendorInvoiceRef}).${notes ? ` Notes: ${notes}` : ''}`
  });
  await task.save();

  const admins = await User.find({ role: ROLES.SUPER_ADMIN }).select('_id');
  const notifyUsers = [task.organizer, ...admins.map((a) => a._id)].filter(Boolean);
  if (notifyUsers.length) {
    await Notification.insertMany(
      notifyUsers.map((uid) => ({
        user: uid,
        title: `Vendor Payment Release Requested (${task.vendorInvoiceRef})`,
        message: `${task.companyName} requested payout for "${task.deliverableTitle}" (${formatINRSimple(task.clearedPayoutAmount || task.netPayableAmount || task.sponsorshipValue)}).`,
        type: 'vendor',
        link: '/dashboard'
      }))
    );
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'VENDOR_PAYOUT_REQUESTED',
    targetType: 'VendorTask',
    targetId: task.vendorInvoiceRef,
    details: `${task.companyName} requested payout release for ${task.deliverableTitle}`
  });

  const io = req.app.get('io');
  io?.to(`vendorTask:${task._id}`).emit('vendor:updated', task);

  res.json({ success: true, task });
});
