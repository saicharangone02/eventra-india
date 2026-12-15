import React, { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight, QrCode, Users, ShieldCheck, Armchair, Search, Film, Music4, Cpu,
  MapPin, Calendar, Ticket, TrendingUp, Bot, Sparkles, Compass, BookOpen, CalendarCheck2, Building2, CheckCircle2, Clock
} from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../context/SocketContext.jsx';
import { GlassCard, NeonButton, StatusBadge } from '../components/ui/GlassUI.jsx';
import { EventCard } from '../components/events/EventCard.jsx';
import { formatINR, getEventLifecycle } from '../utils/format.js';

const USAGE_GUIDES = {
  attendee: {
    label: 'For Guests & Attendees',
    ctaLabel: 'Browse Live Shows',
    ctaTo: '/explore',
    steps: [
      { num: '01', title: 'Discover Nearby Shows', desc: 'Filter concerts, tech summits & workshops by city or ask AI Concierge.' },
      { num: '02', title: 'Select Seats (Up to 4)', desc: 'Pick exact rows & seats or tier passes before the 6-hour pre-show cutoff.' },
      { num: '03', title: 'Razorpay & Instant QR', desc: 'Pay securely in INR and download your verified QR E-Ticket & Invoice PDF.' },
      { num: '04', title: 'Scan & Vote Live', desc: 'Check in smoothly at the venue gate and vote in real-time showtime polls.' }
    ]
  },
  organizer: {
    label: 'For Event Organisers',
    ctaLabel: 'Launch as Organiser',
    ctaTo: '/partner-program?track=organizer',
    steps: [
      { num: '01', title: 'Verify Studio KYC', desc: 'Apply online, verify email OTP & upload PAN/GSTIN to unlock your studio.' },
      { num: '02', title: 'Design Custom Venues', desc: 'Create Draft/Scheduled/Published shows with custom seat maps & coupons.' },
      { num: '03', title: 'Assign Ground Staff', desc: 'Invite gate crew by email for camera QR check-ins & box-office cash tracking.' },
      { num: '04', title: 'Tender RFPs & Escrow', desc: 'Post category tenders with bidding windows and track treasury payouts.' }
    ]
  },
  vendor: {
    label: 'For Vendors (₹0 Free)',
    ctaLabel: 'Join Free as Vendor',
    ctaTo: '/partner-program?track=vendor',
    steps: [
      { num: '01', title: '₹0 Joining & KYC', desc: 'Onboard at zero subscription cost; Eventra charges commission only when you earn.' },
      { num: '02', title: 'Submit Verified Quotes', desc: 'Bid inside open RFP windows and generate clean SOW clauses with AI.' },
      { num: '03', title: 'Upload Proof & Deliver', desc: 'Coordinate directly with organisers, upload handover proof & complete milestones.' },
      { num: '04', title: 'Track Ledger & Payouts', desc: 'View exact commission splits, export CSV reports & withdraw to verified bank.' }
    ]
  }
};

