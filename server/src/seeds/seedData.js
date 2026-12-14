import { connectDB, disconnectDB } from '../config/db.js';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { Event } from '../models/Event.js';
import { Ticket } from '../models/Ticket.js';
import { Payment } from '../models/Payment.js';
import { VendorTask } from '../models/VendorTask.js';
import { StaffAssignment } from '../models/StaffAssignment.js';
import { Interaction } from '../models/Interaction.js';
import { Poll } from '../models/Poll.js';
import { Notification } from '../models/Notification.js';
import { AuditLog } from '../models/AuditLog.js';
import { PlatformConfig } from '../models/PlatformConfig.js';
import { CommissionRule } from '../models/CommissionRule.js';
import { VendorPaymentProfile } from '../models/VendorPaymentProfile.js';
import { VendorTransaction } from '../models/VendorTransaction.js';
import { LedgerEntry } from '../models/LedgerEntry.js';
import { VendorPayout } from '../models/VendorPayout.js';
import { VendorRefund } from '../models/VendorRefund.js';
import { syncPlatformIsolationAndInPersonData } from '../utils/startupSync.js';
import { ROLES } from '../constants/roles.js';
import { createTicketCode, signQrPayload } from '../services/qrService.js';

function daysFromNow(days, hour = 9) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d;
}

