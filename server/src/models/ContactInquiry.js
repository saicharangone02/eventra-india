import mongoose from 'mongoose';

const inquiryMessageSchema = new mongoose.Schema(
  {
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    senderName: { type: String, required: true, trim: true },
    senderRole: { type: String, required: true, trim: true },
    text: { type: String, required: true, trim: true, maxlength: 2000 }
  },
  { timestamps: true }
);

const contactInquirySchema = new mongoose.Schema(
  {
    referenceId: { type: String, required: true, unique: true, index: true },
    source: {
      type: String,
      enum: ['contact_us', 'organizer_escalation'],
      default: 'contact_us',
      index: true
    },
    priority: {
      type: String,
      enum: ['normal', 'high', 'urgent'],
      default: 'normal'
    },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, lowercase: true, trim: true },
    topic: { type: String, default: 'General Support', trim: true, maxlength: 80 },
    reference: { type: String, default: '', trim: true, maxlength: 80 },
    message: { type: String, required: true, trim: true, maxlength: 3000 },
    senderUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    relatedOrganizer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    relatedEvent: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', index: true },
    status: {
      type: String,
      enum: ['open', 'in_progress', 'resolved'],
      default: 'open',
      index: true
    },
    adminNote: { type: String, default: '', trim: true, maxlength: 1000 },
    resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    resolvedAt: { type: Date },
    messages: { type: [inquiryMessageSchema], default: [] }
  },
  { timestamps: true }
);

export const ContactInquiry = mongoose.model('ContactInquiry', contactInquirySchema);
