import { Event } from '../models/Event.js';
import { User } from '../models/User.js';
import { StaffAssignment } from '../models/StaffAssignment.js';
import { VendorTask } from '../models/VendorTask.js';
import { PlatformConfig, getSingletonConfig } from '../models/PlatformConfig.js';
import { CommissionRule } from '../models/CommissionRule.js';
import { Ticket } from '../models/Ticket.js';
import { Payment } from '../models/Payment.js';
import { Poll } from '../models/Poll.js';
import { ROLES } from '../constants/roles.js';
import { ensureVendorPaymentProfile, recordVendorTaskSettlementInLedger } from '../services/vendorFinanceService.js';

/**
 * Idempotently upgrades legacy DB records to strictly in-person mode
 * and ensures pre-existing seeded non-BIEC venues are separated from Meridian Live India.
 */
export async function syncPlatformIsolationAndInPersonData() {
  // 1. Convert any legacy hybrid/virtual events to in-person venue events
  await Event.updateMany(
    { mode: { $ne: 'in-person' } },
    { $set: { mode: 'in-person', 'venue.streamUrl': '' } }
  );
  await Event.updateOne(
    { slug: 'indian-healthcare-medtech-symposium', 'venue.city': /online/i },
    {
      $set: {
        mode: 'in-person',
        venue: {
          name: 'HITEX Exhibition Centre',
          city: 'Hyderabad',
          country: 'India',
          address: 'Izzat Nagar, Madhapur, Hyderabad 500084',
          streamUrl: ''
        }
      }
    }
  );

  // 2. Bind Meridian Live India strictly to its Bengaluru BIEC venue & isolate other seeded org shows
  const meridian = await User.findOne({ organization: 'Meridian Live India', role: ROLES.ORGANIZER });
  if (!meridian) return;

  if (!meridian.assignedVenue?.name) {
    await User.updateOne(
      { _id: meridian._id },
      {
        $set: {
          assignedVenue: {
            name: 'Bengaluru International Exhibition Centre (BIEC)',
            city: 'Bengaluru',
            address: '10th Mile, Tumkur Road, Madavara, Bengaluru 562123'
          }
        }
      }
    );
  }

  const nonMeridianSlugs = [
    'mumbai-symphonic-classical-live-concert',
    'bengaluru-design-architecture-week',
    'bharat-founders-venture-conclave',
    'deccan-film-festival-gala-premiere',
    'indian-healthcare-medtech-symposium'
  ];
  const misboundCount = await Event.countDocuments({
    slug: { $in: nonMeridianSlugs },
    organizer: meridian._id
  });
  if (misboundCount === 0) return;

  let bkcOrg = await User.findOne({ email: 'bkc.organizer@eventra.in' });
  if (!bkcOrg) {
    bkcOrg = await User.create({
      name: 'Nikhil Deshpande',
      email: 'bkc.organizer@eventra.in',
      password: process.env.SEED_ORGANIZER_PASSWORD || process.env.SEED_DEFAULT_PASSWORD || 'Eventra@2026',
      role: ROLES.ORGANIZER,
      organizerId: 'ORG-BKC202',
      verificationStatus: 'approved',
      title: 'Executive Producer',
      organization: 'BKC Live Arts & Culture',
      assignedVenue: {
        name: 'Jio World Garden, BKC',
        city: 'Mumbai',
        address: 'Plot No. RG1A, Bandra Kurla Complex, Mumbai 400051'
      }
    });
  }

  let deccanOrg = await User.findOne({ email: 'deccan.organizer@eventra.in' });
  if (!deccanOrg) {
    deccanOrg = await User.create({
      name: 'Devika Rao',
      email: 'deccan.organizer@eventra.in',
      password: process.env.SEED_ORGANIZER_PASSWORD || process.env.SEED_DEFAULT_PASSWORD || 'Eventra@2026',
      role: ROLES.ORGANIZER,
      organizerId: 'ORG-DEC303',
      verificationStatus: 'approved',
      title: 'Managing Director',
      organization: 'Deccan & Bharat Conventions'
    });
  }

  const mumbaiEvents = await Event.find({
    slug: 'mumbai-symphonic-classical-live-concert',
    organizer: meridian._id
  }).select('_id');
  const deccanEvents = await Event.find({
    slug: {
      $in: [
        'bengaluru-design-architecture-week',
        'bharat-founders-venture-conclave',
        'deccan-film-festival-gala-premiere',
        'indian-healthcare-medtech-symposium'
      ]
    },
    organizer: meridian._id
  }).select('_id');

  const mumbaiIds = mumbaiEvents.map((e) => e._id);
  const deccanIds = deccanEvents.map((e) => e._id);

  if (mumbaiIds.length) {
    await Promise.all([
      Event.updateMany({ _id: { $in: mumbaiIds } }, { $set: { organizer: bkcOrg._id } }),
      StaffAssignment.updateMany({ event: { $in: mumbaiIds }, organizer: meridian._id }, { $set: { organizer: bkcOrg._id } }),
      VendorTask.updateMany({ event: { $in: mumbaiIds }, organizer: meridian._id }, { $set: { organizer: bkcOrg._id } })
    ]);
  }
  if (deccanIds.length) {
    await Promise.all([
      Event.updateMany({ _id: { $in: deccanIds } }, { $set: { organizer: deccanOrg._id } }),
      StaffAssignment.updateMany({ event: { $in: deccanIds }, organizer: meridian._id }, { $set: { organizer: deccanOrg._id } }),
      VendorTask.updateMany({ event: { $in: deccanIds }, organizer: meridian._id }, { $set: { organizer: deccanOrg._id } })
    ]);
  }

  // 3. Upgrade legacy exhibitor_booth seed tasks so vendors are contracted & paid by Organisers (never asked to pay work orders)
  await VendorTask.updateOne(
    { invoiceNumber: 'INV-BOOTH-100488', contractType: { $ne: 'service_payout' } },
    {
      $set: {
        contractType: 'service_payout',
        shopCategory: 'Stage AV & Keynote Production',
        packageTier: 'av_production',
        boothCode: 'WORK-P08',
        deliverableTitle: 'Bharat Mandapam Keynote Audio-Visual & Live Telemetry Rig',
        deliverableNotes: 'Hired by organiser for dual-screen keynote projection, confidence monitors, and live founder pitch timer.',
        status: 'pending',
        vendorAcceptanceStatus: 'pending',
        milestoneProgress: 0,
        stallRent: 150000,
        setupCost: 0,
        securityDeposit: 0,
        sponsorshipValue: 150000,
        invoiceNumber: 'INV-VEN-100488',
        gstAmount: 27000,
        tdsAmount: 15000,
        netPayableAmount: 162000,
        paymentStatus: 'unpaid'
      }
    }
  );
  await VendorTask.updateOne(
    { invoiceNumber: 'INV-BOOTH-100401', contractType: { $ne: 'service_payout' } },
    {
      $set: {
        contractType: 'service_payout',
        shopCategory: 'Cloud Kiosk & Live Demo Engineering',
        packageTier: 'av_production',
        boothCode: 'WORK-A04',
        deliverableTitle: 'BIEC Hall 1 Developer Stage Demo Infrastructure & Kiosk Setup',
        deliverableNotes: 'Organizer-funded technical stage showcase setup, high-density Wi-Fi drop, and live LED telemetry wall. Paid to vendor upon completion.',
        vendorAcceptanceStatus: 'accepted',
        stallRent: 66000,
        setupCost: 0,
        securityDeposit: 0,
        sponsorshipValue: 66000,
        invoiceNumber: 'INV-VEN-100401',
        gstAmount: 11880,
        tdsAmount: 6600,
        netPayableAmount: 71280,
        paymentStatus: 'settled',
        payoutRequestStatus: 'released'
      }
    }
  );

  // 4. Backfill dedicated proposal window on legacy open RFPs if missing
  await VendorTask.updateMany(
    {
      contractType: 'rfp_escrow',
      rfpStatus: { $in: ['open_rfp', 'bid_submitted'] },
      $or: [{ proposalDeadline: null }, { proposalDeadline: { $exists: false } }]
    },
    {
      $set: {
        proposalOpensAt: new Date(Date.now() - 3600_000),
        proposalDeadline: new Date(Date.now() + 7 * 86400_000)
      }
    }
  );

  // 5. Remove vendor subscription model while preserving Super Admin commission configuration
  await Promise.all([
    PlatformConfig.updateMany({}, { $set: { vendorPlans: [] } }),
    User.updateMany({ role: ROLES.VENDOR, partnerPlan: { $exists: true } }, { $unset: { partnerPlan: '' } })
  ]);

  // 6. Initialize default CommissionRule, VendorPaymentProfiles (₹0 registration fee), and backfill settled vendor contracts into Ledger
  const cfg = await getSingletonConfig();
  const hasDefaultRule = await CommissionRule.findOne({ scope: 'platform_default', isActive: true });
  if (!hasDefaultRule) {
    await CommissionRule.create({
      scope: 'platform_default',
      commissionType: cfg.vendorCommissionType || 'percentage',
      percentageRate: cfg.vendorFacilitationFeePercent ?? 4,
      percentageBps: Math.round((cfg.vendorFacilitationFeePercent ?? 4) * 100),
      fixedAmountPaise: cfg.vendorFixedCommissionPaise || 0,
      isActive: true,
      notes: 'Default platform-wide vendor commission policy'
    }).catch(() => {});
  }

  const allVendors = await User.find({ role: ROLES.VENDOR }).select('_id');
  for (const v of allVendors) {
    await ensureVendorPaymentProfile(v._id).catch(() => {});
  }

  const settledTasks = await VendorTask.find({
    vendor: { $ne: null },
    event: { $ne: null },
    $or: [{ paymentStatus: 'settled' }, { rfpStatus: 'released' }]
  }).populate('organizer', 'name email organization');
  for (const task of settledTasks) {
    await recordVendorTaskSettlementInLedger({
      task,
      utrReference: task.settlementReference || '',
      paymentMethod: 'bank_transfer',
      grossInr: task.contractType === 'rfp_escrow' ? (task.escrowAmount || task.sponsorshipValue) : (task.netPayableAmount || task.sponsorshipValue),
      sourceLabel: 'Historical Settled Vendor Contract'
    }).catch(() => {});
  }

  // 7. Drop legacy 1-RFP-per-event index if present so organizers can post multiple distinct category tenders cleanly
  await VendorTask.collection.dropIndex('event_1_contractType_1').catch(() => {});

  // 8. Safely remove exact zero-activity duplicate events created by prior double-clicks
  const candidateEvents = await Event.find({ status: { $ne: 'cancelled' } }).sort({ createdAt: 1 }).lean();
  const seenKeys = new Map();
  for (const ev of candidateEvents) {
    const key = `${String(ev.organizer)}|${String(ev.title || '').trim().toLowerCase()}|${new Date(ev.startDate).getTime()}|${new Date(ev.endDate).getTime()}`;
    if (!seenKeys.has(key)) {
      seenKeys.set(key, ev);
      continue;
    }
    const [ticketsCnt, paymentsCnt, vTasksCnt, staffCnt, pollsCnt] = await Promise.all([
      Ticket.countDocuments({ event: ev._id }),
      Payment.countDocuments({ event: ev._id }),
      VendorTask.countDocuments({ event: ev._id }),
      StaffAssignment.countDocuments({ event: ev._id }),
      Poll.countDocuments({ event: ev._id })
    ]);
    if (ticketsCnt + paymentsCnt + vTasksCnt + staffCnt + pollsCnt === 0) {
      await Event.deleteOne({ _id: ev._id }).catch(() => {});
    }
  }
}