function hoursFromNow(hours) {
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

async function seed() {
  await connectDB();

  console.log('[SEED] Clearing previous collections...');
  await Promise.all([
    User.deleteMany({}),
    Event.deleteMany({}),
    Ticket.deleteMany({}),
    Payment.deleteMany({}),
    VendorTask.deleteMany({}),
    StaffAssignment.deleteMany({}),
    Interaction.deleteMany({}),
    Poll.deleteMany({}),
    Notification.deleteMany({}),
    AuditLog.deleteMany({}),
    PlatformConfig.deleteMany({}),
    CommissionRule.deleteMany({}),
    VendorPaymentProfile.deleteMany({}),
    VendorTransaction.deleteMany({}),
    LedgerEntry.collection.drop().catch(() => {}),
    VendorPayout.deleteMany({}),
    VendorRefund.deleteMany({})
  ]);

  await PlatformConfig.create({ key: 'default' });

  const creds = env.credentials;
  const fallbackPass = creds.defaultPassword;
  if (!fallbackPass) {
    throw new Error('Missing SEED_DEFAULT_PASSWORD or role credential variables in .env before seeding.');
  }

  console.log('[SEED] Creating Indian platform accounts across 5 RBAC roles...');
  const users = await User.create([
    {
      name: 'Ananya Deshmukh',
      email: creds.adminEmail,
      password: creds.adminPassword || fallbackPass,
      role: ROLES.SUPER_ADMIN,
      title: 'VP of Platform Operations',
      organization: 'Eventra India Pvt. Ltd.',
      bio: 'Overseeing enterprise event governance, GST payment compliance, and platform reliability across India.',
      interests: ['Enterprise Governance', 'Payments', 'Platform Scale', 'Security'],
      skills: ['System Architecture', 'Compliance', 'Operations', 'Cloud Infrastructure']
    },
    {
      name: 'Rohan Kulkarni',
      email: creds.organizerEmail,
      password: creds.organizerPassword || fallbackPass,
      role: ROLES.ORGANIZER,
      organizerId: 'ORG-EVN101',
      verificationStatus: 'approved',
      kycSubmittedAt: daysFromNow(-20),
      kycReviewedAt: daysFromNow(-19),
      phone: '+91 98204 55110',
      kycDocuments: [
        { docType: 'Company PAN', docNumber: 'AABCM4821K', fileName: 'meridian-pan.pdf', verified: true },
        { docType: 'GSTIN Certificate', docNumber: '27AABCM4821K1Z5', fileName: 'meridian-gstin.pdf', verified: true },
        { docType: 'Cancelled Cheque', docNumber: 'HDFC-0001294', fileName: 'meridian-hdfc-cheque.pdf', verified: true }
      ],
      bankDetails: {
        accountHolderName: 'Meridian Live India Pvt Ltd',
        bankName: 'HDFC Bank Corporate',
        accountNumberMasked: 'XXXXXX4921',
        ifscCode: 'HDFC0000142',
        upiId: 'meridianlive@hdfcbank'
      },
      partnerPlan: { planKey: 'pro', planName: 'Pro Operations', status: 'active', billingCycle: 'monthly', pricePaid: 14999, validUntil: daysFromNow(25) },
      title: 'Director of Live Experiences',
      organization: 'Meridian Live India',
      assignedVenue: {
        name: 'Bengaluru International Exhibition Centre (BIEC)',
        city: 'Bengaluru',
        address: '10th Mile, Tumkur Road, Madavara, Bengaluru 562123'
      },
      bio: 'Producing flagship technology conferences at Bengaluru International Exhibition Centre (BIEC).',
      interests: ['AI & Tech', 'Live Production', 'Venue Management', 'Dynamic Pricing'],
      skills: ['Event Production', 'Sponsorship Strategy', 'Keynote Curation', 'Operations']
    },
    {
      name: 'Meera Iyer',
      email: creds.vendorEmail,
      password: creds.vendorPassword || fallbackPass,
      role: ROLES.VENDOR,
      verificationStatus: 'approved',
      kycSubmittedAt: daysFromNow(-18),
      kycReviewedAt: daysFromNow(-17),
      phone: '+91 99001 77432',
      kycDocuments: [
        { docType: 'Business PAN', docNumber: 'AAACR9023L', fileName: 'razorcloud-pan.pdf', verified: true },
        { docType: 'GSTIN Certificate', docNumber: '29AAACR9023L1Z2', fileName: 'razorcloud-gst.pdf', verified: true }
      ],
      bankDetails: {
        accountHolderName: 'RazorCloud India Technologies',
        bankName: 'ICICI Bank Business',
        accountNumberMasked: 'XXXXXX7310',
        ifscCode: 'ICIC0000047'
      },
      title: 'Head of Enterprise Partnerships',
      organization: 'RazorCloud India',
      bio: 'Managing brand pavilions, developer showcases, and sponsorship deliverables across major Indian summits.',
      interests: ['Cloud Infrastructure', 'Developer Relations', 'B2B Partnerships', 'Analytics'],
      skills: ['Partnerships', 'Enterprise Sales', 'Live Solutions', 'Cloud']
    },
    {
      name: 'Arjun Sharma',
      email: creds.attendeeEmail,
      password: creds.attendeePassword || fallbackPass,
      role: ROLES.ATTENDEE,
      title: 'Principal Product Engineer',
      organization: 'FinStack Bengaluru',
      bio: 'Building scalable payment systems, applied machine learning pipelines, and modern web applications.',
      interests: ['AI', 'Architecture', 'Design', 'Startups', 'Networking'],
      skills: ['Machine Learning', 'React', 'Node.js', 'System Design']
    },
    {
      name: 'Priya Nair',
      email: creds.priyaEmail,
      password: fallbackPass,
      role: ROLES.ATTENDEE,
      title: 'Managing Partner',
      organization: 'Malabar Ventures Mumbai',
      bio: 'Investing in early-stage Indian SaaS, fintech, and applied AI founders.',
      interests: ['Startup & VC', 'AI', 'Leadership', 'Fintech'],
      skills: ['Venture Capital', 'Go-To-Market', 'Fundraising', 'Strategy']
    },
    {
      name: 'Siddharth Verma',
      email: creds.siddharthEmail,
      password: fallbackPass,
      role: ROLES.ATTENDEE,
      title: 'Principal Design Director',
      organization: 'Studio Lotus New Delhi',
      bio: 'Leading architectural spatial design, product interfaces, and industrial craft.',
      interests: ['Design', 'Architecture', 'Product Craft', 'AI'],
      skills: ['UI/UX', 'Design Systems', 'Spatial Design', 'Prototyping']
    },
    {
      name: 'Kavya Reddy',
      email: creds.secondaryVendorEmail,
      password: fallbackPass,
      role: ROLES.VENDOR,
      verificationStatus: 'approved',
      kycSubmittedAt: daysFromNow(-14),
      kycReviewedAt: daysFromNow(-13),
      phone: '+91 98490 33821',
      kycDocuments: [
        { docType: 'MSME Udyam Certificate', docNumber: 'UDYAM-TS-02-0041920', fileName: 'cloudscale-udyam.pdf', verified: true },
        { docType: 'GSTIN Certificate', docNumber: '36AABCC3912M1Z8', fileName: 'cloudscale-gst.pdf', verified: true }
      ],
      bankDetails: {
        accountHolderName: 'CloudScale Stage & Acoustic AV',
        bankName: 'Axis Bank Corporate',
        accountNumberMasked: 'XXXXXX1189',
        ifscCode: 'UTIB0000105'
      },
      title: 'Solutions Evangelist',
      organization: 'CloudScale Hyderabad',
      bio: 'Helping Indian engineering teams scale high-throughput streaming and observability systems.',
      interests: ['Cloud', 'Architecture', 'Networking'],
      skills: ['DevRel', 'Kubernetes', 'Streaming', 'Public Speaking']
    },
    {
      name: 'Karan Malhotra',
      email: creds.pendingOrganizerEmail,
      password: fallbackPass,
      role: ROLES.ORGANIZER,
      verificationStatus: 'pending_review',
      kycSubmittedAt: daysFromNow(-1),
      phone: '+91 98102 66719',
      kycDocuments: [
        { docType: 'Company PAN', docNumber: 'AABCH8812N', fileName: 'horizon-pan.pdf', verified: false },
        { docType: 'GSTIN Certificate', docNumber: '07AABCH8812N1Z1', fileName: 'horizon-gstin.pdf', verified: false },
        { docType: 'Event Fire & Safety NOC', docNumber: 'DL-NOC-2026-441', fileName: 'dlf-arena-noc.pdf', verified: false }
      ],
      bankDetails: {
        accountHolderName: 'Horizon Live Experiences LLP',
        bankName: 'Kotak Mahindra Bank',
        accountNumberMasked: 'XXXXXX9034',
        ifscCode: 'KKBK0000172'
      },
      title: 'Managing Partner',
      organization: 'Horizon Live Experiences LLP',
      bio: 'Pending KYC verification for NCR Music & Startup Expo.',
      interests: ['Concerts', 'Startup Expos'],
      skills: ['Live Events']
    },
    {
      name: 'Nikhil Deshpande',
      email: 'bkc.organizer@eventra.in',
      password: creds.organizerPassword || fallbackPass,
      role: ROLES.ORGANIZER,
      organizerId: 'ORG-BKC202',
      verificationStatus: 'approved',
      kycSubmittedAt: daysFromNow(-16),
      kycReviewedAt: daysFromNow(-15),
      phone: '+91 98201 77400',
      kycDocuments: [
        { docType: 'Company PAN', docNumber: 'AABCB2219M', fileName: 'bkc-arts-pan.pdf', verified: true },
        { docType: 'GSTIN Certificate', docNumber: '27AABCB2219M1Z4', fileName: 'bkc-arts-gstin.pdf', verified: true }
      ],
      bankDetails: {
        accountHolderName: 'BKC Live Arts & Culture Pvt Ltd',
        bankName: 'ICICI Bank Corporate',
        accountNumberMasked: 'XXXXXX8812',
        ifscCode: 'ICIC0000106',
        upiId: 'bkclivearts@icici'
      },
      partnerPlan: { planKey: 'pro', planName: 'Pro Operations', status: 'active', billingCycle: 'monthly', pricePaid: 14999, validUntil: daysFromNow(28) },
      title: 'Executive Producer',
      organization: 'BKC Live Arts & Culture',
      assignedVenue: {
        name: 'Jio World Garden, BKC',
        city: 'Mumbai',
        address: 'Plot No. RG1A, Bandra Kurla Complex, Mumbai 400051'
      },
      bio: 'Curating flagship symphonic performances and open-air concerts in Mumbai BKC.',
      interests: ['Music & Culture', 'Symphonic Concerts'],
      skills: ['Stage Production', 'Venue Management']
    },
    {
      name: 'Devika Rao',
      email: 'deccan.organizer@eventra.in',
      password: creds.organizerPassword || fallbackPass,
      role: ROLES.ORGANIZER,
      organizerId: 'ORG-DEC303',
      verificationStatus: 'approved',
      kycSubmittedAt: daysFromNow(-12),
      kycReviewedAt: daysFromNow(-11),
      phone: '+91 98492 55310',
      kycDocuments: [
        { docType: 'Company PAN', docNumber: 'AABCD7714K', fileName: 'deccan-pan.pdf', verified: true },
        { docType: 'GSTIN Certificate', docNumber: '36AABCD7714K1Z2', fileName: 'deccan-gstin.pdf', verified: true }
      ],
      bankDetails: {
        accountHolderName: 'Deccan & Bharat Conventions Pvt Ltd',
        bankName: 'Axis Bank Corporate',
        accountNumberMasked: 'XXXXXX3391',
        ifscCode: 'UTIB0000214',
        upiId: 'deccanconventions@axisbank'
      },
      partnerPlan: { planKey: 'pro', planName: 'Pro Operations', status: 'active', billingCycle: 'monthly', pricePaid: 14999, validUntil: daysFromNow(28) },
      title: 'Managing Director',
      organization: 'Deccan & Bharat Conventions',
      bio: 'Producing premier startup conclaves, design weeks, and film festivals across India.',
      interests: ['Startup & VC', 'Design & Creative', 'Cinema'],
      skills: ['Conventions', 'Exhibitions']
    },
    {
      name: 'Vikram Singh',
      email: creds.staffEmail,
      password: creds.staffPassword || fallbackPass,
      role: ROLES.STAFF,
      phone: '+91 98450 11223',
      title: 'Gate Check-In Officer',
      organization: 'Meridian Live Operations',
      bio: 'On-ground QR gate verification and delegate entry lead at BIEC Bengaluru.',
      interests: ['Venue Operations', 'Crowd Flow'],
      skills: ['QR Gate Ops', 'Hospitality']
    },
    {
      name: 'Anita Nair',
      email: creds.secondaryStaffEmail,
      password: fallbackPass,
      role: ROLES.STAFF,
      phone: '+91 98201 44556',
      title: 'VIP Concierge Lead',
      organization: 'BKC Live Arts Operations',
      bio: 'Managing VIP lounge hospitality and artist green-room access in Mumbai.',
      interests: ['VIP Hospitality', 'Stage Coordination'],
      skills: ['Concierge', 'Gate Operations']
    }
  ]);

  const [admin, organizer, vendor, attendee, priya, siddharth, kavya, pendingOrg, mumbaiOrganizer, deccanOrganizer, staffLead, staffVip] = users;
  await Promise.all([
    User.updateOne({ _id: staffLead._id }, { $set: { employedBy: organizer._id } }),
    User.updateOne({ _id: staffVip._id }, { $set: { employedBy: mumbaiOrganizer._id } })
  ]);

  console.log('[SEED] Creating Indian events and live shows with cover photography & seat layouts...');
  const events = await Event.create([
    {
      title: 'India AI & Cloud Summit 2026',
      slug: 'india-ai-cloud-summit-2026',
      tagline: 'Enterprise AI Architecture, Cloud Infrastructure & Engineering Leadership.',
      description: 'Join 1,200+ principal engineers, CTOs, and AI researchers at Bengaluru International Exhibition Centre for two days of keynotes, production architecture sessions, and curated executive roundtables.',
      category: 'AI & Tech',
      mode: 'in-person',
      status: 'live',
      featured: true,
      coverImage: '/images/events/ai-summit-bengaluru.jpg',
      coverGradient: 'from-indigo-500/25 via-slate-900/40 to-teal-500/25',
      organizer: organizer._id,
      startDate: hoursFromNow(-2),
      endDate: hoursFromNow(8),
      venue: {
        name: 'Bengaluru International Exhibition Centre (BIEC)',
        city: 'Bengaluru',
        country: 'India',
        address: '10th Mile, Tumkur Road, Madavara, Bengaluru 562123'
      },
      tags: ['AI', 'Cloud', 'Engineering', 'Architecture', 'Bengaluru'],
      promoCodes: [
        { code: 'INDIA20', title: 'India Summit Special', description: 'Flat 20% instant discount on summit passes', discountPercent: 20 },
        { code: 'TECHBLR15', title: 'Bengaluru Tech Privilege', description: 'Save 15% on Bengaluru engineering passes', discountPercent: 15 },
        { code: 'WELCOME10', title: 'First Booking Bonus', description: '10% instant welcome discount', discountPercent: 10 }
      ],
      ticketTiers: [
        {
          name: 'Student & Builder Pass',
          description: 'Full in-person access to engineering tracks, developer booths, and demo zone.',
          price: 1499,
          capacity: 500,
          sold: 382,
          perks: ['All Engineering Tracks', 'Expo Hall Access', 'Summit Badge'],
          color: 'cyan'
        },
        {
          name: 'Delegate In-Person Pass',
          description: 'Access to Main Stage, Engineering Tracks, Expo Hall, and lunch.',
          price: 4999,
          capacity: 300,
          sold: 248,
          perks: ['All Tracks & Workshops', 'Luncheon & Coffee', 'Schedule Builder'],
          color: 'violet'
        },
        {
          name: 'Executive VIP Pass',
          description: 'Reserved front-row seating, speaker dinner, and CXO lounge.',
          price: 12999,
          capacity: 80,
          sold: 67,
          perks: ['CXO Lounge Access', 'Speaker Dinner', 'Priority QR Gate', 'Reserved Seats'],
          color: 'amber'
        }
      ],
      seatMap: {
        enabled: true,
        stageLabel: 'BIEC GRAND AUDITORIUM STAGE',
        layoutType: 'conference',
        sections: [
          { name: 'Executive VIP', tierName: 'Executive VIP Pass', color: 'amber', price: 12999, rowLabels: ['A', 'B'], seatsPerRow: 8 },
          { name: 'Delegate Prime', tierName: 'Delegate In-Person Pass', color: 'cyan', price: 4999, rowLabels: ['C', 'D', 'E'], seatsPerRow: 10 }
        ],
        bookedSeats: ['A1', 'A2', 'A5', 'C3', 'C4', 'D6']
      },
      agenda: [
        {
          title: 'Opening Keynote: Sovereign & Enterprise AI at Scale',
          speakerName: 'Dr. Vikramaditya Rao',
          speakerRole: 'Chief Technology Officer, BharatCloud',
          track: 'Main Stage',
          room: 'BIEC Hall 1',
          startTime: '09:30',
          endTime: '10:30',
          description: 'Building resilient, cost-efficient AI inference systems tailored for Indian enterprise scale.',
          tags: ['AI', 'Architecture', 'Keynote']
        },
        {
          title: 'High-Throughput Payment & UPI Ledgers in Node.js',
          speakerName: 'Arjun Sharma',
          speakerRole: 'Principal Engineer, FinStack Bengaluru',
          track: 'Engineering Track',
          room: 'Auditorium B',
          startTime: '10:45',
          endTime: '11:45',
          description: 'Zero-downtime database patterns, idempotency, and real-time settlement observability.',
          tags: ['Architecture', 'Node.js', 'Engineering']
        },
        {
          title: 'Venture Capital Panel: India SaaS & DeepTech 2026',
          speakerName: 'Priya Nair',
          speakerRole: 'Managing Partner, Malabar Ventures',
          track: 'Leadership Track',
          room: 'Executive Forum',
          startTime: '10:45',
          endTime: '11:45',
          description: 'Capital allocation trends across enterprise AI, fintech infrastructure, and manufacturing.',
          tags: ['Startup & VC', 'Leadership']
        },
        {
          title: 'Design Systems & Accessibility for Multilingual India',
          speakerName: 'Siddharth Verma',
          speakerRole: 'Principal Design Director, Studio Lotus',
          track: 'Design Track',
          room: 'Studio C',
          startTime: '13:30',
          endTime: '15:00',
          description: 'Crafting fast, legible, localized product interfaces for next-billion users.',
          tags: ['Design', 'UI/UX', 'React']
        }
      ],
      sponsors: [
        { vendorUser: vendor._id, name: 'RazorCloud India', tier: 'platinum', boothNumber: 'P-01', tagline: 'Enterprise Cloud & Payment Infrastructure' }
      ],
      aiMetadata: {
        generatedByAI: true,
        demandScore: 94,
        recommendedPriceMultiplier: 1.18,
        sentimentScore: 96,
        riskChecklist: ['Dual-CDN stream failover active', 'Priority QR lanes staffed', 'Hall capacity alerts active'],
        highlights: ['86% occupancy — Peak demand window', '96% delegate satisfaction score']
      },
      stats: { views: 4820, bookmarks: 614, checkIns: 112 }
    },
    {
      title: 'Mumbai Symphonic & Classical Live Concert',
      slug: 'mumbai-symphonic-classical-live-concert',
      tagline: 'An Open-Air Evening of Hindustani Classical Fusion & Philharmonic Orchestra.',
      description: 'Experience a 45-piece symphonic orchestra alongside acclaimed classical vocalists under the open sky at Jio World Garden, Bandra Kurla Complex, Mumbai.',
      category: 'Music & Culture',
      mode: 'in-person',
      status: 'published',
      featured: true,
      coverImage: '/images/events/mumbai-concert.jpg',
      coverGradient: 'from-amber-500/25 via-slate-900/45 to-indigo-500/25',
      organizer: mumbaiOrganizer._id,
      startDate: daysFromNow(4, 19),
      endDate: daysFromNow(4, 22),
      venue: {
        name: 'Jio World Garden, BKC',
        city: 'Mumbai',
        country: 'India',
        address: 'Plot No. RG1A, Bandra Kurla Complex, Mumbai 400051'
      },
      tags: ['Concert', 'Music', 'Mumbai', 'Live', 'Orchestra'],
      promoCodes: [
        { code: 'MUMBAI15', title: 'BKC Concert Saver', description: 'Flat 15% off on Mumbai concert seating', discountPercent: 15 },
        { code: 'INDIA20', title: 'Festival Opening Offer', description: 'Save 20% on Orchestra & Pavilion passes', discountPercent: 20 },
        { code: 'WELCOME10', title: 'Welcome Privilege', description: '10% instant savings on booking', discountPercent: 10 }
      ],
      ticketTiers: [
        { name: 'Silver Pavilion', description: 'Elevated terrace seating with clear acoustic projection.', price: 2499, capacity: 120, sold: 24, perks: ['Terrace View'], color: 'violet' },
        { name: 'Gold Orchestra', description: 'Center lawn acoustic sweet-spot seating.', price: 5999, capacity: 140, sold: 32, perks: ['Center Seating', 'Complimentary Refreshments'], color: 'cyan' },
        { name: 'Platinum Front Lounge', description: 'Rows A–B plush front-stage seating and VIP hospitality.', price: 14999, capacity: 40, sold: 14, perks: ['Rows A-B Front Stage', 'VIP Lounge Dining', 'Valet Parking'], color: 'amber' }
      ],
      seatMap: {
        enabled: true,
        stageLabel: 'JIO WORLD GRAND CONCERT STAGE',
        layoutType: 'theater',
        sections: [
          { name: 'Platinum Front Lounge', tierName: 'Platinum Front Lounge', color: 'amber', price: 14999, rowLabels: ['A', 'B'], seatsPerRow: 10 },
          { name: 'Gold Orchestra', tierName: 'Gold Orchestra', color: 'cyan', price: 5999, rowLabels: ['C', 'D', 'E', 'F'], seatsPerRow: 12 },
          { name: 'Silver Pavilion', tierName: 'Silver Pavilion', color: 'violet', price: 2499, rowLabels: ['G', 'H'], seatsPerRow: 12 }
        ],
        bookedSeats: ['A4', 'A5', 'A6', 'B2', 'B3', 'C5', 'C6', 'C7', 'D4', 'D8', 'E6', 'E7', 'G3', 'G4']
      },
      agenda: [
        {
          title: 'Gates Open & Acoustic Prelude',
          speakerName: 'Chamber Ensemble',
          speakerRole: 'BKC Resident Musicians',
          track: 'Main Stage',
          room: 'Jio World Garden',
          startTime: '18:30',
          endTime: '19:30',
          description: 'Guest arrival, hospitality lounge service, and instrumental prelude.',
          tags: ['Music', 'Live']
        },
        {
          title: 'Symphonic & Classical Fusion Finale',
          speakerName: 'Maestro Raghavendra & Orchestra',
          speakerRole: '45-Piece Philharmonic',
          track: 'Main Stage',
          room: 'Jio World Garden',
          startTime: '19:30',
          endTime: '22:00',
          description: 'Full live orchestral concert under the Mumbai skyline.',
          tags: ['Concert', 'Performance']
        }
      ],
      aiMetadata: {
        generatedByAI: false,
        demandScore: 95,
        recommendedPriceMultiplier: 1.15,
        sentimentScore: 97,
        riskChecklist: ['Acoustic calibration complete', 'Dedicated ushers stationed at Gates 1-4'],
        highlights: ['Interactive Venue Seating Live', '97% guest rating']
      },
      stats: { views: 5410, bookmarks: 790, checkIns: 18 }
    },
    {
      title: 'Bengaluru Design & Architecture Week',
      slug: 'bengaluru-design-architecture-week',
      tagline: 'Contemporary Spatial Design, Digital Craft & Material Innovation.',
      description: 'An exhibition and conference uniting India’s leading architects, product designers, and creative directors at the Shangri-La Grand Ballroom, Bengaluru.',
      category: 'Design & Creative',
      mode: 'in-person',
      status: 'published',
      featured: true,
      coverImage: '/images/events/design-week-bengaluru.jpg',
      coverGradient: 'from-teal-500/25 via-slate-900/45 to-amber-500/20',
      organizer: deccanOrganizer._id,
      startDate: daysFromNow(14, 10),
      endDate: daysFromNow(15, 19),
      venue: {
        name: 'Shangri-La Grand Ballroom',
        city: 'Bengaluru',
        country: 'India',
        address: '56-6B, Palace Road, Vasanth Nagar, Bengaluru 560052'
      },
      tags: ['Design', 'Architecture', 'Exhibition', 'Bengaluru'],
      promoCodes: [
        { code: 'DESIGN20', title: 'Studio Creator Pass', description: 'Flat 20% off on Design Week passes', discountPercent: 20 },
        { code: 'EARLYBIRD15', title: 'Early Bird Saver', description: 'Save 15% on Ballroom seating reservations', discountPercent: 15 },
        { code: 'WELCOME10', title: 'First Booking Bonus', description: '10% instant welcome discount', discountPercent: 10 }
      ],
      ticketTiers: [
        { name: 'Studio Pass', description: 'Access to all keynotes and design exhibition gallery.', price: 3499, capacity: 250, sold: 164, perks: ['All Design Keynotes', 'Exhibition Floor', 'Portfolio Reviews'], color: 'violet' },
        { name: 'Patron VIP Pass', description: 'Includes private workshop and curators dinner.', price: 7999, capacity: 60, sold: 41, perks: ['Masterclass Workshop', 'Curators Dinner', 'VIP Lounge'], color: 'amber' }
      ],
      seatMap: {
        enabled: true,
        stageLabel: 'GRAND BALLROOM EXHIBITION STAGE',
        layoutType: 'theater',
        sections: [
          { name: 'Patron VIP', tierName: 'Patron VIP Pass', color: 'amber', price: 7999, rowLabels: ['A'], seatsPerRow: 8 },
          { name: 'Studio Floor', tierName: 'Studio Pass', color: 'cyan', price: 3499, rowLabels: ['B', 'C', 'D'], seatsPerRow: 10 }
        ],
        bookedSeats: ['A3', 'A4', 'B5', 'B6', 'C2']
      },
      agenda: [
        {
          title: 'Designing Calm, High-Craft Digital Products',
          speakerName: 'Siddharth Verma',
          speakerRole: 'Principal Design Director, Studio Lotus',
          track: 'Main Stage',
          room: 'Grand Ballroom',
          startTime: '10:00',
          endTime: '11:15',
          description: 'Typography, hierarchy, and restraint in modern enterprise interfaces.',
          tags: ['Design', 'UI/UX']
        }
      ],
      aiMetadata: {
        generatedByAI: true,
        demandScore: 88,
        recommendedPriceMultiplier: 1.08,
        sentimentScore: 93,
        riskChecklist: ['Exhibition lighting & AV calibrated', 'Wheelchair accessible ramps verified'],
        highlights: ['Strong design leadership turnout in Bengaluru']
      },
      stats: { views: 2910, bookmarks: 388, checkIns: 0 }
    },
    {
      title: 'Bharat Founders & Venture Conclave',
      slug: 'bharat-founders-venture-conclave',
      tagline: 'Connecting Growth-Stage Founders with Institutional Capital at Bharat Mandapam.',
      description: 'Curated pitch sessions, 1-on-1 investor office hours, and policy roundtables for Indian startups scaling globally from New Delhi.',
      category: 'Startup & VC',
      mode: 'in-person',
      status: 'published',
      featured: false,
      coverImage: '/images/events/founders-conclave-delhi.jpg',
      coverGradient: 'from-indigo-600/25 via-slate-900/45 to-amber-500/25',
      organizer: deccanOrganizer._id,
      startDate: daysFromNow(22, 9),
      endDate: daysFromNow(23, 17),
      venue: {
        name: 'Bharat Mandapam Convention Centre',
        city: 'New Delhi',
        country: 'India',
        address: 'Pragati Maidan, New Delhi 110001'
      },
      tags: ['Startup & VC', 'Founders', 'New Delhi', 'Fundraising'],
      promoCodes: [
        { code: 'FOUNDER20', title: 'Founder Circle Offer', description: 'Flat 20% off on Founder & Investor passes', discountPercent: 20 },
        { code: 'EARLYBIRD15', title: 'Early Bird Saver', description: 'Save 15% on Bharat Mandapam reservations', discountPercent: 15 },
        { code: 'WELCOME10', title: 'Welcome Privilege', description: '10% instant savings on booking', discountPercent: 10 }
      ],
      ticketTiers: [
        { name: 'Founder Pass', description: 'Pitch arena access, tactical workshops, and networking.', price: 2999, capacity: 220, sold: 118, perks: ['Investor Office Hours', 'Founder Mixer', 'Pitch Clinic'], color: 'emerald' },
        { name: 'LP & Investor Pass', description: 'Deal-flow lounge and private institutional dinner.', price: 9999, capacity: 75, sold: 52, perks: ['Curated Deal Book', 'Private Dinner', 'Dedicated Concierge'], color: 'amber' }
      ],
      seatMap: {
        enabled: true,
        stageLabel: 'BHARAT MANDAPAM PLENARY HALL',
        layoutType: 'conference',
        sections: [
          { name: 'Investor VIP', tierName: 'LP & Investor Pass', color: 'amber', price: 9999, rowLabels: ['A', 'B'], seatsPerRow: 8 },
          { name: 'Founder Floor', tierName: 'Founder Pass', color: 'cyan', price: 2999, rowLabels: ['C', 'D'], seatsPerRow: 10 }
        ],
        bookedSeats: ['A2', 'A3', 'B4', 'C6', 'D2']
      },
      agenda: [
        {
          title: 'Scaling Global SaaS & Fintech from India',
          speakerName: 'Priya Nair',
          speakerRole: 'Managing Partner, Malabar Ventures',
          track: 'Main Stage',
          room: 'Plenary Hall',
          startTime: '09:30',
          endTime: '10:45',
          description: 'Unit economics, enterprise governance, and international expansion metrics.',
          tags: ['Startup & VC', 'Fundraising']
        }
      ],
      aiMetadata: {
        generatedByAI: false,
        demandScore: 81,
        recommendedPriceMultiplier: 1.0,
        sentimentScore: 91,
        riskChecklist: ['Protocol & security check-in desks briefed'],
        highlights: ['High institutional LP participation']
      },
      stats: { views: 1940, bookmarks: 215, checkIns: 0 }
    },
    {
      title: 'Deccan Film Festival: Gala IMAX Premiere',
      slug: 'deccan-film-festival-gala-premiere',
      tagline: 'Special Screening & Director Conversation at Prasads Large Format Screen, Hyderabad.',
      description: 'Reserve exact recliner seats for the opening night gala premiere, followed by an on-stage conversation with the director and cinematography team.',
      category: 'Design & Creative',
      mode: 'in-person',
      status: 'published',
      featured: false,
      coverImage: '/images/events/cinema-premiere-hyderabad.jpg',
      coverGradient: 'from-amber-500/25 via-slate-900/45 to-indigo-600/25',
      organizer: deccanOrganizer._id,
      startDate: daysFromNow(8, 19),
      endDate: daysFromNow(8, 22),
      venue: {
        name: 'Prasads Large Format Screen 1',
        city: 'Hyderabad',
        country: 'India',
        address: 'NTR Marg, Hussain Sagar, Hyderabad 500063'
      },
      tags: ['Cinema', 'Film Festival', 'Hyderabad', 'Seats'],
      promoCodes: [
        { code: 'CINEMA10', title: 'Premiere Movie Saver', description: '10% instant discount on IMAX recliners', discountPercent: 10 },
        { code: 'GOLDVIP20', title: 'Director Gold Treat', description: 'Flat 20% off on gala premiere bookings', discountPercent: 20 },
        { code: 'EARLYBIRD15', title: 'Early Bird Saver', description: '15% off early ticket reservations', discountPercent: 15 }
      ],
      ticketTiers: [
        { name: 'Prime Recliner', description: 'Ergonomic stadium recliner seating.', price: 450, capacity: 96, sold: 26, perks: ['Large Format Screening'], color: 'cyan' },
        { name: 'Director Gold Row', description: 'Center sweet-spot luxury recliners with Q&A access.', price: 950, capacity: 32, sold: 12, perks: ['Center Gold Recliners', 'Director Q&A', 'Refreshment Combo'], color: 'amber' }
      ],
      seatMap: {
        enabled: true,
        stageLabel: '70MM LARGE FORMAT SCREEN',
        layoutType: 'theater',
        sections: [
          { name: 'Front Rows', tierName: 'Prime Recliner', color: 'violet', price: 390, rowLabels: ['A', 'B'], seatsPerRow: 10 },
          { name: 'Director Gold Row', tierName: 'Director Gold Row', color: 'amber', price: 950, rowLabels: ['C', 'D'], seatsPerRow: 10 },
          { name: 'Stadium Prime', tierName: 'Prime Recliner', color: 'cyan', price: 450, rowLabels: ['E', 'F'], seatsPerRow: 10 }
        ],
        bookedSeats: ['C4', 'C5', 'C6', 'D5', 'D6', 'E3', 'E4', 'F7', 'F8']
      },
      agenda: [
        {
          title: 'Opening Night Feature Screening & Filmmaker Q&A',
          speakerName: 'S. Rajamouli & Guest Panel',
          speakerRole: 'Feature Presentation (124 mins)',
          track: 'Main Stage',
          room: 'Screen 1',
          startTime: '19:15',
          endTime: '21:30',
          description: 'Dolby Atmos screening followed by audience Q&A.',
          tags: ['Cinema', 'Premiere']
        }
      ],
      aiMetadata: {
        generatedByAI: false,
        demandScore: 90,
        recommendedPriceMultiplier: 1.05,
        sentimentScore: 94,
        riskChecklist: ['Projection & audio calibration verified'],
        highlights: ['Center Gold Rows filling rapidly']
      },
      stats: { views: 3120, bookmarks: 440, checkIns: 0 }
    },
    {
      title: 'Indian Healthcare & MedTech Symposium',
      slug: 'indian-healthcare-medtech-symposium',
      tagline: 'Digital Diagnostics, Clinical AI & Hospital Infrastructure across India.',
      description: 'A national in-person symposium uniting hospital CIOs, biomedical researchers, and health-tech founders at HITEX Exhibition Centre, Hyderabad.',
      category: 'Health & Science',
      mode: 'in-person',
      status: 'published',
      featured: false,
      coverImage: '/images/events/medtech-symposium.jpg',
      coverGradient: 'from-teal-500/25 via-slate-900/45 to-indigo-500/25',
      organizer: deccanOrganizer._id,
      startDate: daysFromNow(11, 9),
      endDate: daysFromNow(11, 17),
      venue: {
        name: 'HITEX Exhibition Centre',
        city: 'Hyderabad',
        country: 'India',
        address: 'Izzat Nagar, Madhapur, Hyderabad 500084'
      },
      tags: ['MedTech', 'Healthcare', 'Conference', 'India'],
      promoCodes: [
        { code: 'MEDFREE', title: 'Clinician Grant Pass', description: '100% pass fee waiver for symposium delegates', discountPercent: 100 },
        { code: 'HEALTH20', title: 'MedTech Partner Offer', description: 'Flat 20% off on Industry Delegate passes', discountPercent: 20 },
        { code: 'WELCOME10', title: 'Welcome Privilege', description: '10% instant savings on booking', discountPercent: 10 }
      ],
      ticketTiers: [
        { name: 'Open Clinician Pass', description: 'Complimentary hall entry for doctors, researchers, and students.', price: 0, capacity: 1000, sold: 642, perks: ['Main Hall Access', 'Live Q&A', 'Medical Expo Floor'], color: 'cyan' },
        { name: 'Industry Delegate Pass', description: 'Includes hospital partnering tables and executive whitepaper.', price: 1299, capacity: 300, sold: 134, perks: ['Partnering Tables', 'Research Compendium'], color: 'emerald' }
      ],
      agenda: [
        {
          title: 'AI-Assisted Diagnostics in Tier-2 & Tier-3 Hospitals',
          speakerName: 'Dr. Kavitha Subramanian',
          speakerRole: 'Director of Clinical AI, Apollo Research',
          track: 'Main Stage',
          room: 'HITEX Hall 1',
          startTime: '09:30',
          endTime: '10:45',
          description: 'Scaling radiology and pathology triage across regional clinical networks.',
          tags: ['Science', 'Healthcare']
        }
      ],
      aiMetadata: {
        generatedByAI: true,
        demandScore: 79,
        recommendedPriceMultiplier: 1.0,
        sentimentScore: 90,
        riskChecklist: ['Multi-region broadcast edge nodes verified'],
        highlights: ['Wide participation from medical institutions across India']
      },
      stats: { views: 2150, bookmarks: 310, checkIns: 0 }
    }
  ]);

  const [aiSummit, mumbaiConcert, designWeek, foundersConclave] = events;

  console.log('[SEED] Issuing digital QR passes & INR GST payment ledger records...');
  const ticket1Code = createTicketCode();
  const ticket2Code = createTicketCode();
  const ticket3Code = createTicketCode();
  const ticket4Code = createTicketCode();
  const ticket5Code = createTicketCode();

  const [t1, t2, t3, t4, t5] = await Ticket.create([
    {
      event: mumbaiConcert._id,
      attendee: attendee._id,
      tierId: mumbaiConcert.ticketTiers[1]._id,
      tierName: 'Gold Orchestra',
      seats: ['C5', 'C6'],
      guestDetails: [
        { seat: 'C5', fullName: 'Arjun Sharma', email: attendee.email, phone: '+91 98201 22334', ageGroup: '26-35', dietaryPreference: 'Veg', kitSize: 'L', accessibilityNeeds: 'None', organizationOrRole: 'FinStack Bengaluru' },
        { seat: 'C6', fullName: 'Riya Sharma', email: 'riya@finstack.in', phone: '+91 98201 22335', ageGroup: '26-35', dietaryPreference: 'Jain', kitSize: 'M', accessibilityNeeds: 'None', organizationOrRole: 'Product Lead' }
      ],
      quantity: 2,
      unitPrice: 5999,
      totalPaid: 14518,
      ticketCode: ticket1Code,
      qrPayload: signQrPayload({
        ticketCode: ticket1Code,
        eventId: mumbaiConcert._id,
        attendeeId: attendee._id,
        tierName: 'Gold Orchestra'
      }),
      status: 'confirmed'
    },
    {
      event: aiSummit._id,
      attendee: attendee._id,
      tierId: aiSummit.ticketTiers[1]._id,
      tierName: aiSummit.ticketTiers[1].name,
      seats: ['C3'],
      guestDetails: [
        { seat: 'C3', fullName: 'Arjun Sharma', email: attendee.email, phone: '+91 98201 22334', ageGroup: '26-35', dietaryPreference: 'Veg', kitSize: 'L', accessibilityNeeds: 'None', organizationOrRole: 'FinStack Bengaluru' }
      ],
      quantity: 1,
      unitPrice: 4999,
      totalPaid: 6049,
      ticketCode: ticket2Code,
      qrPayload: signQrPayload({
        ticketCode: ticket2Code,
        eventId: aiSummit._id,
        attendeeId: attendee._id,
        tierName: aiSummit.ticketTiers[1].name
      }),
      status: 'confirmed'
    },
    {
      event: aiSummit._id,
      attendee: priya._id,
      tierId: aiSummit.ticketTiers[2]._id,
      tierName: aiSummit.ticketTiers[2].name,
      seats: ['A1', 'A2'],
      guestDetails: [
        { seat: 'A1', fullName: 'Priya Nair', email: 'priya@malabarvc.in', phone: '+91 98112 77880', ageGroup: '36-50', dietaryPreference: 'Vegan', kitSize: 'M', accessibilityNeeds: 'None', organizationOrRole: 'Managing Partner, Malabar Ventures' },
        { seat: 'A2', fullName: 'Vikram Menon', email: 'vikram@malabarvc.in', phone: '+91 98112 77881', ageGroup: '36-50', dietaryPreference: 'Non-Veg', kitSize: 'XL', accessibilityNeeds: 'Wheelchair Access', organizationOrRole: 'Principal, Malabar Ventures' }
      ],
      quantity: 2,
      unitPrice: 12999,
      totalPaid: 31458,
      ticketCode: ticket3Code,
      qrPayload: signQrPayload({
        ticketCode: ticket3Code,
        eventId: aiSummit._id,
        attendeeId: priya._id,
        tierName: aiSummit.ticketTiers[2].name
      }),
      status: 'checked_in',
      checkedInAt: new Date()
    },
    {
      event: designWeek._id,
      attendee: siddharth._id,
      tierId: designWeek.ticketTiers[1]._id,
      tierName: designWeek.ticketTiers[1].name,
      seats: ['A7'],
      quantity: 1,
      unitPrice: 7999,
      totalPaid: 9679,
      ticketCode: ticket4Code,
      qrPayload: signQrPayload({
        ticketCode: ticket4Code,
        eventId: designWeek._id,
        attendeeId: siddharth._id,
        tierName: designWeek.ticketTiers[1].name
      }),
      status: 'cancelled',
      cancelledAt: daysFromNow(-1, 15),
      cancellationReason: 'Schedule conflict — refunded by Platform Admin',
      refundStatus: 'refunded',
      refundAmount: 9679,
      refundReference: 'RFD-IN-904201-S7A',
      refundInitiatedAt: daysFromNow(-1, 15),
      refundCompletedAt: daysFromNow(-1, 16),
      cancellationTimeline: [
        { stage: 'cancelled', label: 'Cancellation Submitted', note: 'Schedule conflict', timestamp: daysFromNow(-1, 15) },
        { stage: 'inventory_released', label: 'Seats & Tier Quota Released', note: 'Released seat A7', timestamp: daysFromNow(-1, 15) },
        { stage: 'refund_settled', label: 'Refund Credited to Original Method', note: 'UTR RFD-IN-904201-S7A (₹9,679)', timestamp: daysFromNow(-1, 16) }
      ]
    },
    {
      event: foundersConclave._id,
      attendee: attendee._id,
      tierId: foundersConclave.ticketTiers[0]._id,
      tierName: foundersConclave.ticketTiers[0].name,
      seats: ['C2'],
      quantity: 1,
      unitPrice: 3999,
      totalPaid: 4839,
      ticketCode: ticket5Code,
      qrPayload: signQrPayload({
        ticketCode: ticket5Code,
        eventId: foundersConclave._id,
        attendeeId: attendee._id,
        tierName: foundersConclave.ticketTiers[0].name
      }),
      status: 'cancelled',
      cancelledAt: daysFromNow(-1, 12),
      cancellationReason: 'Schedule or travel conflict',
      refundStatus: 'requested',
      refundAmount: 4839,
      refundInitiatedAt: daysFromNow(-1, 12),
      cancellationTimeline: [
        { stage: 'cancelled', label: 'Cancellation Submitted', note: 'Schedule or travel conflict', timestamp: daysFromNow(-1, 12) },
        { stage: 'inventory_released', label: 'Seats & Tier Quota Released', note: 'Released seat C2 back to venue map', timestamp: daysFromNow(-1, 12) },
        { stage: 'refund_requested', label: 'Refund Queued at Admin Treasury', note: '₹4,839 scheduled for refund (3–5 business days)', timestamp: daysFromNow(-1, 12) }
      ]
    }
  ]);

  const [p1, p2, p3, p4, p5, p6] = await Payment.create([
    {
      transactionId: 'PAY-IN-904120-A1F9',
      event: mumbaiConcert._id,
      user: attendee._id,
      ticket: t1._id,
      tierName: 'Gold Orchestra',
      seats: ['C5', 'C6'],
      guestDetails: [
        { seat: 'C5', fullName: 'Arjun Sharma', email: attendee.email, phone: '+91 98201 22334', ageGroup: '26-35', dietaryPreference: 'Veg', kitSize: 'L', accessibilityNeeds: 'None', organizationOrRole: 'FinStack Bengaluru' },
        { seat: 'C6', fullName: 'Riya Sharma', email: 'riya@finstack.in', phone: '+91 98201 22335', ageGroup: '26-35', dietaryPreference: 'Jain', kitSize: 'M', accessibilityNeeds: 'None', organizationOrRole: 'Product Lead' }
      ],
      quantity: 2,
      subtotal: 11998,
      discountAmount: 0,
      platformFee: 360,
      platformCommission: 600,
      organizerNetShare: 11398,
      taxAmount: 2160,
      totalAmount: 14518,
      collectedInto: 'ADMIN_TREASURY',
      settlementStatus: 'held_in_treasury',
      currency: 'INR',
      paymentMethod: 'upi',
      cardBrand: 'UPI',
      cardLast4: '0000',
      payerName: attendee.name,
      payerEmail: attendee.email,
      paymentStatus: 'succeeded',
      paidAt: daysFromNow(-2, 14)
    },
    {
      transactionId: 'PAY-IN-904155-B8C2',
      event: aiSummit._id,
      user: attendee._id,
      ticket: t2._id,
      tierName: aiSummit.ticketTiers[1].name,
      seats: ['C3'],
      guestDetails: [
        { seat: 'C3', fullName: 'Arjun Sharma', email: attendee.email, phone: '+91 98201 22334', ageGroup: '26-35', dietaryPreference: 'Veg', kitSize: 'L', accessibilityNeeds: 'None', organizationOrRole: 'FinStack Bengaluru' }
      ],
      quantity: 1,
      subtotal: 4999,
      discountAmount: 0,
      platformFee: 150,
      platformCommission: 250,
      organizerNetShare: 4749,
      taxAmount: 900,
      totalAmount: 6049,
      collectedInto: 'ADMIN_TREASURY',
      settlementStatus: 'held_in_treasury',
      currency: 'INR',
      paymentMethod: 'card',
      cardBrand: 'Visa',
      cardLast4: '4242',
      payerName: attendee.name,
      payerEmail: attendee.email,
      paymentStatus: 'succeeded',
      paidAt: daysFromNow(-1, 11)
    },
    {
      transactionId: 'PAY-IN-904189-E3D4',
      event: aiSummit._id,
      user: priya._id,
      ticket: t3._id,
      tierName: aiSummit.ticketTiers[2].name,
      seats: ['A1', 'A2'],
      guestDetails: [
        { seat: 'A1', fullName: 'Priya Nair', email: 'priya@malabarvc.in', phone: '+91 98112 77880', ageGroup: '36-50', dietaryPreference: 'Vegan', kitSize: 'M', accessibilityNeeds: 'None', organizationOrRole: 'Managing Partner, Malabar Ventures' },
        { seat: 'A2', fullName: 'Vikram Menon', email: 'vikram@malabarvc.in', phone: '+91 98112 77881', ageGroup: '36-50', dietaryPreference: 'Non-Veg', kitSize: 'XL', accessibilityNeeds: 'Wheelchair Access', organizationOrRole: 'Principal, Malabar Ventures' }
      ],
      quantity: 2,
      subtotal: 25998,
      discountAmount: 0,
      platformFee: 780,
      platformCommission: 1300,
      organizerNetShare: 24698,
      taxAmount: 4680,
      totalAmount: 31458,
      collectedInto: 'ADMIN_TREASURY',
      settlementStatus: 'held_in_treasury',
      currency: 'INR',
      paymentMethod: 'corporate',
      cardBrand: 'CORPORATE',
      cardLast4: '8810',
      payerName: priya.name,
      payerEmail: priya.email,
      paymentStatus: 'succeeded',
      paidAt: daysFromNow(-3, 9)
    },
    {
      transactionId: 'PAY-IN-904201-F7A1',
      event: designWeek._id,
      user: siddharth._id,
      ticket: t4._id,
      tierName: designWeek.ticketTiers[1].name,
      seats: ['A7'],
      quantity: 1,
      subtotal: 7999,
      discountAmount: 0,
      platformFee: 240,
      platformCommission: 0,
      organizerNetShare: 0,
      taxAmount: 1440,
      totalAmount: 9679,
      collectedInto: 'ADMIN_TREASURY',
      settlementStatus: 'refunded',
      currency: 'INR',
      paymentMethod: 'card',
      cardBrand: 'Mastercard',
      cardLast4: '5519',
      payerName: siddharth.name,
      payerEmail: siddharth.email,
      paymentStatus: 'refunded',
      refundStatus: 'refunded',
      refundAmount: 9679,
      refundReference: 'RFD-IN-904201-S7A',
      refundReason: 'Schedule conflict — refunded by Platform Admin',
      refundRequestedAt: daysFromNow(-1, 15),
      refundProcessedAt: daysFromNow(-1, 16),
      refundedAt: daysFromNow(-1, 16),
      refundedBy: admin._id,
      paidAt: daysFromNow(-4, 10)
    },
    {
      transactionId: 'PAY-IN-904250-C5M1',
      event: foundersConclave._id,
      user: attendee._id,
      ticket: t5._id,
      tierName: foundersConclave.ticketTiers[0].name,
      seats: ['C2'],
      quantity: 1,
      subtotal: 3999,
      discountAmount: 0,
      platformFee: 120,
      platformCommission: 200,
      organizerNetShare: 3799,
      taxAmount: 720,
      totalAmount: 4839,
      collectedInto: 'ADMIN_TREASURY',
      settlementStatus: 'held_in_treasury',
      currency: 'INR',
      paymentMethod: 'upi',
      cardBrand: 'UPI',
      cardLast4: '0000',
      payerName: attendee.name,
      payerEmail: attendee.email,
      paymentStatus: 'succeeded',
      refundStatus: 'requested',
      refundAmount: 4839,
      refundReason: 'Schedule or travel conflict',
      refundRequestedAt: daysFromNow(-1, 12),
      paidAt: daysFromNow(-2, 18),
      statusTimeline: [
        { stage: 'order_created', label: 'Checkout Order Initiated', note: 'UPI order PAY-IN-904250-C5M1', status: 'completed', timestamp: daysFromNow(-2, 18) },
        { stage: 'payment_captured', label: 'Payment Captured into Admin Treasury', note: '₹4,839 settled via UPI', status: 'completed', timestamp: daysFromNow(-2, 18) },
        { stage: 'refund_requested', label: 'Ticket Cancelled — Refund Requested', note: 'Schedule or travel conflict', status: 'in_progress', timestamp: daysFromNow(-1, 12) }
      ]
    },
    {
      transactionId: 'PAY-IN-904277-FAIL',
      event: foundersConclave._id,
      user: attendee._id,
      tierName: foundersConclave.ticketTiers[1].name,
      seats: ['D4'],
      quantity: 1,
      subtotal: 9999,
      discountAmount: 0,
      platformFee: 300,
      platformCommission: 500,
      organizerNetShare: 9499,
      taxAmount: 1800,
      totalAmount: 12099,
      collectedInto: 'ADMIN_TREASURY',
      settlementStatus: 'held_in_treasury',
      currency: 'INR',
      paymentMethod: 'upi',
      cardBrand: 'UPI',
      cardLast4: '0000',
      payerName: attendee.name,
      payerEmail: attendee.email,
      paymentStatus: 'failed',
      failureReason: 'UPI collect request expired before bank PIN authorization.',
      failedAt: daysFromNow(-1, 9),
      statusTimeline: [
        { stage: 'order_created', label: 'Checkout Order Initiated', note: 'UPI collect request created (₹12,099)', status: 'completed', timestamp: daysFromNow(-1, 9) },
        { stage: 'payment_failed', label: 'Transaction Failed / Timed Out', note: 'UPI collect request expired before bank PIN authorization.', status: 'failed', timestamp: daysFromNow(-1, 9) },
        { stage: 'seats_released', label: 'Held Seats & Inventory Released', note: 'Released seat D4 with ₹0 debited', status: 'completed', timestamp: daysFromNow(-1, 9) }
      ]
    }
  ]);

  void p6;

  await Promise.all([
    Ticket.findByIdAndUpdate(t1._id, { payment: p1._id }),
    Ticket.findByIdAndUpdate(t2._id, { payment: p2._id }),
    Ticket.findByIdAndUpdate(t3._id, { payment: p3._id }),
    Ticket.findByIdAndUpdate(t4._id, { payment: p4._id }),
    Ticket.findByIdAndUpdate(t5._id, { payment: p5._id })
  ]);

  await Poll.create([
    {
      event: aiSummit._id,
      createdBy: organizer._id,
      question: 'Which engineering session would you like extended into an afternoon workshop?',
      isActive: true,
      active: true,
      votedUserIds: [attendee._id, priya._id, siddharth._id],
      options: [
        { text: 'High-Throughput UPI & Ledger Systems', votes: [attendee._id, priya._id], votesCount: 2 },
        { text: 'Enterprise AI Inference Optimization', votes: [siddharth._id], votesCount: 1 },
        { text: 'Multilingual Design Systems', votes: [], votesCount: 0 }
      ]
    }
  ]);

  console.log('[SEED] Creating Vendor Service Work Orders, RFP Contracts, Messages, Staff & Audit Logs...');
  await VendorTask.create([
    {
      event: aiSummit._id,
      vendor: vendor._id,
      organizer: organizer._id,
      companyName: 'RazorCloud India',
      contractType: 'service_payout',
      shopCategory: 'Cloud Kiosk & Live Demo Engineering',
      packageTier: 'av_production',
      boothCode: 'WORK-A04',
      deliverableTitle: 'BIEC Hall 1 Developer Stage Demo Infrastructure & Kiosk Setup',
      deliverableNotes: 'Organizer-funded technical stage showcase setup, high-density Wi-Fi drop, and live LED telemetry wall. Paid to vendor upon completion.',
      status: 'approved',
      vendorAcceptanceStatus: 'accepted',
      milestoneProgress: 100,
      dueDate: daysFromNow(3),
      stallRent: 66000,
      setupCost: 0,
      securityDeposit: 0,
      sponsorshipValue: 66000,
      invoiceNumber: 'INV-VEN-100401',
      gstAmount: 11880,
      tdsAmount: 6600,
      netPayableAmount: 71280,
      paymentStatus: 'settled',
      payoutRequestStatus: 'released',
      settlementReference: 'UTR-VEN-904010',
      settledAt: daysFromNow(-5),
      messages: [
        {
          sender: organizer._id,
          senderName: 'Rohan Kulkarni (Meridian Live India)',
          senderRole: 'organizer',
          text: 'Welcome to BIEC Hall 1! Please complete the demo wall cabling and 15A UPS rack setup at WORK-A04 before 06:30 AM.'
        },
        {
          sender: vendor._id,
          senderName: 'Meera Iyer (RazorCloud India)',
          senderRole: 'vendor',
          text: 'Completed installation and tested failover power. Work order payout received cleanly!'
        }
      ]
    },
    {
      event: foundersConclave._id,
      vendor: vendor._id,
      organizer: deccanOrganizer._id,
      companyName: 'RazorCloud India',
      contractType: 'service_payout',
      shopCategory: 'Stage AV & Keynote Production',
      packageTier: 'av_production',
      boothCode: 'WORK-P08',
      deliverableTitle: 'Bharat Mandapam Keynote Audio-Visual & Live Telemetry Rig',
      deliverableNotes: 'Hired by organiser for dual-screen keynote projection, confidence monitors, and live founder pitch timer.',
      status: 'pending',
      vendorAcceptanceStatus: 'pending',
      milestoneProgress: 0,
      dueDate: daysFromNow(12),
      stallRent: 150000,
      setupCost: 0,
      securityDeposit: 0,
      sponsorshipValue: 150000,
      invoiceNumber: 'INV-VEN-100488',
      gstAmount: 27000,
      tdsAmount: 15000,
      netPayableAmount: 162000,
      paymentStatus: 'unpaid',
      messages: [
        {
          sender: deccanOrganizer._id,
          senderName: 'Devika Rao (Deccan & Bharat Conventions)',
          senderRole: 'organizer',
          text: 'Hi Meera, we would like to hire RazorCloud India for Hall 2 keynote AV & telemetry setup (₹1,62,000 net payout). Please review SOW terms and Accept Work Order to begin.'
        }
      ]
    },
    {
      event: mumbaiConcert._id,
      vendor: kavya._id,
      organizer: mumbaiOrganizer._id,
      companyName: 'CloudScale Stage & Acoustic AV',
      contractType: 'service_payout',
      packageTier: 'av_production',
      boothCode: 'BACKSTAGE-AV',
      deliverableTitle: 'Jio World Garden Line-Array Acoustic & Stage Lighting Rig',
      deliverableNotes: 'Soundcheck and dB calibration complete. Ready for organizer payout release.',
      status: 'submitted',
      dueDate: daysFromNow(2),
      leadsCaptured: 0,
      boothVisits: 0,
      sponsorshipValue: 450000,
      invoiceNumber: 'INV-OUT-200192',
      gstAmount: 81000,
      tdsAmount: 45000,
      netPayableAmount: 486000,
      paymentStatus: 'unpaid'
    },
    {
      event: aiSummit._id,
      organizer: organizer._id,
      contractType: 'rfp_escrow',
      rfpStatus: 'open_rfp',
      companyName: 'Open Partner RFP',
      shopCategory: 'Badge Printing & Registration',
      packageTier: 'rfp_custom',
      boothCode: 'RFP-BIEC-09',
      deliverableTitle: '1,200 Instant NFC Delegate Badges + 6 Self-Check-In Kiosks',
      deliverableNotes: 'Requires 6 thermal badge printers, dual-band Wi-Fi failover, and 2 on-site engineers across summit days.',
      sponsorshipValue: 185000,
      escrowAmount: 185000,
      status: 'pending',
      paymentStatus: 'unpaid',
      dueDate: daysFromNow(4),
      proposalOpensAt: daysFromNow(-1),
      proposalDeadline: daysFromNow(3),
      sowClauses: [
        '1. Scope of Delivery: 1,200 NFC-enabled delegate badges and 6 check-in kiosks operational 2 hours prior to doors.',
        '2. SLA & Uptime: Sub-3-second badge print latency with 99.9% offline cache resilience.',
        '3. Escrow Release: 100% funds released upon Organizer sign-off of kiosk load test minus 4% platform fee.'
      ],
      messages: [
        {
          sender: organizer._id,
          senderName: 'Rohan Kulkarni (Meridian Live India)',
          senderRole: 'organizer',
          text: 'Looking for vendors who can handle high-speed QR badge printing with offline fallback. Ask scope questions here before bidding.'
        }
      ]
    },
    {
      event: foundersConclave._id,
      vendor: vendor._id,
      organizer: deccanOrganizer._id,
      contractType: 'rfp_escrow',
      rfpStatus: 'delivered',
      milestoneProgress: 100,
      companyName: 'RazorCloud India',
      shopCategory: 'Photography & Livestream',
      packageTier: 'rfp_custom',
      boothCode: 'RFP-BM-14',
      deliverableTitle: 'Bharat Mandapam 4K LED Stage Wall + Multi-Cam Keynote Stream',
      deliverableNotes: 'Rig installed, SMPTE bars verified, and redundant SDI fiber feed tested with showcaller.',
      deliveryNotes: 'Completed 4K LED calibration & live stream failover test with Bharat Mandapam technical director.',
      deliveryProofUrl: 'https://status.eventra.in/proof/bharat-mandapam-led-checklist',
      sponsorshipValue: 240000,
      escrowAmount: 240000,
      platformCutAmount: 9600,
      clearedPayoutAmount: 230400,
      status: 'submitted',
      paymentStatus: 'payout_approved',
      settlementReference: 'ESC-904300-BM',
      dueDate: daysFromNow(6),
      sowClauses: [
        '1. Scope of Delivery: 24ft x 12ft P2.6 indoor LED wall with 1080p60 keynote broadcast encoding.',
        '2. Acceptance Criteria: Zero dead pixel clusters and redundant fiber SDI switchover tested before doors.',
        '3. Escrow Settlement: ₹2,40,000 funded in Platform Escrow; ₹2,30,400 net cleared to vendor upon Organizer sign-off.'
      ],
      messages: [
        {
          sender: deccanOrganizer._id,
          senderName: 'Devika Rao (Deccan & Bharat Conventions)',
          senderRole: 'organizer',
          text: 'Escrow funded via Razorpay. Please test redundant fiber failover 4 hours before keynote doors.'
        },
        {
          sender: vendor._id,
          senderName: 'Meera Iyer (RazorCloud India)',
          senderRole: 'vendor',
          text: 'Failover tested cleanly with 0ms frame drop. Submitted deliverable checklist for your final sign-off.'
        }
      ]
    }
  ]);

  await StaffAssignment.create([
    {
      organizer: organizer._id,
      event: aiSummit._id,
      staffUser: staffLead._id,
      employeeCode: 'EMP-BLR-01',
      staffRole: 'Gate Check-In Officer',
      assignedGate: 'Gate A - Main Delegate Entry',
      shiftStart: '08:00',
      shiftEnd: '18:30',
      status: 'active',
      checkInsProcessed: 42
    },
    {
      organizer: mumbaiOrganizer._id,
      event: mumbaiConcert._id,
      staffUser: staffVip._id,
      employeeCode: 'EMP-MUM-03',
      staffRole: 'VIP Concierge',
      assignedGate: 'Platinum Lounge Gate',
      shiftStart: '17:30',
      shiftEnd: '23:00',
      status: 'active',
      checkInsProcessed: 14
    }
  ]);

  await Interaction.create([
    {
      event: aiSummit._id,
      user: attendee._id,
      type: 'question',
      sessionTitle: 'Opening Keynote: Sovereign & Enterprise AI at Scale',
      content: 'What latency SLAs are realistic when deploying regional language voice models across Tier-2 cities?',
      upvotes: [priya._id, siddharth._id],
      aiSentiment: { label: 'neutral', score: 0.74, themes: ['Speakers & Content'] }
    },
    {
      event: aiSummit._id,
      user: priya._id,
      type: 'question',
      sessionTitle: 'Venture Capital Panel: India SaaS & DeepTech 2026',
      content: 'How are Indian enterprise buyers structuring annual AI software contracts vs usage-based billing?',
      upvotes: [attendee._id],
      answered: true,
      aiSentiment: { label: 'positive', score: 0.82, themes: ['Speakers & Content'] }
    },
    {
      event: aiSummit._id,
      user: siddharth._id,
      type: 'review',
      content: 'Excellent speaker lineup at BIEC and smooth QR entry. The curated peer matching connected me with three engineering leads.',
      rating: 5,
      aiSentiment: { label: 'positive', score: 0.96, themes: ['Speakers & Content', 'Networking & Community'] }
    },
    {
      event: aiSummit._id,
      user: attendee._id,
      type: 'review',
      content: 'Very insightful deep dive on UPI ledgers. Slightly longer coffee breaks between tracks would be helpful.',
      rating: 4,
      aiSentiment: { label: 'positive', score: 0.78, themes: ['Speakers & Content', 'Schedule & Pacing'] }
    }
  ]);

  await Notification.insertMany([
    {
      user: attendee._id,
      title: 'Curated Peer Matches Available',
      message: '5 delegates matching your engineering & architecture profile are attending India AI & Cloud Summit 2026.',
      type: 'ai',
      link: '/dashboard'
    },
    {
      user: organizer._id,
      title: 'Occupancy Alert: India AI & Cloud Summit',
      message: 'Delegate bookings reached 79% capacity. Review dynamic pricing recommendations in Organizer Studio.',
      type: 'ai',
      link: '/dashboard'
    },
    {
      user: vendor._id,
      title: 'BIEC Pavilion P-01 Approved',
      message: 'Your Platinum pavilion infrastructure checklist has been confirmed by the venue team.',
      type: 'vendor',
      link: '/dashboard'
    },
    {
      user: admin._id,
      title: 'Platform & GST Ledger Operational',
      message: 'All 4 RBAC roles, UPI/Card payment ledger, and local MongoDB node are healthy.',
      type: 'system',
      link: '/dashboard'
    }
  ]);

  await AuditLog.create([
    {
      actor: admin._id,
      actorEmail: admin.email,
      actorRole: admin.role,
      action: 'PLATFORM_INITIALIZED',
      targetType: 'Platform',
      details: 'Initialized Eventra India database with 4 RBAC roles and 6 events'
    },
    {
      actor: organizer._id,
      actorEmail: organizer.email,
      actorRole: organizer.role,
      action: 'EVENT_CREATED',
      targetType: 'Event',
      targetId: aiSummit._id.toString(),
      details: 'Published India AI & Cloud Summit 2026 (Bengaluru)'
    }
  ]);

  await syncPlatformIsolationAndInPersonData();
  console.log('[SEED] Completed! Sample QR Ticket Code:', ticket1Code);
  await disconnectDB();
}

seed().catch(async (err) => {
  console.error('[SEED ERROR]', err);
  await disconnectDB();
  process.exit(1);
});
