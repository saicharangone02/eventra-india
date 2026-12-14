import mongoose from 'mongoose';

const paymentSchema = new mongoose.Schema(
  {
    transactionId: { type: String, required: true, unique: true, index: true },
    gatewayOrderId: { type: String, index: true, default: '' },
    gatewayPaymentId: { type: String, default: '' },
    gatewaySignature: { type: String, default: '' },
    gatewayProvider: { type: String, enum: ['razorpay', 'eventra_gateway'], default: 'eventra_gateway' },
    paymentType: {
      type: String,
      enum: [
        'ticket_booking',
        'vendor_sponsorship',
        'vendor_payout',
        'organizer_plan',
        'vendor_plan',
        'organizer_payout'
      ],
      default: 'ticket_booking'
    },
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    ticket: { type: mongoose.Schema.Types.ObjectId, ref: 'Ticket' },
    vendorTask: { type: mongoose.Schema.Types.ObjectId, ref: 'VendorTask' },
    tierName: { type: String, required: true },
    seats: [{ type: String }],
    attendeeDetails: [
      {
        seat: { type: String, trim: true, default: '' },
        fullName: { type: String, trim: true },
        email: { type: String, trim: true, default: '' },
        phone: { type: String, trim: true, default: '' },
        ageGroup: { type: String, trim: true, default: '26-35' },
        dietaryPreference: { type: String, trim: true, default: 'Veg' },
        kitSize: { type: String, trim: true, default: 'L' },
        accessibilityNeeds: { type: String, trim: true, default: 'None' },
        organizationOrRole: { type: String, trim: true, default: '' }
      }
    ],
    quantity: { type: Number, required: true, min: 1 },
    subtotal: { type: Number, required: true, min: 0 },
    discountAmount: { type: Number, default: 0 },
    platformFee: { type: Number, default: 0 },
    platformCommission: { type: Number, default: 0 },
    organizerNetShare: { type: Number, default: 0 },
    taxAmount: { type: Number, default: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    collectedInto: { type: String, default: 'ADMIN_TREASURY' },
    settlementStatus: {
      type: String,
      enum: ['held_in_treasury', 'payout_requested', 'released_to_partner', 'direct_to_organizer', 'platform_revenue_only', 'refunded'],
      default: 'held_in_treasury',
      index: true
    },
    payoutReference: { type: String, default: '' },
    payoutReleasedAt: { type: Date },
    currency: { type: String, default: 'INR' },
    paymentMethod: {
      type: String,
      enum: ['razorpay', 'card', 'upi', 'cash', 'cash_counter', 'imps', 'neft', 'rtgs', 'netbanking', 'wallet', 'corporate'],
      default: 'razorpay'
    },
    staffMember: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    cashCollected: { type: Boolean, default: false },
    cashCollectedAt: { type: Date },
    cashConfirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    cardBrand: { type: String, default: 'UPI' },
    cardLast4: { type: String, default: '0000' },
    payerName: { type: String, default: '' },
    payerEmail: { type: String, default: '' },
    paymentStatus: {
      type: String,
      enum: ['succeeded', 'paid', 'pending', 'refunded', 'failed'],
      default: 'pending',
      index: true
    },
    failureReason: { type: String, default: '' },
    failedAt: { type: Date },
    refundStatus: {
      type: String,
      enum: ['none', 'requested', 'processing', 'refunded'],
      default: 'none',
      index: true
    },
    refundAmount: { type: Number, default: 0 },
    refundReference: { type: String, default: '' },
    refundRequestedAt: { type: Date },
    refundProcessedAt: { type: Date },
    statusTimeline: [
      {
        stage: { type: String, trim: true },
        label: { type: String, trim: true },
        note: { type: String, trim: true, default: '' },
        status: { type: String, default: 'completed' },
        timestamp: { type: Date, default: Date.now }
      }
    ],
    promoCode: { type: String, default: '' },
    refundReason: { type: String, default: '' },
    refundedAt: { type: Date },
    refundedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    paidAt: { type: Date }
  },
  { timestamps: true }
);

export const Payment = mongoose.model('Payment', paymentSchema);
