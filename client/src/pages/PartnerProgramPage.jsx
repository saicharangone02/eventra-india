import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CalendarCheck2,
  Building2,
  CheckCircle2,
  ArrowRight,
  LogIn,
  Armchair,
  QrCode,
  Tag,
  Users,
  Landmark,
  ShieldCheck,
  FileText,
  Upload,
  MessageSquare,
  Sparkles,
  Clock
} from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { GlassCard, NeonButton, StatusBadge } from '../components/ui/GlassUI.jsx';
import { formatINR } from '../utils/format.js';

const ORGANIZER_FEATURES = [
  {
    icon: Armchair,
    title: 'Custom Seat Maps & Custom Categories',
    desc: 'Build custom row/stage seating or open registration categories, plus set your own event category across concerts, expos, and summits.'
  },
  {
    icon: Clock,
    title: 'Draft, Scheduled Auto-Publishing & Lock',
    desc: 'Edit drafts freely, schedule exact publishing timestamps, and automatically lock event terms once published to protect ticket buyers.'
  },
  {
    icon: QrCode,
    title: 'Private Ground Staff & Cash Counter Desk',
    desc: 'Invite gate officers by email, configure per-event permissions, scan QR passes live by camera, and reconcile counter cash collections.'
  },
  {
    icon: Tag,
    title: 'Event-Specific Coupons & Bulk Passes',
    desc: 'Create percentage or fixed promo codes scoped strictly to individual events, monitor remaining usage, and issue bulk group passes.'
  },
  {
    icon: FileText,
    title: 'Vendor Tenders (RFP) & Dedicated Bidding Windows',
    desc: 'Set exact opening and closing timestamps for vendor bids, compare competitive quotes, inspect uploaded S3 proof, and release escrow.'
  },
  {
    icon: Landmark,
    title: 'Central Treasury & Revenue Analytics',
    desc: 'Track event occupancy, online vs. cash collections, GST breakdowns, and request bank payout settlements anytime.'
  }
];

const VENDOR_FEATURES = [
  {
    icon: Landmark,
    title: '₹0 Subscription Fees — Commission Only',
    desc: 'Join Eventra at zero upfront or monthly subscription cost. You pay only the transparent platform commission set by Super Admin when you earn.'
  },
  {
    icon: Clock,
    title: 'Fair Time-Window RFP Bidding',
    desc: 'Browse open event tenders across India, see exact proposal opening and closing windows upfront, and submit competitive quotes with SLAs.'
  },
  {
    icon: ShieldCheck,
    title: 'Organiser-Funded Escrow Guarantee',
    desc: 'Organisers fund the contract value into escrow for hired production, AV, catering, and fabrication work — never ask-to-pay work orders.'
  },
  {
    icon: FileText,
    title: 'Auto-Drafted SOW Contracts (PDF)',
    desc: 'Generate structured Indian commercial Statement of Work clauses with one click and download signed SOW PDFs for every tender or work order.'
  },
  {
    icon: Upload,
    title: 'Milestone Tracking & Proof Upload',
    desc: 'Update delivery progress from 25% to 100%, upload site handover photographs or completion reports securely, and request payment release.'
  },
  {
    icon: MessageSquare,
    title: 'Direct Organiser Collaboration Thread',
    desc: 'Clarify stage specs, load-in timings, and attendee roster counts directly with verified Event Organisers inside your workspace.'
  }
];

