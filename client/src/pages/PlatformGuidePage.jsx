import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Sparkles,
  Ticket,
  Armchair,
  QrCode,
  CalendarCheck2,
  Building2,
  ShieldCheck,
  Wallet,
  Clock,
  CheckCircle2,
  ArrowRight,
  Compass,
  Bot,
  MessageSquare,
  FileText,
  Users
} from 'lucide-react';
import { GlassCard, NeonButton, StatusBadge } from '../components/ui/GlassUI.jsx';

const ROLE_GUIDES = {
  attendee: {
    badge: 'Guests & Event Attendees',
    accent: 'emerald',
    headline: 'Discover Live Shows, Lock Exact Seats & Carry Verified QR Passes',
    sub: 'From discovering city events to scanning at the venue gate in 4 simple steps.',
    primaryCta: { label: 'Browse Upcoming Shows', to: '/explore' },
    secondaryCta: { label: 'Sign In / My Passes', to: '/auth' },
    steps: [
      {
        num: '01',
        icon: Compass,
        title: 'Find Live & Upcoming Shows',
        desc: 'Filter by Mumbai, Bengaluru, New Delhi, Hyderabad, or use AI Search to match your interests and schedule.'
      },
      {
        num: '02',
        icon: Armchair,
        title: 'Pick Seats (Up to 4) Before 6h Cutoff',
        desc: 'Select exact rows on interactive venue seat maps or open pass tiers. Bookings lock 6 hours prior to showtime.'
      },
      {
        num: '03',
        icon: QrCode,
        title: 'Pay via Razorpay & Download QR PDF',
        desc: 'Complete INR checkout safely and receive an instant HMAC-signed QR E-Ticket and GST invoice PDF.'
      },
      {
        num: '04',
        icon: MessageSquare,
        title: 'Gate Check-In & Showtime Live Polls',
        desc: 'Present your QR code at the venue gate and vote in real-time stage polls while the event is live.'
      }
    ]
  },
  organizer: {
    badge: 'Event Organisers & Venues',
    accent: 'cyan',
    headline: 'Launch, Staff & Monetise In-Person Events Under One Roof',
    sub: 'End-to-end event lifecycle control, isolated venue management, ground crew gates, and vendor escrow.',
    primaryCta: { label: 'Open Partner Program', to: '/partner-program?track=organizer' },
    secondaryCta: { label: 'Register as Organiser', to: '/partners?mode=apply&track=organizer' },
    steps: [
      {
        num: '01',
        icon: ShieldCheck,
        title: 'Verify Business KYC & Venue',
        desc: 'Apply through Partner Onboarding, verify business email OTP, and unlock your isolated Organiser Studio.'
      },
      {
        num: '02',
        icon: Sparkles,
        title: 'Create Draft, Scheduled or Published Shows',
        desc: 'Build custom categories & custom seat sections manually or with our 1-prompt AI Event Builder.'
      },
      {
        num: '03',
        icon: Users,
        title: 'Invite Ground Staff & Launch Event Coupons',
        desc: 'Invite gate crew by email for live camera QR scanning & box-office cash tracking, plus event-only coupons.'
      },
      {
        num: '04',
        icon: FileText,
        title: 'Post Vendor Tenders (RFPs) & Track Treasury',
        desc: 'Publish tenders with dedicated bidding windows, compare quotes, fund escrow, and settle payouts cleanly.'
      }
    ]
  },
  vendor: {
    badge: 'Production & Stall Vendors',
    accent: 'amber',
    headline: 'Zero-Subscription B2B Contracting With Transparent Commission Ledger',
    sub: 'Join at ₹0 subscription cost, bid on verified event tenders, and track every rupee in real time.',
    primaryCta: { label: 'Explore Vendor Program', to: '/partner-program?track=vendor' },
    secondaryCta: { label: 'Register Free (₹0)', to: '/partners?mode=apply&track=vendor' },
    steps: [
      {
        num: '01',
        icon: CheckCircle2,
        title: 'Free ₹0 Onboarding & KYC',
        desc: 'Register with zero joining or subscription fees, verify email OTP, and upload compliance documents once.'
      },
      {
        num: '02',
        icon: Clock,
        title: 'Submit One Verified Proposal Per Tender',
        desc: 'Browse open Organiser RFPs, draft commercial SOW clauses with AI, and submit inside open bidding windows.'
      },
      {
        num: '03',
        icon: CalendarCheck2,
        title: 'Upload Deliverable Proof & Handover',
        desc: 'Accept direct work orders or awarded RFPs, upload S3 proof files, and coordinate in the contract chat drawer.'
      },
      {
        num: '04',
        icon: Wallet,
        title: 'Track Ledger Earnings & Bank Payouts',
        desc: 'Inspect immutable commission breakdowns, export CSV financial reports, and withdraw to verified bank/UPI.'
      }
    ]
  }
};

const PLATFORM_PILLARS = [
  {
    icon: Clock,
    title: 'Clear Event Lifecycle & 6-Hour Lock',
    desc: 'Upcoming shows accept bookings until 6 hours before startDate. Live shows unlock real-time stage polls while closing late checkouts; ended shows archive automatically.'
  },
  {
    icon: ShieldCheck,
    title: 'Strict Organisation & Event Isolation',
    desc: 'Organisers only manage their own events, coupons, passes, and staff gates. Vendors only view their own financial ledger and contracts.'
  },
  {
    icon: Wallet,
    title: 'Transparent Indian INR Ledger & Razorpay',
    desc: 'All online orders route through Razorpay verification and signed webhooks, with decimal-safe paise accounting and full/partial refund reversals.'
  },
  {
    icon: Bot,
    title: 'AI Concierge & Event Architect',
    desc: 'Visitors get instant event-specific answers anytime; organisers draft full schedules and SOW clauses in seconds.'
  }
];

