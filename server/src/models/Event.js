import mongoose from 'mongoose';

const seatSectionSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    tierName: { type: String, required: true, trim: true },
    color: { type: String, default: 'cyan' },
    price: { type: Number, required: true, min: 0 },
    rowLabels: [{ type: String }],
    seatsPerRow: { type: Number, default: 10, min: 1, max: 40 }
  },
  { _id: true }
);

const ticketTierSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    price: { type: Number, required: true, min: 0 },
    capacity: { type: Number, required: true, min: 1 },
    sold: { type: Number, default: 0, min: 0 },
    perks: [{ type: String }],
    color: { type: String, default: 'cyan' }
  },
  { _id: true }
);

const sessionSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true },
    speakerName: { type: String, default: 'TBA' },
    speakerRole: { type: String, default: '' },
    track: { type: String, default: 'Main Stage' },
    room: { type: String, default: 'Hall A' },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    description: { type: String, default: '' },
    tags: [{ type: String }]
  },
  { _id: true }
);

const sponsorSchema = new mongoose.Schema(
  {
    vendorUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    name: { type: String, required: true },
    tier: { type: String, enum: ['platinum', 'gold', 'silver', 'bronze', 'partner'], default: 'gold' },
    boothNumber: { type: String, default: 'B-101' },
    tagline: { type: String, default: '' }
  },
  { _id: true }
);

const eventSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 140 },
    slug: { type: String, unique: true, index: true },
    tagline: { type: String, trim: true, maxlength: 200, default: '' },
    description: { type: String, required: true },
    category: {
      type: String,
      trim: true,
      maxlength: 80,
      default: 'AI & Tech'
    },
    mode: { type: String, enum: ['in-person'], default: 'in-person' },
    status: {
      type: String,
      enum: ['draft', 'scheduled', 'published', 'cutoff', 'live', 'completed', 'settled', 'cancelled'],
      default: 'published',
      index: true
    },
    publishedAt: { type: Date, default: null },
    moderationStatus: {
      type: String,
      enum: ['approved', 'pending_review', 'flagged'],
      default: 'approved'
    },
    featured: { type: Boolean, default: false },
    coverGradient: {
      type: String,
      default: 'from-indigo-500/25 via-slate-800/40 to-teal-500/25'
    },
    coverImage: { type: String, default: '/images/events/ai-summit-bengaluru.jpg' },
    organizer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    venue: {
      name: { type: String, trim: true, default: '' },
      city: { type: String, trim: true, default: '' },
      country: { type: String, trim: true, default: 'India' },
      address: { type: String, trim: true, default: '' },
      streamUrl: { type: String, trim: true, default: '' }
    },
    tags: [{ type: String, trim: true }],
    promoCodes: [
      {
        code: { type: String, uppercase: true, trim: true },
        title: { type: String, trim: true, default: '' },
        description: { type: String, trim: true, default: '' },
        discountType: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
        discountValue: { type: Number, min: 0 },
        discountPercent: { type: Number, min: 0, max: 100 },
        minBookingAmount: { type: Number, default: 0, min: 0 },
        maxDiscountAmount: { type: Number, default: 0, min: 0 },
        maxUses: { type: Number, default: 100, min: 1 },
        perUserLimit: { type: Number, default: 1, min: 1 },
        usedCount: { type: Number, default: 0, min: 0 },
        totalDiscountGranted: { type: Number, default: 0, min: 0 },
        usedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
        redemptions: [
          {
            user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
            payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment' },
            discountAmount: { type: Number, default: 0 },
            redeemedAt: { type: Date, default: Date.now }
          }
        ],
        startsAt: { type: Date },
        expiresAt: { type: Date },
        active: { type: Boolean, default: true }
      }
    ],
    waitlist: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        name: { type: String, trim: true, default: '' },
        email: { type: String, trim: true, lowercase: true, default: '' },
        tierName: { type: String, trim: true, default: '' },
        seatsRequested: { type: Number, default: 1, min: 1, max: 4 },
        notified: { type: Boolean, default: false },
        notifiedAt: { type: Date },
        createdAt: { type: Date, default: Date.now }
      }
    ],
    ticketTiers: [ticketTierSchema],
    seatMap: {
      enabled: { type: Boolean, default: false },
      stageLabel: { type: String, default: '' },
      layoutType: { type: String, trim: true, default: 'custom' },
      sections: [seatSectionSchema],
      bookedSeats: [{ type: String }]
    },
    agenda: [sessionSchema],
    sponsors: [sponsorSchema],
    aiMetadata: {
      generatedByAI: { type: Boolean, default: false },
      demandScore: { type: Number, default: 84 },
      recommendedPriceMultiplier: { type: Number, default: 1.0 },
      sentimentScore: { type: Number, default: 92 },
      riskChecklist: [{ type: String }],
      highlights: [{ type: String }]
    },
    stats: {
      views: { type: Number, default: 0 },
      bookmarks: { type: Number, default: 0 },
      checkIns: { type: Number, default: 0 }
    }
  },
  { timestamps: true }
);

eventSchema.virtual('totalCapacity').get(function getTotalCapacity() {
  return (this.ticketTiers || []).reduce((acc, t) => acc + t.capacity, 0);
});

eventSchema.virtual('totalSold').get(function getTotalSold() {
  return (this.ticketTiers || []).reduce((acc, t) => acc + t.sold, 0);
});

eventSchema.set('toJSON', { virtuals: true });
eventSchema.set('toObject', { virtuals: true });

eventSchema.index({ moderationStatus: 1, status: 1, endDate: 1, featured: -1, startDate: 1 });
eventSchema.index({ organizer: 1, status: 1, createdAt: -1 });
eventSchema.index({ status: 1, publishedAt: 1 });

export const Event = mongoose.model('Event', eventSchema);
