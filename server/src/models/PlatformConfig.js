import mongoose from 'mongoose';

const planSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    name: { type: String, required: true },
    price: { type: Number, required: true },
    billingCycle: { type: String, default: 'monthly' },
    commissionPercent: { type: Number, default: 5 },
    maxEvents: { type: Number, default: 3 },
    maxStaffPerEvent: { type: Number, default: 5 },
    features: [{ type: String }]
  },
  { _id: false }
);

const platformConfigSchema = new mongoose.Schema(
  {
    key: { type: String, unique: true, default: 'default' },
    platformName: { type: String, default: 'Eventra Enterprise India' },
    treasuryAccountName: { type: String, default: 'Eventra Master Escrow Treasury Pvt. Ltd.' },
    treasuryUpiId: { type: String, default: 'eventra.treasury@icici' },
    treasuryBankName: { type: String, default: 'ICICI Bank Corporate Escrow • Mumbai' },
    treasuryAccountNumberMasked: { type: String, default: 'XXXXXX8842' },
    treasuryIfsc: { type: String, default: 'ICIC0000004' },
    ticketPlatformCommissionPercent: { type: Number, default: 5, min: 0, max: 30 },
    ticketConvenienceFeePercent: { type: Number, default: 3, min: 0, max: 15 },
    vendorFacilitationFeePercent: { type: Number, default: 4, min: 0, max: 50 },
    vendorCommissionType: { type: String, enum: ['percentage', 'fixed'], default: 'percentage' },
    vendorFixedCommissionPaise: { type: Number, default: 0, min: 0 },
    vendorGatewayFeePercent: { type: Number, default: 2, min: 0, max: 10 },
    vendorMinPayoutInr: { type: Number, default: 100, min: 1 },
    gstRatePercent: { type: Number, default: 18, min: 0, max: 28 },
    requireKycForPartners: { type: Boolean, default: true },
    requireAdminEventApproval: { type: Boolean, default: true },
    organizerPlans: {
      type: [planSchema],
      default: [
        {
          key: 'starter',
          name: 'Starter Studio',
          price: 4999,
          billingCycle: 'monthly',
          commissionPercent: 5,
          maxEvents: 3,
          maxStaffPerEvent: 4,
          features: ['Up to 3 active events', 'Interactive venue seat map', 'QR gate check-in app', '5% ticket commission']
        },
        {
          key: 'pro',
          name: 'Pro Operations',
          price: 14999,
          billingCycle: 'monthly',
          commissionPercent: 3,
          maxEvents: 25,
          maxStaffPerEvent: 25,
          features: ['Up to 25 active events', 'AI Event Architect & Dynamic Pricing', 'Vendor contract & payout desk', '3% ticket commission']
        },
        {
          key: 'enterprise',
          name: 'Enterprise Summit',
          price: 39999,
          billingCycle: 'monthly',
          commissionPercent: 1.5,
          maxEvents: 999,
          maxStaffPerEvent: 200,
          features: ['Unlimited multi-city events', 'Priority escrow settlement (T+1)', 'Unlimited ground staff & gates', '1.5% ticket commission']
        }
      ]
    },
    vendorPlans: {
      type: [planSchema],
      default: []
    }
  },
  { timestamps: true }
);

export const PlatformConfig = mongoose.model('PlatformConfig', platformConfigSchema);

export async function getSingletonConfig() {
  let cfg = await PlatformConfig.findOne({ key: 'default' });
  if (!cfg) {
    cfg = await PlatformConfig.create({ key: 'default' });
  }
  return cfg;
}