export function PlatformGuidePage() {
  const [roleTab, setRoleTab] = useState('attendee');
  const activeGuide = ROLE_GUIDES[roleTab];

  return (
    <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-10">
      {/* Hero Banner */}
      <div className="bg-gradient-to-br from-white to-[#FAF8F4] border border-[#E6E2D8] rounded-3xl p-6 sm:p-10 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <StatusBadge color="emerald">
            <Sparkles className="w-3 h-3" /> Welcome to Eventra India • Complete User Guide
          </StatusBadge>
          <span className="text-xs font-mono text-[#71717A]">
            In-Person Concerts • Summits • Exhibitions • B2B Tenders
          </span>
        </div>

        <h1 className="text-2xl sm:text-5xl font-extrabold text-[#141413] font-display leading-tight max-w-3xl">
          How to Use <span className="brand-gradient-text">Eventra India</span> From First Visit to Gate Entry
        </h1>

        <p className="text-sm sm:text-base text-[#6B6B73] max-w-2xl leading-relaxed">
          Whether you are booking seats for your favourite concert, hosting a 1,000-delegate tech summit, or bidding as an AV &amp; catering partner — everything on Eventra runs cleanly by role.
        </p>

        <div className="flex flex-wrap gap-3 pt-1">
          <Link to="/explore">
            <NeonButton variant="emerald" size="md">
              Explore Upcoming Shows <ArrowRight className="w-4 h-4" />
            </NeonButton>
          </Link>
          <Link to="/partner-program">
            <NeonButton variant="glass" size="md">
              Host or Partner on Eventra
            </NeonButton>
          </Link>
          <Link to="/contact">
            <NeonButton variant="glass" size="md">
              Need Help? Contact Support
            </NeonButton>
          </Link>
        </div>
      </div>

      {/* Role Switcher */}
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-mono uppercase tracking-widest text-[#B45309] font-semibold">
              Step-by-Step Walkthrough
            </p>
            <h2 className="text-xl sm:text-3xl font-bold text-[#141413] font-display mt-1">
              Choose Your Role to Get Started
            </h2>
          </div>

          <div className="grid grid-cols-3 p-1.5 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] gap-1 w-full md:w-auto">
            {[
              { id: 'attendee', label: 'Guests / Users', icon: Ticket },
              { id: 'organizer', label: 'Organisers', icon: CalendarCheck2 },
              { id: 'vendor', label: 'Vendors (₹0)', icon: Building2 }
            ].map((item) => {
              const Icon = item.icon;
              const isSel = roleTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setRoleTab(item.id)}
                  className={`px-3 sm:px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    isSel
                      ? 'bg-[#065F46] text-white'
                      : 'text-[#71717A] hover:text-[#18181B]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <GlassCard className="p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <StatusBadge color={activeGuide.accent}>{activeGuide.badge}</StatusBadge>
              <h3 className="text-xl sm:text-2xl font-bold text-[#18181B] font-display pt-1">
                {activeGuide.headline}
              </h3>
              <p className="text-xs sm:text-sm text-[#71717A]">{activeGuide.sub}</p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Link to={activeGuide.primaryCta.to}>
                <NeonButton variant="emerald" size="sm">
                  {activeGuide.primaryCta.label} <ArrowRight className="w-3.5 h-3.5" />
                </NeonButton>
              </Link>
              <Link to={activeGuide.secondaryCta.to}>
                <NeonButton variant="glass" size="sm">
                  {activeGuide.secondaryCta.label}
                </NeonButton>
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {activeGuide.steps.map((step) => {
              const Icon = step.icon;
              return (
                <div
                  key={step.num}
                  className="p-5 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3 flex flex-col justify-between"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-lg bg-white border border-[#E4E4E7] text-[#065F46]">
                        STEP {step.num}
                      </span>
                      <Icon className="w-5 h-5 text-[#065F46]" />
                    </div>
                    <h4 className="font-bold text-sm text-[#18181B] font-display">{step.title}</h4>
                    <p className="text-xs text-[#71717A] leading-relaxed">{step.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </GlassCard>
      </div>

      {/* Platform Guarantees */}
      <div className="space-y-4">
        <div>
          <p className="text-xs font-mono uppercase tracking-widest text-[#B45309] font-semibold">
            Platform Architecture &amp; Trust
          </p>
          <h2 className="text-xl sm:text-3xl font-bold text-[#141413] font-display mt-1">
            Built for Reliable Live Event Operations Across India
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {PLATFORM_PILLARS.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <GlassCard key={pillar.title} className="p-6 flex items-start gap-4">
                <div className="w-11 h-11 rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center text-[#065F46] shrink-0">
                  <Icon className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-[#18181B] font-display">{pillar.title}</h3>
                  <p className="text-xs text-[#71717A] leading-relaxed">{pillar.desc}</p>
                </div>
              </GlassCard>
            );
          })}
        </div>
      </div>
    </div>
  );
}
