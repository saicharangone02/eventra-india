import mongoose from 'mongoose';

const guestDetailSchema = new mongoose.Schema(
  {
    seat: { type: String, trim: true, default: '' },
    fullName: { type: String, required: true, trim: true },
    email: { type: String, trim: true, default: '' },
    phone: { type: String, trim: true, default: '' },
    ageGroup: { type: String, trim: true, default: '26-35' },
    dietaryPreference: {
      type: String,
      enum: ['Veg', 'Non-Veg', 'Jain', 'Vegan', 'None'],
      default: 'Veg'
    },
    kitSize: {
      type: String,
      enum: ['XS', 'S', 'M', 'L', 'XL', 'XXL'],
      default: 'L'
    },
    accessibilityNeeds: { type: String, trim: true, default: 'None' },
    organizationOrRole: { type: String, trim: true, default: '' }
  },
  { _id: false }
);

const ticketSchema = new mongoose.Schema(
  {
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
    attendee: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tierId: { type: mongoose.Schema.Types.ObjectId, required: true },
    tierName: { type: String, required: true },
    seats: [{ type: String }],
    guestDetails: { type: [guestDetailSchema], default: [] },
    payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment' },
    quantity: { type: Number, default: 1, min: 1, max: 500 },
    isBulkBooking: { type: Boolean, default: false, index: true },
    bulkBatchId: { type: String, trim: true, default: '', index: true },
    bookedByOrganizerId: { type: String, trim: true, uppercase: true, default: '' },
    bulkOrganizationName: { type: String, trim: true, default: '' },
    unitPrice: { type: Number, required: true, min: 0 },
    discountAmount: { type: Number, default: 0 },
    totalPaid: { type: Number, required: true, min: 0 },
    promoCode: { type: String, default: '' },
    bookedByStaff: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    ticketCode: { type: String, required: true, unique: true, index: true },
    qrPayload: { type: String, required: true },
    status: { type: String, enum: ['pending_payment', 'confirmed', 'checked_in', 'cancelled'], default: 'confirmed' },
    cancelledAt: { type: Date },
    cancellationReason: { type: String, default: '' },
    refundStatus: {
      type: String,
      enum: ['none', 'requested', 'processing', 'refunded', 'no_refund_required'],
      default: 'none'
    },
    refundAmount: { type: Number, default: 0 },
    refundReference: { type: String, default: '' },
    refundInitiatedAt: { type: Date },
    refundCompletedAt: { type: Date },
    cancellationTimeline: [
      {
        stage: { type: String, trim: true },
        label: { type: String, trim: true },
        note: { type: String, trim: true, default: '' },
        timestamp: { type: Date, default: Date.now }
      }
    ],
    checkedInAt: { type: Date },
    checkedInBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    checkInGate: { type: String, default: '' },
    personalizedSessionIds: [{ type: mongoose.Schema.Types.ObjectId }]
  },
  { timestamps: true }
);

export const Ticket = mongoose.model('Ticket', ticketSchema);
