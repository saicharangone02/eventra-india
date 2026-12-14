import mongoose from 'mongoose';

const contractMessageSchema = new mongoose.Schema(
  {
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    senderName: { type: String, required: true, trim: true },
    senderRole: { type: String, required: true, trim: true },
    text: { type: String, required: true, trim: true, maxlength: 1500 },
    attachmentUrl: { type: String, trim: true, default: '' }
  },
  { timestamps: true }
);

const rfpProposalSchema = new mongoose.Schema(
  {
    vendor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    companyName: { type: String, required: true, trim: true },
    bidAmount: { type: Number, required: true, min: 1000 },
    proposedDays: { type: Number, default: 7, min: 1 },
    proposalNotes: { type: String, default: '', trim: true },
    sowClauses: { type: [String], default: [] },
    submittedAt: { type: Date, default: Date.now }
  },
  { _id: true }
);

const vendorTaskSchema = new mongoose.Schema(
  {
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
    vendor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    organizer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    companyName: { type: String, default: 'Open RFP — Accepting Bids' },
    contractType: {
      type: String,
      enum: ['exhibitor_booth', 'sponsor_inbound', 'service_payout', 'rfp_escrow'],
      default: 'rfp_escrow'
    },
    rfpStatus: {
      type: String,
      enum: ['none', 'open_rfp', 'bid_submitted', 'escrow_funded', 'delivered', 'revision_requested', 'released'],
      default: 'none',
      index: true
    },
    proposals: { type: [rfpProposalSchema], default: [] },
    sowClauses: { type: [String], default: [] },
    escrowAmount: { type: Number, default: 0 },
    platformCutAmount: { type: Number, default: 0 },
    clearedPayoutAmount: { type: Number, default: 0 },
    milestoneProgress: { type: Number, default: 0, min: 0, max: 100 },
    deliveryProofUrl: { type: String, default: '' },
    deliveryNotes: { type: String, default: '' },
    revisionFeedback: { type: String, default: '' },
    shopCategory: {
      type: String,
      default: 'Stage & Production Service'
    },
    packageTier: {
      type: String,
      enum: ['platinum', 'gold', 'silver', 'bronze', 'av_production', 'catering', 'security', 'exhibitor', 'food_stall', 'merch_shop', 'rfp_custom'],
      default: 'exhibitor'
    },
    boothCode: { type: String, default: 'VENDOR-01' },
    deliverableTitle: { type: String, required: true },
    deliverableNotes: { type: String, default: '' },
    status: { type: String, enum: ['pending', 'in_progress', 'submitted', 'approved'], default: 'pending' },
    dueDate: { type: Date },
    proposalOpensAt: { type: Date },
    proposalDeadline: { type: Date },
    stallRent: { type: Number, default: 35000 },
    setupCost: { type: Number, default: 15000 },
    securityDeposit: { type: Number, default: 0 },
    sponsorshipValue: { type: Number, default: 50000 },
    invoiceNumber: { type: String, default: '' },
    gstAmount: { type: Number, default: 0 },
    tdsAmount: { type: Number, default: 0 },
    netPayableAmount: { type: Number, default: 0 },
    paymentStatus: {
      type: String,
      enum: ['unpaid', 'invoice_sent', 'paid', 'payout_approved', 'settled'],
      default: 'invoice_sent'
    },
    settlementReference: { type: String, default: '' },
    settledAt: { type: Date },
    vendorAcceptanceStatus: {
      type: String,
      enum: ['pending', 'accepted', 'declined'],
      default: 'pending'
    },
    vendorRespondedAt: { type: Date },
    vendorResponseNote: { type: String, default: '' },
    payoutRequestStatus: {
      type: String,
      enum: ['none', 'requested', 'approved', 'released'],
      default: 'none'
    },
    payoutRequestedAt: { type: Date },
    vendorInvoiceRef: { type: String, default: '' },
    messages: { type: [contractMessageSchema], default: [] }
  },
  { timestamps: true }
);

export const VendorTask = mongoose.model('VendorTask', vendorTaskSchema);