export function PartnerProgramPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTrack = searchParams.get('track') === 'vendor' ? 'vendor' : 'organizer';
  const [track, setTrack] = useState(initialTrack);
  const [plansData, setPlansData] = useState(null);

  useEffect(() => {
    const paramTrack = searchParams.get('track');
    if (paramTrack === 'vendor' || paramTrack === 'organizer') {
      setTrack(paramTrack);
    }
  }, [searchParams]);

  useEffect(() => {
    apiRequest('/auth/plans')
      .then((res) => setPlansData(res))
      .catch(() => {});
  }, []);

  const handleSelectTrack = (nextTrack) => {
    setTrack(nextTrack);
    setSearchParams({ track: nextTrack });
  };

  const organizerPlans = plansData?.organizerPlans || [];
  const vendorCommissionPct = plansData?.vendorFacilitationFeePercent ?? 4;

  return (
    <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
      {/* Header + Independent Role Selector */}
      <div className="bg-gradient-to-br from-white to-[#FAF8F4] border border-[#E6E2D8] rounded-2xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2.5 max-w-2xl">
          <StatusBadge color={track === 'organizer' ? 'emerald' : 'amber'}>
            <Sparkles className="w-3 h-3" /> Eventra Partner Program
          </StatusBadge>
          <h1 className="text-2xl sm:text-4xl font-extrabold text-[#18181B] font-display">
            {track === 'organizer'
              ? 'Built for Live Event Organisers Across India'
              : 'Zero-Subscription B2B Workspace for Event Vendors'}
          </h1>
          <p className="text-sm text-[#6B6B73] leading-relaxed">
            {track === 'organizer'
              ? 'Launch in-person concerts, summits, and expos with custom seat maps, dedicated ground staff desks, event-specific coupons, and protected vendor escrow.'
              : 'Bid on verified Organiser tenders during fair dedicated time windows, lock funded work orders, submit proof of delivery, and get paid directly to your bank.'}
          </p>
        </div>

        <div className="grid grid-cols-2 p-1.5 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] shrink-0 w-full lg:w-auto gap-1">
          <button
            type="button"
            onClick={() => handleSelectTrack('organizer')}
            className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              track === 'organizer'
                ? 'bg-[#065F46] text-white'
                : 'text-[#71717A] hover:text-[#18181B]'
            }`}
          >
            <CalendarCheck2 className="w-4 h-4 shrink-0" /> For Event Organisers
          </button>
          <button
            type="button"
            onClick={() => handleSelectTrack('vendor')}
            className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              track === 'vendor'
                ? 'bg-[#B45309] text-white'
                : 'text-[#71717A] hover:text-[#18181B]'
            }`}
          >
            <Building2 className="w-4 h-4 shrink-0" /> For Vendors &amp; Suppliers
          </button>
        </div>
      </div>

      {/* Independent Track Showcase */}
      {track === 'organizer' ? (
        <div className="space-y-8">
          {/* Primary Organiser CTAs */}
          <GlassCard className="p-6 border-[#A7F3D0] bg-[#ECFDF5]/60 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-bold text-[#065F46]">Ready to Host Your Next In-Person Event?</p>
              <p className="text-xs text-[#18181B]">
                Register your organiser studio, verify KYC documents once, and manage every event in an isolated workspace.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link to="/partners?mode=apply&track=organizer">
                <NeonButton variant="emerald" size="md">
                  Register as Event Organiser <ArrowRight className="w-4 h-4" />
                </NeonButton>
              </Link>
              <Link to="/partners?mode=signin&track=organizer">
                <NeonButton variant="glass" size="md">
                  <LogIn className="w-4 h-4" /> Organiser Sign In
                </NeonButton>
              </Link>
            </div>
          </GlassCard>

          {/* Organiser Features Grid */}
          <div className="space-y-4">
            <h2 className="text-xl sm:text-2xl font-bold text-[#18181B] font-display">
              Everything Included for Organisers
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {ORGANIZER_FEATURES.map((feat) => {
                const Icon = feat.icon;
                return (
                  <GlassCard key={feat.title} className="p-6 space-y-2.5">
                    <div className="w-10 h-10 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center text-[#065F46]">
                      <Icon className="w-5 h-5" />
                    </div>
                    <h3 className="text-base font-bold text-[#18181B] font-display">{feat.title}</h3>
                    <p className="text-xs text-[#71717A] leading-relaxed">{feat.desc}</p>
                  </GlassCard>
                );
              })}
            </div>
          </div>

          {/* Organiser Packages Showcase */}
          {organizerPlans.length > 0 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl sm:text-2xl font-bold text-[#18181B] font-display">
                  Organiser Packages &amp; Event Quotas
                </h2>
                <span className="text-xs text-[#71717A]">
                  Upgrade anytime by paying only the difference (+ 18% GST).
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {organizerPlans.map((plan) => (
                  <GlassCard key={plan.key} className="p-6 flex flex-col justify-between space-y-4">
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-lg font-bold text-[#18181B] font-display">{plan.name}</h3>
                        <StatusBadge color="emerald">{plan.commissionPercent}% commission</StatusBadge>
                      </div>
                      <p className="text-2xl font-extrabold font-mono text-[#065F46]">
                        {formatINR(plan.price)}{' '}
                        <span className="text-xs font-normal text-[#71717A]">/ {plan.billingCycle}</span>
                      </p>
                      <p className="text-xs font-mono text-[#71717A]">
                        Up to {plan.maxEvents} active events • {plan.maxStaffPerEvent} crew/event
                      </p>
                      <ul className="space-y-1.5 text-xs text-[#52525B] pt-2 border-t border-[#E4E4E7]">
                        {(plan.features || []).map((item) => (
                          <li key={item} className="flex items-start gap-2">
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#065F46] shrink-0 mt-0.5" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <Link to="/partners?mode=apply&track=organizer" className="block">
                      <NeonButton variant="emerald" size="sm" className="w-full">
                        Get Started With {plan.name} <ArrowRight className="w-3.5 h-3.5" />
                      </NeonButton>
                    </Link>
                  </GlassCard>
                ))}
              </div>
            </div>
          )}

          {/* Bottom Organiser CTA */}
          <GlassCard className="p-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-lg font-bold text-[#18181B] font-display">Already an Approved Organiser?</h3>
              <p className="text-xs text-[#71717A]">Sign in directly to manage your events, coupons, and ground staff roster.</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link to="/partners?mode=signin&track=organizer">
                <NeonButton variant="glass" size="md">
                  <LogIn className="w-4 h-4" /> Go to Organiser Sign In
                </NeonButton>
              </Link>
              <Link to="/partners?mode=apply&track=organizer">
                <NeonButton variant="emerald" size="md">
                  Open Organiser Registration <ArrowRight className="w-4 h-4" />
                </NeonButton>
              </Link>
            </div>
          </GlassCard>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Primary Vendor CTAs */}
          <GlassCard className="p-6 border-[#FDE68A] bg-[#FFFBEB]/80 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-bold text-[#92400E]">
                Join Free as a Production, AV, Catering, or Security Vendor (₹0 Subscription Fees)
              </p>
              <p className="text-xs text-[#18181B]">
                Only a transparent{' '}
                <strong className="font-mono text-[#B45309]">{vendorCommissionPct}%</strong> platform commission (set by Super Admin) applies when you earn a payout.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link to="/partners?mode=apply&track=vendor">
                <NeonButton variant="amber" size="md">
                  Register Free as Vendor <ArrowRight className="w-4 h-4" />
                </NeonButton>
              </Link>
              <Link to="/partners?mode=signin&track=vendor">
                <NeonButton variant="glass" size="md">
                  <LogIn className="w-4 h-4" /> Vendor Sign In
                </NeonButton>
              </Link>
            </div>
          </GlassCard>

          {/* Vendor Features Grid */}
          <div className="space-y-4">
            <h2 className="text-xl sm:text-2xl font-bold text-[#18181B] font-display">
              Vendor Benefits &amp; Guaranteed Payout Flow
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {VENDOR_FEATURES.map((feat) => {
                const Icon = feat.icon;
                return (
                  <GlassCard key={feat.title} className="p-6 space-y-2.5">
                    <div className="w-10 h-10 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-center text-[#B45309]">
                      <Icon className="w-5 h-5" />
                    </div>
                    <h3 className="text-base font-bold text-[#18181B] font-display">{feat.title}</h3>
                    <p className="text-xs text-[#71717A] leading-relaxed">{feat.desc}</p>
                  </GlassCard>
                );
              })}
            </div>
          </div>

          {/* Vendor 4-Step Payout Architecture */}
          <GlassCard className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-[#18181B] font-display">
                How Organiser &rarr; Vendor Contracting Works
              </h2>
              <StatusBadge color="emerald">₹0 Upfront • {vendorCommissionPct}% Commission Only</StatusBadge>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-1">
                <span className="font-mono font-bold text-[#B45309]">01. Free Onboarding</span>
                <p className="text-[#71717A]">Verify business email and upload KYC docs at ₹0 subscription cost.</p>
              </div>
              <div className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-1">
                <span className="font-mono font-bold text-[#B45309]">02. Bid in Window</span>
                <p className="text-[#71717A]">Submit quotes on Open RFPs or accept direct Organiser Work Orders.</p>
              </div>
              <div className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-1">
                <span className="font-mono font-bold text-[#B45309]">03. Deliver &amp; Upload</span>
                <p className="text-[#71717A]">Complete on-site setup, upload delivery proof, and request payment release.</p>
              </div>
              <div className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-1">
                <span className="font-mono font-bold text-[#065F46]">04. Bank Settlement</span>
                <p className="text-[#71717A]">Organiser approves sign-off and releases funds directly to your bank/UPI.</p>
              </div>
            </div>
          </GlassCard>

          {/* Bottom Vendor CTA */}
          <GlassCard className="p-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-lg font-bold text-[#18181B] font-display">Ready to Start Winning Event Contracts?</h3>
              <p className="text-xs text-[#71717A]">Register free in minutes or sign in to view live RFPs and work orders.</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link to="/partners?mode=signin&track=vendor">
                <NeonButton variant="glass" size="md">
                  <LogIn className="w-4 h-4" /> Go to Vendor Sign In
                </NeonButton>
              </Link>
              <Link to="/partners?mode=apply&track=vendor">
                <NeonButton variant="amber" size="md">
                  Register Free as Vendor <ArrowRight className="w-4 h-4" />
                </NeonButton>
              </Link>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  );
}
