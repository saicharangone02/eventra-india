import React from 'react';
import { Link } from 'react-router-dom';
import { Calendar, MapPin, Users, Bookmark, ArrowUpRight, Armchair, Flame } from 'lucide-react';
import { GlassCard, StatusBadge } from '../ui/GlassUI.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { formatINR, getEventLifecycle } from '../../utils/format.js';

export function EventCard({ event, matchReason, bookmarked, onToggleBookmark }) {
  const { user, isAuthenticated } = useAuth();
  const lifecycle = getEventLifecycle(event);
  const isLive = lifecycle.isLive;
  const isEnded = lifecycle.hasEnded;
  const canRegister = lifecycle.canRegister;
  const tiers = event.ticketTiers || [];
  const minPrice = tiers.length ? Math.min(...tiers.map((t) => t.price)) : 0;
  const totalCap = tiers.reduce((s, t) => s + t.capacity, 0) || 1;
  const totalSold = tiers.reduce((s, t) => s + t.sold, 0);
  const fillPct = Math.min(100, Math.round((totalSold / totalCap) * 100));

  const startObj = event.startDate ? new Date(event.startDate) : null;
  const dayNum = startObj ? startObj.toLocaleDateString('en-IN', { day: '2-digit' }) : '';
  const monthShort = startObj ? startObj.toLocaleDateString('en-IN', { month: 'short' }).toUpperCase() : '';
  const demandLabel = fillPct >= 80 ? 'Almost Full' : fillPct >= 45 ? 'Filling Fast' : 'Seats Open';

  const imgSrc = event.coverImage || '/images/events/ai-summit-bengaluru.jpg';

  return (
    <GlassCard hover className="flex flex-col overflow-hidden group rounded-2xl">
      <div className="relative h-44 sm:h-48 overflow-hidden border-b border-[#E4E4E7] bg-[#EFECE4]">
        <img
          src={imgSrc}
          alt={event.title}
          loading="lazy"
          decoding="async"
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#18181B]/80 via-[#18181B]/15 to-transparent" />

        <div className="absolute top-3 left-3 right-3 flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            <StatusBadge color="emerald">In-Person Venue</StatusBadge>
            {event.seatMap?.enabled && (
              <StatusBadge color="amber">
                <Armchair className="w-3 h-3" /> Reserved Seats
              </StatusBadge>
            )}
            {isLive && (
              <StatusBadge color="rose">
                {isAuthenticated ? 'Live • Reg. Closed' : 'Live Now'}
              </StatusBadge>
            )}
            {canRegister && (
              <StatusBadge color="emerald">Registrations Open</StatusBadge>
            )}
            {lifecycle.phase === 'cutoff' && (
              <StatusBadge color="rose">Booking Closed (6h Cutoff)</StatusBadge>
            )}
            {lifecycle.phase === 'draft' && <StatusBadge color="slate">Draft</StatusBadge>}
            {lifecycle.phase === 'scheduled' && <StatusBadge color="amber">Scheduled</StatusBadge>}
            {!isLive && isEnded && <StatusBadge color="slate">{lifecycle.phase === 'cancelled' ? 'Cancelled' : 'Ended'}</StatusBadge>}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {startObj && (
              <div className="px-2 py-1 rounded-xl bg-white/95 border border-[#E4E4E7] text-center leading-tight shadow-xs">
                <span className="block text-[9px] font-bold uppercase tracking-wider text-[#E11D48]">{monthShort}</span>
                <span className="block text-xs font-extrabold font-mono text-[#18181B]">{dayNum}</span>
              </div>
            )}
            {onToggleBookmark && (
              <button
                onClick={(e) => {
                  e.preventDefault();
                  onToggleBookmark(event._id);
                }}
                className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                  bookmarked
                    ? 'bg-[#065F46] border-[#065F46] text-white'
                    : 'bg-white/95 border-[#E4E4E7] text-[#18181B] hover:bg-white'
                }`}
              >
                <Bookmark className="w-4 h-4" fill={bookmarked ? 'currentColor' : 'none'} />
              </button>
            )}
          </div>
        </div>

        <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-white/95 text-[#18181B] border border-[#E4E4E7]">
            {event.category}
          </span>
          {event.venue?.city && (
            <span className="text-[11px] font-semibold text-white bg-[#18181B]/65 backdrop-blur-xs px-2.5 py-1 rounded-lg flex items-center gap-1">
              <MapPin className="w-3 h-3 text-[#34D399]" /> {event.venue.city}
            </span>
          )}
        </div>
      </div>

      <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
        <div>
          <Link to={`/events/${event._id}`} className="block">
            <h3 className="text-lg font-bold text-[#18181B] font-display group-hover:text-[#065F46] transition-colors line-clamp-2 leading-snug">
              {event.title}
            </h3>
          </Link>
          <p className="text-xs text-[#71717A] mt-1.5 line-clamp-2 leading-relaxed">
            {event.tagline || event.description}
          </p>

          {matchReason && (
            <div className="mt-2.5 px-3 py-1.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-[11px] text-[#065F46] font-medium truncate">
              {matchReason}
            </div>
          )}
        </div>

        <div className="space-y-3">
          <div className="space-y-1.5 text-xs text-[#71717A]">
            <div className="flex items-center gap-2">
              <Calendar className="w-3.5 h-3.5 text-[#065F46] shrink-0" />
              <span className="truncate">
                {startObj ? startObj.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'Upcoming'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <MapPin className="w-3.5 h-3.5 text-[#065F46] shrink-0" />
              <span className="truncate">{event.venue?.name}{event.organizer?.organization ? ` • By ${event.organizer.organization}` : ''}</span>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex justify-between text-[11px] text-[#71717A] font-mono tabular-nums">
              <span className="flex items-center gap-1">
                <Users className="w-3 h-3" /> {totalSold}/{totalCap} booked
              </span>
              <span className={`font-semibold flex items-center gap-1 ${fillPct >= 80 ? 'text-[#E11D48]' : 'text-[#065F46]'}`}>
                {fillPct >= 45 && <Flame className="w-3 h-3" />} {demandLabel} ({fillPct}%)
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#F4F4F5] overflow-hidden border border-[#E4E4E7]">
              <div
                className={`h-full rounded-full ${fillPct >= 80 ? 'bg-[#E11D48]' : 'bg-[#065F46]'}`}
                style={{ width: `${fillPct}%` }}
              />
            </div>
          </div>

          {/* Ticket-Stub Perforated Booking Footer */}
          <div className="pt-3.5 border-t border-dashed border-[#D8D3C6] flex items-center justify-between gap-3">
            <div>
              <span className="text-[10px] uppercase tracking-wider font-semibold text-[#71717A] block">Registration Fee</span>
              <span className="text-lg font-extrabold text-[#18181B] font-mono tabular-nums">
                {minPrice === 0 ? 'Free RSVP' : formatINR(minPrice)}
              </span>
            </div>
            <Link
              to={`/events/${event._id}`}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-gradient-to-b from-[#047857] to-[#065F46] hover:from-[#059669] hover:to-[#047857] text-xs font-semibold text-white shadow-xs transition-all"
            >
              {user?.role === 'vendor' || !canRegister ? (isLive ? 'View Live Event' : 'View Event') : 'Register'} <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </GlassCard>
  );
}