export function LandingPage({ onOpenCopilot }) {
  const { user, isAuthenticated } = useAuth();
  const { socket } = useSocket();
  const navigate = useNavigate();
  const [featuredEvents, setFeaturedEvents] = useState([]);
  const [spotlightShow, setSpotlightShow] = useState(null);
  const [featuredLoading, setFeaturedLoading] = useState(true);
  const [heroSearch, setHeroSearch] = useState('');
  const [guideTab, setGuideTab] = useState('attendee');

  const loadFeatured = useCallback(() => {
    apiRequest('/events?featured=true')
      .then((res) => {
        const now = Date.now();
        const list = (res.events || []).filter(
          (ev) => !['draft', 'scheduled', 'completed', 'cancelled'].includes(ev.status) && (!ev.endDate || new Date(ev.endDate).getTime() > now)
        );
        setFeaturedEvents(list.slice(0, 3));
        const withSeats = list.find((e) => e.seatMap?.enabled) || list[0] || null;
        setSpotlightShow(withSeats);
      })
      .catch(() => {})
      .finally(() => setFeaturedLoading(false));
  }, []);

  useEffect(() => {
    loadFeatured();
    const pruneTimer = setInterval(() => {
      const now = Date.now();
      setFeaturedEvents((prev) => prev.filter((ev) => !ev.endDate || new Date(ev.endDate).getTime() > now));
      setSpotlightShow((prev) => (prev && prev.endDate && new Date(prev.endDate).getTime() <= now ? null : prev));
    }, 30000);
    return () => clearInterval(pruneTimer);
  }, [loadFeatured]);

  useEffect(() => {
    if (!socket) return;
    const onExpired = () => loadFeatured();
    const onPublished = () => loadFeatured();
    socket.on('events:expired', onExpired);
    socket.on('events:published', onPublished);
    return () => {
      socket.off('events:expired', onExpired);
      socket.off('events:published', onPublished);
    };
  }, [socket, loadFeatured]);

  const handleHeroSearch = (e) => {
    e.preventDefault();
    const q = heroSearch.trim();
    navigate(q ? `/explore?q=${encodeURIComponent(q)}` : '/explore');
  };

  const collections = [
    { title: 'Symphonic & Live Music', sub: 'Arena concerts & acoustic evenings across Mumbai', icon: Music4, query: 'Mumbai' },
    { title: 'AI & Tech Forums', sub: 'Keynotes, engineering tracks & labs in Bengaluru', icon: Cpu, query: 'Bengaluru' },
    { title: 'Founders Conclaves', sub: 'Leadership salons & VC roundtables in New Delhi', icon: TrendingUp, query: 'New Delhi' },
    { title: 'Gala Film Premieres', sub: 'Reserved recliner IMAX screenings in Hyderabad', icon: Film, query: 'Hyderabad' }
  ];

  const spotlightImg = spotlightShow?.coverImage || '/images/events/ai-summit-bengaluru.jpg';
  const spotlightLifecycle = getEventLifecycle(spotlightShow);
  const activeGuide = USAGE_GUIDES[guideTab];

  return (
    <div className="space-y-12 sm:space-y-16 pb-12 sm:pb-16 pt-4 sm:pt-8">
      {/* First-Impression Hero Showcase */}
      <section className="max-w-[1400px] mx-auto px-3 sm:px-6 space-y-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-10 items-center">
          <div className="lg:col-span-7 space-y-5 sm:space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge color="emerald">
                <Sparkles className="w-3 h-3" /> Welcome to Eventra India
              </StatusBadge>
              <span className="text-[11px] font-mono text-[#6B6B73]">
                Mumbai • Bengaluru • New Delhi • Hyderabad
              </span>
            </div>

            <h1 className="text-[2rem] leading-[1.1] sm:text-5xl lg:text-[3.5rem] font-extrabold tracking-tight font-display text-[#141413]">
              India&apos;s Premier Stage for{' '}
              <span className="brand-gradient-text">Live Shows, Summits &amp; Venue Operations.</span>
            </h1>

            <p className="text-sm sm:text-lg text-[#6B6B73] leading-relaxed max-w-2xl">
              Book verified arena seats and summit passes in seconds, or run complete in-person events with custom seating, ground staff QR gates, and zero-subscription vendor tendering.
            </p>

            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3">
              <Link to="/explore" className="w-full sm:w-auto">
                <NeonButton variant="cyan" size="lg" className="w-full sm:w-auto">
                  Explore Upcoming Shows <ArrowRight className="w-4 h-4" />
                </NeonButton>
              </Link>
              <div className="grid grid-cols-2 sm:flex gap-2.5 sm:gap-3">
                <Link to="/guide" className="w-full sm:w-auto">
                  <NeonButton variant="emerald" size="lg" className="w-full sm:w-auto">
                    <BookOpen className="w-4 h-4" /> How to Use
                  </NeonButton>
                </Link>
                <Link to={isAuthenticated ? '/dashboard' : '/auth'} className="w-full sm:w-auto">
                  <NeonButton variant="glass" size="lg" className="w-full sm:w-auto">
                    {isAuthenticated
                      ? user?.role === 'attendee'
                        ? 'My Passes'
                        : 'Workspace'
                      : 'Sign In'}
                  </NeonButton>
                </Link>
                <NeonButton variant="glass" size="lg" onClick={onOpenCopilot} className="col-span-2 sm:col-span-1 w-full sm:w-auto">
                  <Bot className="w-4 h-4 text-[#D97706]" /> AI Concierge
                </NeonButton>
              </div>
            </div>

            {/* Event Search Bar */}
            <GlassCard className="p-3.5 sm:p-5 space-y-3 border-[#E2DDD2]">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#141413] flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5 text-[#065F46]" /> Find Your Next In-Person Experience
                </span>
                <span className="hidden sm:inline text-[11px] font-mono text-[#71717A]">
                  Bookings close 6h before showtime
                </span>
              </div>
              <form onSubmit={handleHeroSearch} className="flex flex-col sm:flex-row gap-2.5">
                <input
                  value={heroSearch}
                  onChange={(e) => setHeroSearch(e.target.value)}
                  placeholder="Mumbai music, Bengaluru AI summit, or venue..."
                  className="glass-input flex-1 rounded-xl px-4 py-2.5 text-sm"
                />
                <NeonButton type="submit" variant="emerald" size="md" className="w-full sm:w-auto">
                  Search Shows
                </NeonButton>
              </form>
              <div className="flex sm:flex-wrap items-center gap-2 pt-1 text-[11px] overflow-x-auto no-scrollbar pb-0.5">
                <span className="text-[#6B6B73] font-medium shrink-0">Cities:</span>
                {['Mumbai', 'Bengaluru', 'New Delhi', 'Hyderabad', 'Pune'].map((city) => (
                  <button
                    key={city}
                    type="button"
                    onClick={() => navigate(`/explore?q=${encodeURIComponent(city)}`)}
                    className="shrink-0 px-3 py-1 rounded-full bg-[#FAF8F4] hover:bg-[#ECFDF5] border border-[#E2DDD2] hover:border-[#047857] text-[#141413] font-medium transition-colors cursor-pointer"
                  >
                    {city}
                  </button>
                ))}
              </div>
              <div className="flex sm:flex-wrap items-center gap-2 text-[11px] overflow-x-auto no-scrollbar pb-0.5">
                <span className="text-[#6B6B73] font-medium shrink-0">Formats:</span>
                {['Music & Culture', 'AI & Tech', 'Design & Creative', 'Startup & VC'].map((topic) => (
                  <button
                    key={topic}
                    type="button"
                    onClick={() => navigate(`/explore?q=${encodeURIComponent(topic)}`)}
                    className="shrink-0 px-3 py-1 rounded-full bg-white hover:bg-[#FFFBEB] border border-[#E2DDD2] hover:border-[#D97706] text-[#52525B] font-medium transition-colors cursor-pointer"
                  >
                    {topic}
                  </button>
                ))}
              </div>
            </GlassCard>
          </div>

          {/* Right: Live Featured Ticket-Stub Spotlight Card */}
          <div className="lg:col-span-5">
            {featuredLoading ? (
              <div className="bg-white border border-[#E4E4E7] rounded-3xl h-[390px] animate-pulse" />
            ) : spotlightShow ? (
              <GlassCard className="overflow-hidden glass-elevated rounded-3xl">
                <div className="relative h-52 sm:h-64 overflow-hidden border-b border-[#E4E4E7] bg-[#EFECE4]">
                  <img
                    src={spotlightImg}
                    alt={spotlightShow.title}
                    fetchPriority="high"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#18181B]/85 via-[#18181B]/25 to-transparent" />
                  <div className="absolute top-3.5 right-3.5 flex items-center justify-end">
                    <StatusBadge
                      color={
                        spotlightLifecycle.isLive || spotlightLifecycle.phase === 'cutoff'
                          ? 'rose'
                          : 'emerald'
                      }
                    >
                      {spotlightLifecycle.isLive
                        ? 'Live Now • Reg. Closed'
                        : spotlightLifecycle.phase === 'cutoff'
                          ? 'Booking Closed (6h Cutoff)'
                          : 'Registrations Open'}
                    </StatusBadge>
                  </div>
                  <div className="absolute bottom-3.5 left-4 right-4 space-y-1">
                    <span className="inline-block text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-md bg-white/90 text-[#065F46]">
                      {spotlightShow.category}
                    </span>
                    <h3 className="text-lg sm:text-xl font-extrabold text-white font-display leading-snug">{spotlightShow.title}</h3>
                    <p className="text-xs text-white/90 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                      <span className="truncate">{spotlightShow.venue?.name} • {spotlightShow.venue?.city}</span>
                    </p>
                  </div>
                </div>

                <div className="p-4 sm:p-5 space-y-4">
                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    {(spotlightShow.seatMap?.sections?.length
                      ? spotlightShow.seatMap.sections
                      : spotlightShow.ticketTiers || []
                    ).slice(0, 3).map((item) => (
                      <div key={item.name} className="p-2 sm:p-2.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] min-w-0">
                        <p className="text-[#71717A] truncate text-[10px] sm:text-[11px]">{item.name}</p>
                        <p className="font-mono font-bold text-[#18181B] mt-0.5 text-xs sm:text-sm truncate">
                          {item.price === 0 ? 'Free' : formatINR(item.price)}
                        </p>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between pt-3.5 border-t border-dashed border-[#D8D3C6]">
                    <div className="text-xs text-[#71717A] flex items-center gap-1.5 font-mono">
                      <Calendar className="w-3.5 h-3.5 text-[#065F46]" />
                      <span>
                        {spotlightShow.startDate
                          ? new Date(spotlightShow.startDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
                          : 'Upcoming'}
                      </span>
                    </div>
                    {user?.role !== 'vendor' && (
                      <NeonButton
                        variant="emerald"
                        size="sm"
                        onClick={() => navigate(`/events/${spotlightShow._id}`)}
                      >
                        <Ticket className="w-4 h-4" />{' '}
                        {spotlightLifecycle.canRegister
                          ? 'Register Now →'
                          : spotlightLifecycle.isLive
                          ? 'Open Live Event →'
                          : 'View Event →'}
                      </NeonButton>
                    )}
                  </div>
                </div>
              </GlassCard>
            ) : (
              <GlassCard className="p-8 space-y-4 text-center">
                <Ticket className="w-10 h-10 text-[#065F46] mx-auto" />
                <h3 className="text-xl font-bold text-[#18181B] font-display">Host or Discover Live Events</h3>
                <p className="text-sm text-[#71717A]">
                  Browse upcoming summits, concerts, and exhibitions across India or launch your own show in minutes.
                </p>
                <div className="flex justify-center gap-3 pt-2">
                  <Link to="/explore">
                    <NeonButton variant="cyan" size="sm">Explore Events</NeonButton>
                  </Link>
                  <Link to="/partners">
                    <NeonButton variant="glass" size="sm">Host an Event</NeonButton>
                  </Link>
                </div>
              </GlassCard>
            )}
          </div>
        </div>

        {/* Platform Trust & Quick Highlights Bar */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {[
            { icon: QrCode, title: 'HMAC-Signed QR Passes', sub: 'Tamper-proof instant E-Ticket & Invoice PDF' },
            { icon: Clock, title: '6-Hour Booking Cutoff', sub: 'Transparent locks before scheduled showtime' },
            { icon: ShieldCheck, title: 'KYC & Role Isolation', sub: 'Verified organisers, venues & private crew portals' },
            { icon: CheckCircle2, title: '₹0 Vendor Onboarding', sub: 'Commission applies only on completed sales' }
          ].map((item) => (
            <GlassCard key={item.title} className="p-4 flex items-start gap-3 bg-white/80">
              <div className="w-9 h-9 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center text-[#065F46] shrink-0">
                <item.icon className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-[#141413] font-display">{item.title}</p>
                <p className="text-[11px] text-[#6B6B73] mt-0.5 leading-snug">{item.sub}</p>
              </div>
            </GlassCard>
          ))}
        </div>
      </section>

      {/* Interactive Welcome User Guide ("How to Use Eventra") */}
      <section className="max-w-[1400px] mx-auto px-3 sm:px-6 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-mono uppercase tracking-widest text-[#B45309] font-semibold">
              First-Time Visitor Guide
            </p>
            <h2 className="text-xl sm:text-3xl font-bold text-[#141413] font-display mt-1">
              How Eventra Works — Quick Start by Role
            </h2>
          </div>

          <div className="grid grid-cols-3 p-1 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] gap-1 w-full md:w-auto">
            {[
              { id: 'attendee', label: 'Guests', icon: Compass },
              { id: 'organizer', label: 'Organisers', icon: CalendarCheck2 },
              { id: 'vendor', label: 'Vendors', icon: Building2 }
            ].map((item) => {
              const Icon = item.icon;
              const active = guideTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setGuideTab(item.id)}
                  className={`px-3 sm:px-4 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    active ? 'bg-[#065F46] text-white' : 'text-[#71717A] hover:text-[#18181B]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <GlassCard className="p-5 sm:p-7 space-y-5 bg-gradient-to-br from-white to-[#FAF8F4]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <StatusBadge color={guideTab === 'vendor' ? 'amber' : guideTab === 'organizer' ? 'cyan' : 'emerald'}>
              {activeGuide.label}
            </StatusBadge>
            <div className="flex flex-wrap gap-2">
              <Link to="/guide">
                <NeonButton variant="glass" size="sm">
                  <BookOpen className="w-3.5 h-3.5" /> Read Full Guide
                </NeonButton>
              </Link>
              <Link to={activeGuide.ctaTo}>
                <NeonButton variant="emerald" size="sm">
                  {activeGuide.ctaLabel} <ArrowRight className="w-3.5 h-3.5" />
                </NeonButton>
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {activeGuide.steps.map((step) => (
              <div key={step.num} className="p-4 rounded-2xl bg-white border border-[#E4E4E7] space-y-2">
                <span className="inline-block font-mono text-[11px] font-bold px-2 py-0.5 rounded-md bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46]">
                  STEP {step.num}
                </span>
                <h3 className="font-bold text-sm text-[#141413] font-display">{step.title}</h3>
                <p className="text-xs text-[#6B6B73] leading-relaxed">{step.desc}</p>
              </div>
            ))}
          </div>
        </GlassCard>
      </section>

      {/* City Editions */}
      <section className="max-w-[1400px] mx-auto px-3 sm:px-6 space-y-4 sm:space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs font-mono uppercase tracking-widest text-[#B45309] font-semibold">City Editions</p>
            <h2 className="text-xl sm:text-3xl font-bold text-[#141413] font-display mt-1">Signature Hubs Across India</h2>
          </div>
          <Link to="/explore" className="text-xs font-semibold text-[#065F46] hover:underline">
            Browse full directory →
          </Link>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {collections.map((c) => (
            <button
              key={c.title}
              onClick={() => navigate(`/explore?q=${encodeURIComponent(c.query)}`)}
              className="text-left bg-white border border-[#E6E2D8] glass-panel-hover rounded-2xl p-3.5 sm:p-5 space-y-2.5 sm:space-y-3 cursor-pointer"
            >
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br from-[#ECFDF5] to-[#FEF3C7]/60 border border-[#A7F3D0] flex items-center justify-center text-[#065F46]">
                <c.icon className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div>
                <h3 className="font-bold text-[#141413] font-display text-sm sm:text-base leading-snug">{c.title}</h3>
                <p className="text-[11px] sm:text-xs text-[#6B6B73] mt-1 leading-relaxed">{c.sub}</p>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Featured Events */}
      {(featuredLoading || featuredEvents.length > 0) && (
        <section className="max-w-[1400px] mx-auto px-3 sm:px-6 space-y-5 sm:space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-mono uppercase tracking-widest text-[#B45309] font-semibold">Featured Events</p>
              <h2 className="text-xl sm:text-3xl font-bold text-[#141413] font-display mt-1">
                Highlighted Summits &amp; Live Performances
              </h2>
            </div>
            <Link to="/explore">
              <NeonButton variant="glass" size="sm">View All Shows</NeonButton>
            </Link>
          </div>
          {featuredLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6">
              {[1, 2, 3].map((n) => (
                <div key={n} className="bg-white border border-[#E4E4E7] rounded-2xl h-80 animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6">
              {featuredEvents.map((ev) => (
                <EventCard key={ev._id} event={ev} />
              ))}
            </div>
          )}
        </section>
      )}

      {/* Platform Highlights */}
      <section className="max-w-[1400px] mx-auto px-3 sm:px-6 space-y-5 sm:space-y-6">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold text-[#141413] font-display">
            Crafted for Effortless Live Evenings
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          <GlassCard className="md:col-span-6 p-6 space-y-2.5 bg-gradient-to-br from-white to-[#FAF8F4]">
            <div className="w-10 h-10 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-center text-[#065F46]">
              <Armchair className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-bold text-[#141413] font-display">Interactive Venue Seat Selection</h3>
            <p className="text-sm text-[#6B6B73] leading-relaxed">
              Preview exact row sightlines across amphitheaters and convention halls with live seat availability and instant reservation locks.
            </p>
          </GlassCard>

          <GlassCard className="md:col-span-6 p-6 space-y-2.5 bg-gradient-to-br from-white to-[#FAF8F4]">
            <div className="w-10 h-10 rounded-xl bg-[#FEF3C7]/80 border border-[#FDE68A] flex items-center justify-center text-[#B45309]">
              <QrCode className="w-5 h-5" />
            </div>
            <h3 className="text-lg font-bold text-[#141413] font-display">Verified QR Passes &amp; Seamless Gate Entry</h3>
            <p className="text-sm text-[#6B6B73] leading-relaxed">
              Receive downloadable QR E-Tickets right after checkout, track refund updates in one place, and breeze past venue scanners.
            </p>
          </GlassCard>

          <GlassCard className="md:col-span-4 p-6 space-y-2.5">
            <Users className="w-6 h-6 text-[#065F46]" />
            <h3 className="text-base font-bold text-[#141413] font-display">Showtime Polls &amp; Stage Q&amp;A</h3>
            <p className="text-xs text-[#6B6B73] leading-relaxed">
              Participate in live stage polls exclusively during ongoing shows and upvote speaker questions in real time.
            </p>
          </GlassCard>

          <GlassCard className="md:col-span-4 p-6 space-y-2.5">
            <Bot className="w-6 h-6 text-[#D97706]" />
            <h3 className="text-base font-bold text-[#141413] font-display">Dedicated AI Event Concierge</h3>
            <p className="text-xs text-[#6B6B73] leading-relaxed">
              Get instant answers on gate entry, stage schedules, ticket perks, and directions tailored specifically to the show you are viewing.
            </p>
          </GlassCard>

          <GlassCard className="md:col-span-4 p-6 space-y-2.5">
            <ShieldCheck className="w-6 h-6 text-[#065F46]" />
            <h3 className="text-base font-bold text-[#141413] font-display">Organizer &amp; Partner Studio</h3>
            <p className="text-xs text-[#6B6B73] leading-relaxed">
              Publish custom show visuals, coordinate ground staff check-in gates, and collaborate with verified stall &amp; production partners.
            </p>
          </GlassCard>
        </div>
      </section>

      {/* Bottom Onboarding & Partner Invitation */}
      <section className="max-w-[1400px] mx-auto px-3 sm:px-6">
        <GlassCard className="p-6 sm:p-10 bg-gradient-to-br from-[#ECFDF5]/80 to-[#FAF8F4] border-[#A7F3D0] flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-2xl">
            <StatusBadge color="emerald">Ready to Experience Live India?</StatusBadge>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-[#141413] font-display">
              Book Your Seat, Host an Event, or Join Free as a Vendor Partner
            </h2>
            <p className="text-xs sm:text-sm text-[#52525B] leading-relaxed">
              Create an attendee pass account in seconds, explore the step-by-step platform guide, or apply to host live events and win tenders at ₹0 vendor registration fees.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            <Link to="/explore">
              <NeonButton variant="emerald" size="md">
                Explore Live Events <ArrowRight className="w-4 h-4" />
              </NeonButton>
            </Link>
            <Link to="/guide">
              <NeonButton variant="glass" size="md">
                <BookOpen className="w-4 h-4" /> User Guide
              </NeonButton>
            </Link>
            <Link to="/partner-program">
              <NeonButton variant="amber" size="md">
                Partner With Eventra
              </NeonButton>
            </Link>
          </div>
        </GlassCard>
      </section>
    </div>
  );
}
