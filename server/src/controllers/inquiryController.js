import crypto from 'crypto';
import mongoose from 'mongoose';
import { ContactInquiry } from '../models/ContactInquiry.js';
import { Event } from '../models/Event.js';
import { User } from '../models/User.js';
import { Notification } from '../models/Notification.js';
import { AuditLog } from '../models/AuditLog.js';
import { ROLES } from '../constants/roles.js';
import { sendEmail } from '../services/emailService.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import { assertOrganizerOwnsEvent } from '../utils/organizerIsolation.js';

function populateInquiryQuery(query) {
  return query
    .populate('senderUser', 'name email role organization')
    .populate('relatedOrganizer', 'name email organization organizerId')
    .populate('relatedEvent', 'title startDate venue.city organizer');
}

export const getOrganizerInquiries = asyncHandler(async (req, res) => {
  const filter =
    req.user.role === ROLES.SUPER_ADMIN
      ? {}
      : {
          $or: [{ senderUser: req.user._id }, { relatedOrganizer: req.user._id }]
        };

  const inquiries = await populateInquiryQuery(ContactInquiry.find(filter).sort({ updatedAt: -1 }).limit(150));
  res.json({ success: true, inquiries });
});

export const createOrganizerInquiry = asyncHandler(async (req, res) => {
  const {
    eventId = '',
    topic = 'Organiser Escalation / Complaint',
    priority = 'high',
    reference = '',
    message
  } = req.body || {};

  const cleanMsg = String(message || '').trim();
  if (cleanMsg.length < 10) {
    throw new ApiError(400, 'Please describe the complaint or support issue clearly (at least 10 characters).');
  }

  let relatedEvent = null;
  if (eventId) {
    if (!mongoose.Types.ObjectId.isValid(eventId)) {
      throw new ApiError(400, 'Invalid eventId.');
    }
    const ev = await Event.findById(eventId).populate('organizer', 'organization organizerId');
    assertOrganizerOwnsEvent(req.user, ev, 'escalate complaints for this event');
    relatedEvent = ev;
  }

  const resolvedPriority = ['normal', 'high', 'urgent'].includes(priority) ? priority : 'high';
  const referenceId = `ESC-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const senderLabel = req.user.organization ? `${req.user.name} (${req.user.organization})` : req.user.name;

  const inquiry = await ContactInquiry.create({
    referenceId,
    source: 'organizer_escalation',
    priority: resolvedPriority,
    name: senderLabel,
    email: req.user.email,
    topic: String(topic || 'Organiser Escalation / Complaint').trim().slice(0, 80),
    reference: String(reference || relatedEvent?.title || '').trim().slice(0, 80),
    message: cleanMsg,
    senderUser: req.user._id,
    relatedOrganizer: relatedEvent?.organizer?._id || relatedEvent?.organizer || req.user._id,
    relatedEvent: relatedEvent?._id || undefined,
    status: 'open',
    messages: [
      {
        sender: req.user._id,
        senderName: senderLabel,
        senderRole: req.user.role,
        text: cleanMsg
      }
    ]
  });

  const admins = await User.find({ role: ROLES.SUPER_ADMIN }).select('_id');
  if (admins.length) {
    await Notification.insertMany(
      admins.map((adm) => ({
        user: adm._id,
        title: `Organiser Escalation [${resolvedPriority.toUpperCase()}] (${referenceId})`,
        message: `${senderLabel}: ${cleanMsg.slice(0, 120)}`,
        type: 'system',
        link: '/admin/dashboard'
      }))
    );
  }

  await AuditLog.create({
    actor: req.user._id,
    actorEmail: req.user.email,
    actorRole: req.user.role,
    action: 'ORGANIZER_COMPLAINT_ESCALATED',
    targetType: 'ContactInquiry',
    targetId: referenceId,
    details: `${senderLabel} opened escalation thread "${topic}"${relatedEvent ? ` for ${relatedEvent.title}` : ''}`
  });

  const populated = await populateInquiryQuery(ContactInquiry.findById(inquiry._id));
  req.app.get('io')?.emit('inquiry:created', populated);

  res.status(201).json({ success: true, inquiry: populated });
});

export const postInquiryMessage = asyncHandler(async (req, res) => {
  const { text } = req.body || {};
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    throw new ApiError(400, 'Reply message cannot be empty.');
  }

  const inquiry = await ContactInquiry.findById(req.params.id);
  if (!inquiry) throw new ApiError(404, 'Complaint or inquiry thread not found.');

  const isAdmin = req.user.role === ROLES.SUPER_ADMIN;
  const isAssignedOrg =
    req.user.role === ROLES.ORGANIZER &&
    (String(inquiry.relatedOrganizer || '') === String(req.user._id) ||
      String(inquiry.senderUser || '') === String(req.user._id));

  if (!isAdmin && !isAssignedOrg) {
    throw new ApiError(403, 'Not authorized to access this complaint resolution thread.');
  }

  const senderLabel = req.user.organization ? `${req.user.name} (${req.user.organization})` : req.user.name;
  inquiry.messages.push({
    sender: req.user._id,
    senderName: senderLabel,
    senderRole: req.user.role,
    text: cleanText
  });
  if (inquiry.status === 'open') {
    inquiry.status = 'in_progress';
  }
  await inquiry.save();

  const savedMsg = inquiry.messages[inquiry.messages.length - 1];
  const populated = await populateInquiryQuery(ContactInquiry.findById(inquiry._id));

  if (isAdmin && inquiry.relatedOrganizer) {
    await Notification.create({
      user: inquiry.relatedOrganizer,
      title: `Super Admin Reply on ${inquiry.referenceId}`,
      message: `${req.user.name}: ${cleanText.slice(0, 120)}`,
      type: 'system',
      link: '/organizer/dashboard'
    });
  } else if (!isAdmin) {
    const admins = await User.find({ role: ROLES.SUPER_ADMIN }).select('_id');
    if (admins.length) {
      await Notification.insertMany(
        admins.map((adm) => ({
          user: adm._id,
          title: `Organiser Reply on ${inquiry.referenceId}`,
          message: `${senderLabel}: ${cleanText.slice(0, 120)}`,
          type: 'system',
          link: '/admin/dashboard'
        }))
      );
    }
  }

  const io = req.app.get('io');
  io?.to(`inquiry:${inquiry._id}`).emit('inquiry:message', {
    inquiryId: String(inquiry._id),
    message: savedMsg
  });
  io?.to(`inquiry:${inquiry._id}`).emit('inquiry:updated', populated);

  res.status(201).json({ success: true, message: savedMsg, inquiry: populated });
});
