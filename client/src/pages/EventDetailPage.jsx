import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Calendar, MapPin, Ticket, MessageSquare, Star,
  ThumbsUp, CheckCircle2, Radio, Clock, User, BarChart3, Download, Bot, Send, Sparkles
} from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../context/SocketContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { GlassCard, NeonButton, StatusBadge } from '../components/ui/GlassUI.jsx';
import { formatINR, isEventLiveNow, getEventLifecycle } from '../utils/format.js';

const CONCIERGE_QUICK_PROMPTS = [
  'Venue address & gate entry',
  'Pass prices & availability',
  'Keynote timing & speakers',
  'Seats & availability'
];

export function EventDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, isAuthenticated } = useAuth();
  const { socket } = useSocket();
  const { toast } = useToast();

  const [event, setEvent] = useState(null);
  const [interactions, setInteractions] = useState({ questions: [], reviews: [], summary: {} });
  const [polls, setPolls] = useState([]);
  const [pollLiveAllowed, setPollLiveAllowed] = useState(false);
  const [newPollQuestion, setNewPollQuestion] = useState('');
  const [newPollOptions, setNewPollOptions] = useState('');
  const [loading, setLoading] = useState(true);
  const [liveBanner, setLiveBanner] = useState(null);
  const [engagementTab, setEngagementTab] = useState('qa');
  const [agendaTrack, setAgendaTrack] = useState('All');

  const [questionText, setQuestionText] = useState('');
  const [reviewText, setReviewText] = useState('');
  const [reviewRating, setReviewRating] = useState(5);

  const [conciergeQ, setConciergeQ] = useState('');
  const [conciergeMessages, setConciergeMessages] = useState([]);
  const [conciergeEngine, setConciergeEngine] = useState('Gemini Live AI');
  const [askingConcierge, setAskingConcierge] = useState(false);
  const [joiningWaitlist, setJoiningWaitlist] = useState(false);
  const [waitlistJoined, setWaitlistJoined] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const eventRef = useRef(null);
  eventRef.current = event;

  const loadData = useCallback(async () => {
    setPolls([]);
    setPollLiveAllowed(false);
    try {
      const [evRes, intRes, pollRes] = await Promise.all([
        apiRequest(`/events/${id}`),
        apiRequest(`/interactions/event/${id}`),
        isAuthenticated
          ? apiRequest(`/interactions/polls/event/${id}`).catch(() => ({ isLiveShow: false, polls: [] }))
          : Promise.resolve({ isLiveShow: false, polls: [] })
      ]);
      const loadedEv = evRes.event;
      const canShowPolls = Boolean(isAuthenticated && pollRes.isLiveShow && isEventLiveNow(loadedEv));
      setEvent(loadedEv);
      setInteractions(intRes);
      setPollLiveAllowed(canShowPolls);
      setPolls(canShowPolls ? (pollRes.polls || []) : []);
      setEngagementTab((prev) => {
        if (canShowPolls && prev === 'qa') return 'polls';
        if (!canShowPolls && prev === 'polls') return 'qa';
        return prev;
      });
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [id, isAuthenticated, toast]);

  useEffect(() => {
    setEvent(null);
    setPolls([]);
    setPollLiveAllowed(false);
    setConciergeMessages([]);
    setAgendaTrack('All');
    setEngagementTab('qa');
    setLoading(true);
    loadData();
  }, [id, loadData]);

  useEffect(() => {
    if (!event) return;
    const interval = setInterval(() => {
      const currentNow = Date.now();
      setNowTick(currentNow);
      if (event.status === 'completed' || (event.endDate && new Date(event.endDate).getTime() <= currentNow)) {
        toast('This event has ended and is no longer listed.', 'info');
        navigate('/explore');
        return;
      }
      if (!isEventLiveNow(event, currentNow)) {
        setPollLiveAllowed(false);
        setPolls([]);
        setEngagementTab((prev) => (prev === 'polls' ? 'qa' : prev));
      }
    }, 10000);
    return () => clearInterval(interval);
  }, [event]);

  useEffect(() => {
    if (!socket || !id) return;
    socket.emit('join:event', id);

    const onInteraction = () => loadData();
    const onSeatsUpdated = () => {
      loadData();
      toast('Seat availability just updated live.', 'info');
    };
    const onPollUpdate = (updatedPoll) => {
      if (!isAuthenticated || !isEventLiveNow(eventRef.current)) return;
      if (!updatedPoll?._id) return loadData();
      const pollEvId = String(updatedPoll.event?._id || updatedPoll.event || '');
      if (pollEvId && pollEvId !== String(id)) return;
      setPolls((prev) => {
        const exists = prev.some((p) => p._id === updatedPoll._id);
        return exists
          ? prev.map((p) => (p._id === updatedPoll._id ? updatedPoll : p))
          : [updatedPoll, ...prev];
      });
    };
    const onPollAutoClosed = ({ eventId }) => {
      if (String(eventId) === String(id)) {
        setPollLiveAllowed(false);
        setPolls([]);
        setEngagementTab((prev) => (prev === 'polls' ? 'qa' : prev));
      }
    };
    const onAnnouncement = (payload) => {
      setLiveBanner(payload);
      toast(`Announcement: ${payload.title}`, 'info');
    };

    socket.on('interaction:created', onInteraction);
    socket.on('event:announcement', onAnnouncement);
    socket.on('ticket:booked', onInteraction);
    socket.on('poll:updated', onPollUpdate);
    socket.on('poll:auto_closed', onPollAutoClosed);
    socket.on('seats:updated', onSeatsUpdated);

    return () => {
      socket.emit('leave:event', id);
      socket.off('interaction:created', onInteraction);
      socket.off('event:announcement', onAnnouncement);
      socket.off('ticket:booked', onInteraction);
      socket.off('poll:updated', onPollUpdate);
      socket.off('poll:auto_closed', onPollAutoClosed);
      socket.off('seats:updated', onSeatsUpdated);
    };
  }, [socket, id, isAuthenticated, loadData, toast, pollLiveAllowed]);

  const askConcierge = async (overrideQ) => {
    const query = (overrideQ ?? conciergeQ).trim();
    if (!query || askingConcierge || !event?._id) return;
    setConciergeMessages((prev) => [...prev, { role: 'user', text: query }]);
    if (!overrideQ) setConciergeQ('');
    setAskingConcierge(true);
    try {
      const res = await apiRequest(`/ai/concierge/${event._id}`, {
        method: 'POST',
        body: { question: query }
      });
      if (res.engine) setConciergeEngine(res.engine);
      setConciergeMessages((prev) => [...prev, { role: 'assistant', text: res.answer }]);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setAskingConcierge(false);
    }
  };

  const submitQuestion = async (e) => {
    e.preventDefault();
    if (!isAuthenticated) return navigate('/auth');
    try {
      await apiRequest(`/interactions/event/${event._id}`, {
        method: 'POST',
        body: { type: 'question', content: questionText, sessionTitle: event.agenda?.[0]?.title || 'Main Stage' }
      });
      setQuestionText('');
      toast('Question submitted to live Q&A.', 'success');
      loadData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const submitReview = async (e) => {
    e.preventDefault();
    if (!isAuthenticated) return navigate('/auth');
    try {
      await apiRequest(`/interactions/event/${event._id}`, {
        method: 'POST',
        body: { type: 'review', content: reviewText, rating: reviewRating }
      });
      setReviewText('');
      toast('Feedback submitted.', 'success');
      loadData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleUpvote = async (itemId) => {
    if (!isAuthenticated) return navigate('/auth');
    try {
      await apiRequest(`/interactions/${itemId}/upvote`, { method: 'POST' });
      loadData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleVotePoll = async (pollId, optionId) => {
    if (!isAuthenticated) return navigate('/auth');
    try {
      const res = await apiRequest(`/interactions/polls/${pollId}/vote`, {
        method: 'POST',
        body: { optionId }
      });
      if (res.poll) {
        setPolls((prev) => prev.map((p) => (p._id === pollId ? res.poll : p)));
      }
      toast('Vote recorded live!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleCreatePoll = async (e) => {
    e.preventDefault();
    const opts = newPollOptions.split(',').map((s) => s.trim()).filter(Boolean);
    if (opts.length < 2) {
      toast('Enter at least 2 comma-separated options.', 'error');
      return;
    }
    try {
      await apiRequest(`/interactions/polls/event/${event._id}`, {
        method: 'POST',
        body: { question: newPollQuestion, options: opts }
      });
      setNewPollQuestion('');
      setNewPollOptions('');
      toast('Live poll launched.', 'success');
      loadData();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const handleDownloadICS = () => {
    const fmt = (d) => new Date(d).toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Eventra India//Event Platform//EN',
      'BEGIN:VEVENT',
      `UID:${event._id}@eventra.in`,
      `DTSTART:${fmt(event.startDate)}`,
      `DTEND:${fmt(event.endDate)}`,
      `SUMMARY:${event.title}`,
      `LOCATION:${event.venue?.name || ''}, ${event.venue?.city || ''}`,
      `DESCRIPTION:${(event.tagline || event.description || '').replace(/\n/g, ' ')}`,
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');

    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${event.slug || 'event'}.ics`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Calendar invite (.ics) downloaded.', 'success');
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 py-12">
        <div className="bg-white border border-[#E4E4E7] rounded-2xl h-96 animate-pulse" />
      </div>
    );
  }
  if (!event) return null;

  const imgSrc = event.coverImage || '/images/events/ai-summit-bengaluru.jpg';
  const lifecycle = getEventLifecycle(event, nowTick);
  const canRegister = lifecycle.canRegister;
  const hasEnded = lifecycle.hasEnded;
  const showCancelledOrClosed = !canRegister && !lifecycle.isLive;
  const showLivePolls = Boolean(isAuthenticated && lifecycle.isLive && pollLiveAllowed);
  const tiers = event.ticketTiers || [];
  const tracks = ['All', ...new Set((event.agenda || []).map((a) => a.track).filter(Boolean))];
  const visibleAgenda = (event.agenda || []).filter((s) => agendaTrack === 'All' || s.track === agendaTrack);

  return (
    <div className="max-w-[1400px] mx-auto px-3 sm:px-6 py-4 sm:py-8 space-y-5 sm:space-y-8">
      {showCancelledOrClosed && (
        <div className="p-3.5 sm:p-4 rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] text-xs sm:text-sm text-[#9F1239] font-medium">
          {lifecycle.registrationClosedReason || `This event is marked ${event.status.toUpperCase()}.`} Live polls are closed.
        </div>
      )}

      {lifecycle.isLive && (
        <div className="p-3.5 sm:p-4 rounded-2xl bg-[#ECFDF5] border border-[#A7F3D0] text-xs sm:text-sm text-[#065F46] font-medium flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Event In Progress:</strong> Registrations are now closed since the event has started.
          </span>
          {showLivePolls && (
            <StatusBadge color="rose"><Radio className="w-3 h-3 animate-pulse" /> Live Polls Active</StatusBadge>
          )}
        </div>
      )}

      {liveBanner && (
        <div className="p-3.5 sm:p-4 rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] flex items-center gap-3">
          <Radio className="w-5 h-5 text-[#E11D48] animate-pulse shrink-0" />
          <div className="text-xs sm:text-sm">
            <span className="font-bold text-[#18181B]">{liveBanner.title}: </span>
            <span className="text-[#71717A]">{liveBanner.message}</span>
          </div>
        </div>
      )}

      {/* Event Cover Hero + Passes Summary Rail */}
      <GlassCard className="overflow-hidden">
        <div className="relative min-h-[290px] sm:min-h-[360px] flex flex-col justify-end overflow-hidden border-b border-[#E4E4E7] bg-[#18181B]">
          <img src={imgSrc} alt={event.title} decoding="async" className="absolute inset-0 w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#18181B]/90 via-[#18181B]/45 to-transparent" />

          <div className="relative z-10 p-4 sm:p-8 space-y-2.5 sm:space-y-3">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <StatusBadge color="emerald">{event.category}</StatusBadge>
              <StatusBadge color="emerald">In-Person Venue</StatusBadge>
              {event.seatMap?.enabled && <StatusBadge color="amber">Reserved Seating</StatusBadge>}
              {showLivePolls && (
                <StatusBadge color="rose">
                  <Radio className="w-3 h-3 animate-pulse" /> Showtime Live
                </StatusBadge>
              )}
            </div>
            <h1 className="text-xl sm:text-4xl font-bold text-white font-display leading-snug">{event.title}</h1>
            {event.tagline && <p className="text-xs sm:text-base text-white/90 max-w-3xl">{event.tagline}</p>}

            <div className="flex flex-wrap items-center gap-3 sm:gap-5 pt-1 text-xs sm:text-sm text-white/90">
              <span className="flex items-center gap-1.5 sm:gap-2">
                <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                {new Date(event.startDate).toLocaleString('en-IN')}
              </span>
              <span className="flex items-center gap-1.5 sm:gap-2">
                <MapPin className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                {event.venue?.name} • {event.venue?.city}
              </span>
              <span className="flex items-center gap-1.5 sm:gap-2">
                <User className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                Hosted by {event.organizer?.organization || event.organizer?.name}
              </span>
            </div>
          </div>
        </div>

        <div className="p-4 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
          <div className="lg:col-span-7 space-y-4">
            <p className="text-sm text-[#71717A] leading-relaxed">{event.description}</p>
            <div className="flex flex-wrap items-center gap-2.5">
              <NeonButton variant="glass" size="sm" onClick={handleDownloadICS}>
                <Download className="w-4 h-4" /> .ICS Calendar
              </NeonButton>
              {showLivePolls && (
                <NeonButton
                  variant="rose"
                  size="sm"
                  onClick={() => {
                    setEngagementTab('polls');
                    document.getElementById('live-engagement')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                >
                  <Radio className="w-4 h-4 animate-pulse" /> Live Polls ({polls.length})
                </NeonButton>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 p-4 rounded-2xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono uppercase tracking-wider text-[#71717A]">Registration Slots &amp; Fees (INR)</span>
              {canRegister && (
                <span className="text-[11px] font-mono text-[#065F46] font-semibold">Max 4 slots / user</span>
              )}
            </div>
            {tiers.length > 0 && (
              <div className="space-y-2">
                {tiers.map((tier) => {
                  const left = Math.max(0, (tier.capacity || 0) - (tier.sold || 0));
                  return (
                    <div key={tier._id || tier.name} className="flex items-center justify-between text-xs px-3 py-2 rounded-xl bg-white border border-[#E4E4E7]">
                      <div>
                        <p className="font-semibold text-[#18181B]">{tier.name}</p>
                        <p className="text-[11px] font-mono text-[#71717A]">{left} remaining</p>
                      </div>
                      <span className="font-mono font-bold text-[#065F46] text-sm">
                        {tier.price === 0 ? 'Free' : formatINR(tier.price)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
            {(() => {
              const totalRemaining = tiers.reduce((sum, t) => sum + Math.max(0, (t.capacity || 0) - (t.sold || 0)), 0);
              const isSoldOut = tiers.length > 0 && totalRemaining === 0;
              if (user?.role === 'vendor' || !canRegister) {
                return (
                  <p className="text-xs text-[#71717A] font-medium text-center py-1">
                    {user?.role === 'vendor'
                      ? 'Vendor accounts cannot register as event attendees.'
                      : lifecycle.registrationClosedReason || 'Registrations are closed for this event.'}
                  </p>
                );
              }
              if (isSoldOut) {
                return (
                  <NeonButton
                    variant="amber"
                    className="w-full"
                    disabled={joiningWaitlist || waitlistJoined}
                    onClick={async () => {
                      if (!isAuthenticated) return navigate('/auth');
                      setJoiningWaitlist(true);
                      try {
                        const res = await apiRequest(`/events/${event._id}/waitlist`, {
                          method: 'POST',
                          body: { tierName: tiers[0]?.name || 'General', seatsRequested: 1 }
                        });
                        setWaitlistJoined(true);
                        toast(res.message || 'Joined waitlist!', 'success');
                      } catch (err) {
                        toast(err.message, 'error');
                      } finally {
                        setJoiningWaitlist(false);
                      }
                    }}
                  >
                    <Clock className="w-4 h-4" />
                    {waitlistJoined ? 'On Priority Waitlist' : joiningWaitlist ? 'Joining...' : 'Full — Join Registration Waitlist'}
                  </NeonButton>
                );
              }
              return (
                <NeonButton
                  variant="cyan"
                  className="w-full"
                  onClick={() => (isAuthenticated ? navigate(`/checkout/${event._id}`) : navigate('/auth'))}
                >
                  <Ticket className="w-4 h-4" /> Register Now
                </NeonButton>
              );
            })()}
          </div>
        </div>
      </GlassCard>

      {/* Venue Seating Sections Overview */}
      {canRegister && event.seatMap?.enabled && event.seatMap.sections?.length > 0 && (
        <GlassCard className="p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <StatusBadge color="emerald">{event.seatMap.layoutType?.toUpperCase() || 'THEATER'} SEATING</StatusBadge>
              <h2 className="text-xl font-bold text-[#18181B] font-display mt-1.5">
                Venue Seat Sections — {event.seatMap.stageLabel}
              </h2>
            </div>
            {user?.role !== 'vendor' && (
              <NeonButton
                variant="cyan"
                size="sm"
                onClick={() => (isAuthenticated ? navigate(`/checkout/${event._id}`) : navigate('/auth'))}
              >
                Register &amp; Pick Slots
              </NeonButton>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {event.seatMap.sections.map((sec) => {
              const totalSec = (sec.rowLabels?.length || 0) * (sec.seatsPerRow || 10);
              const bookedInSec = (event.seatMap.bookedSeats || []).filter((s) =>
                (sec.rowLabels || []).some((r) => s.startsWith(r))
              ).length;
              return (
                <div key={sec._id || sec.name} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] flex items-center justify-between">
                  <div>
                    <p className="font-bold text-[#18181B] text-sm">{sec.name}</p>
                    <p className="text-xs text-[#71717A] font-mono">
                      Rows {sec.rowLabels?.join(', ')} • {Math.max(0, totalSec - bookedInSec)}/{totalSec} open
                    </p>
                  </div>
                  <span className="font-mono font-bold text-[#065F46] text-base">{formatINR(sec.price)}</span>
                </div>
              );
            })}
          </div>
        </GlassCard>
      )}

      {/* Event AI Concierge + Schedule (Left) | Tabbed Live Engagement (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-6">
          {/* AI Event Concierge with Quick Prompts & Thread */}
          <GlassCard className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#18181B] font-display flex items-center gap-2">
                <Bot className="w-5 h-5 text-[#065F46]" /> Event AI Q&amp;A Concierge
              </h2>
              <StatusBadge color="emerald">
                <Sparkles className="w-3 h-3" /> {conciergeEngine}
              </StatusBadge>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {CONCIERGE_QUICK_PROMPTS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={askingConcierge}
                  onClick={() => askConcierge(chip)}
                  className="text-xs px-3 py-1.5 rounded-full bg-[#FAF9F6] hover:bg-[#ECFDF5] border border-[#E4E4E7] hover:border-[#065F46] text-[#18181B] font-medium transition-colors cursor-pointer"
                >
                  {chip}
                </button>
              ))}
            </div>

            {conciergeMessages.length > 0 && (
              <div className="space-y-2.5 max-h-60 overflow-y-auto p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7]">
                {conciergeMessages.map((msg, idx) => (
                  <div key={idx} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[88%] px-3.5 py-2 rounded-xl text-xs leading-relaxed whitespace-pre-line ${
                        msg.role === 'user'
                          ? 'bg-[#065F46] text-white'
                          : 'bg-white border border-[#E4E4E7] text-[#18181B]'
                      }`}
                    >
                      {msg.text}
                    </div>
                  </div>
                ))}
                {askingConcierge && (
                  <p className="text-[11px] font-mono text-[#71717A]">Asking Gemini Concierge...</p>
                )}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                askConcierge();
              }}
              className="flex gap-2"
            >
              <input
                value={conciergeQ}
                onChange={(e) => setConciergeQ(e.target.value)}
                placeholder="Ask anything about venue logistics, passes, sessions, or speakers..."
                className="glass-input flex-1 rounded-xl px-3.5 py-2 text-sm"
              />
              <NeonButton type="submit" size="sm" variant="cyan" disabled={askingConcierge}>
                <Send className="w-3.5 h-3.5" /> {askingConcierge ? 'Sending...' : 'Ask'}
              </NeonButton>
            </form>
          </GlassCard>

          {/* Agenda with Track Filters */}
          <GlassCard className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-bold text-[#18181B] font-display flex items-center gap-2">
                <Clock className="w-5 h-5 text-[#065F46]" /> Event Schedule
              </h2>
              {tracks.length > 2 && (
                <div className="flex flex-wrap gap-1.5">
                  {tracks.map((tr) => (
                    <button
                      key={tr}
                      type="button"
                      onClick={() => setAgendaTrack(tr)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                        agendaTrack === tr
                          ? 'bg-[#ECFDF5] border-[#065F46] text-[#065F46]'
                          : 'bg-[#FAF9F6] border-[#E4E4E7] text-[#71717A] hover:text-[#18181B]'
                      }`}
                    >
                      {tr}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3">
              {visibleAgenda.map((session) => (
                <div key={session._id} className="p-4 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-mono text-[#065F46] font-semibold">
                      {session.startTime} – {session.endTime} • {session.room}
                    </span>
                    <StatusBadge color="violet">{session.track}</StatusBadge>
                  </div>
                  <h3 className="font-bold text-[#18181B]">{session.title}</h3>
                  <p className="text-xs text-[#71717A]">{session.description}</p>
                  <p className="text-xs text-[#18181B] font-medium pt-1">
                    Speaker: {session.speakerName} {session.speakerRole ? `(${session.speakerRole})` : ''}
                  </p>
                </div>
              ))}
            </div>
          </GlassCard>
        </div>

        {/* Right Column: Tabbed Audience Engagement Hub */}
        <div className="lg:col-span-5 space-y-6 lg:sticky lg:top-24">
          <GlassCard id="live-engagement" className="p-6 space-y-5">
            <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7]">
              {showLivePolls && (
                <button
                  type="button"
                  onClick={() => setEngagementTab('polls')}
                  className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    engagementTab === 'polls'
                      ? 'bg-white text-[#E11D48] border border-[#FECDD3] shadow-xs'
                      : 'text-[#71717A] hover:text-[#18181B]'
                  }`}
                >
                  <Radio className="w-3.5 h-3.5 animate-pulse text-[#E11D48]" />
                  Live Polls ({polls.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setEngagementTab('qa')}
                className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  engagementTab === 'qa'
                    ? 'bg-white text-[#065F46] border border-[#A7F3D0] shadow-xs'
                    : 'text-[#71717A] hover:text-[#18181B]'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                Q&amp;A ({interactions.questions.length})
              </button>
              <button
                type="button"
                onClick={() => setEngagementTab('feedback')}
                className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  engagementTab === 'feedback'
                    ? 'bg-white text-[#18181B] border border-[#E4E4E7] shadow-xs'
                    : 'text-[#71717A] hover:text-[#18181B]'
                }`}
              >
                <Star className="w-3.5 h-3.5 text-[#B45309]" />
                Feedback ({interactions.summary?.avgRating || 4.9}★)
              </button>
            </div>

            {showLivePolls && engagementTab === 'polls' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-[#18181B] font-display flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-[#065F46]" /> Live Stage Polls
                  </h2>
                  <StatusBadge color="rose"><Radio className="w-3 h-3 animate-pulse" /> Socket.io Live</StatusBadge>
                </div>

                {(user?.role === 'organizer' || user?.role === 'super_admin') && (
                  <form onSubmit={handleCreatePoll} className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2">
                    <input
                      required
                      value={newPollQuestion}
                      onChange={(e) => setNewPollQuestion(e.target.value)}
                      placeholder="Create poll question..."
                      className="glass-input w-full rounded-xl px-3 py-1.5 text-xs"
                    />
                    <div className="flex gap-2">
                      <input
                        required
                        value={newPollOptions}
                        onChange={(e) => setNewPollOptions(e.target.value)}
                        placeholder="Options (comma-separated)"
                        className="glass-input flex-1 rounded-xl px-3 py-1.5 text-xs"
                      />
                      <NeonButton type="submit" size="sm" variant="cyan">Launch</NeonButton>
                    </div>
                  </form>
                )}

                {polls.length === 0 ? (
                  <p className="text-xs text-[#71717A]">No live polls active for this event.</p>
                ) : (
                  <div className="space-y-4">
                    {polls.map((poll) => {
                      const isOpen = poll.isActive !== false && poll.active !== false;
                      const totalVotes = poll.options.reduce((s, o) => s + (o.votesCount || o.votes?.length || 0), 0);
                      const userAlreadyVoted =
                        user &&
                        ((poll.votedUserIds || []).some((uid) => String(uid) === String(user._id)) ||
                          poll.options.some((o) => (o.votes || []).some((uid) => String(uid) === String(user._id))));

                      return (
                        <div key={poll._id} className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-semibold text-[#18181B]">{poll.question}</p>
                            <StatusBadge color={isOpen ? 'emerald' : 'slate'}>
                              {isOpen ? 'Open' : 'Closed'}
                            </StatusBadge>
                          </div>
                          <div className="space-y-1.5">
                            {poll.options.map((opt) => {
                              const count = opt.votesCount || opt.votes?.length || 0;
                              const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                              const votedThis = user && opt.votes?.some((uid) => String(uid) === String(user._id));
                              const canVote = isOpen && !userAlreadyVoted;

                              return (
                                <button
                                  key={opt._id}
                                  disabled={!canVote}
                                  onClick={() => handleVotePoll(poll._id, opt._id)}
                                  className={`w-full text-left p-2.5 rounded-xl border relative overflow-hidden transition-all ${
                                    votedThis
                                      ? 'border-[#065F46] bg-white'
                                      : canVote
                                      ? 'border-[#E4E4E7] bg-white hover:border-[#065F46] cursor-pointer'
                                      : 'border-[#E4E4E7] bg-white opacity-85 cursor-default'
                                  }`}
                                >
                                  <div
                                    className="absolute inset-y-0 left-0 bg-[#065F46]/12 transition-all duration-500"
                                    style={{ width: `${pct}%` }}
                                  />
                                  <div className="relative flex items-center justify-between text-xs">
                                    <span className="font-medium text-[#18181B]">
                                      {opt.text} {votedThis && <strong className="text-[#065F46]">✓</strong>}
                                    </span>
                                    <span className="font-mono text-[#065F46] font-semibold">
                                      {pct}% ({count})
                                    </span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                          <p className="text-[11px] font-mono text-[#71717A]">
                            {totalVotes} total votes {userAlreadyVoted ? '• Your 1 vote recorded' : isOpen ? '• Tap option to vote (1 per attendee)' : '• Voting closed'}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {engagementTab === 'qa' && (
              <div className="space-y-4">
                <h2 className="text-base font-bold text-[#18181B] font-display flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-[#065F46]" /> Audience Q&amp;A Board
                </h2>
                <form onSubmit={submitQuestion} className="flex gap-2">
                  <input
                    required
                    value={questionText}
                    onChange={(e) => setQuestionText(e.target.value)}
                    placeholder="Post a question for the stage..."
                    className="glass-input flex-1 rounded-xl px-3.5 py-2 text-sm"
                  />
                  <NeonButton type="submit" size="sm" variant="cyan">Post</NeonButton>
                </form>
                <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                  {interactions.questions.length === 0 ? (
                    <p className="text-xs text-[#71717A] py-4 text-center">No audience questions posted yet.</p>
                  ) : (
                    interactions.questions.map((q) => (
                      <div key={q._id} className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#18181B]">{q.user?.name}</span>
                          {q.answered && <StatusBadge color="emerald"><CheckCircle2 className="w-3 h-3" /> Answered</StatusBadge>}
                        </div>
                        <p className="text-[#18181B]">{q.content}</p>
                        <button
                          onClick={() => handleUpvote(q._id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#E4E4E7] hover:border-[#065F46] text-[#18181B] cursor-pointer font-mono"
                        >
                          <ThumbsUp className="w-3 h-3 text-[#065F46]" /> {q.upvotes?.length || 0}
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {engagementTab === 'feedback' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-[#18181B] font-display flex items-center gap-2">
                    <Star className="w-4 h-4 text-[#B45309]" /> Delegate Feedback
                  </h2>
                  <StatusBadge color="amber">
                    {interactions.summary?.avgRating || 4.9}★ • {interactions.summary?.sentimentPercent || 92}% Positive
                  </StatusBadge>
                </div>

                <form onSubmit={submitReview} className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-[#71717A]">Rating:</span>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setReviewRating(n)}
                        className={`cursor-pointer ${n <= reviewRating ? 'text-[#B45309]' : 'text-[#D4D4D8]'}`}
                      >
                        <Star className="w-4 h-4" fill="currentColor" />
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      required
                      value={reviewText}
                      onChange={(e) => setReviewText(e.target.value)}
                      placeholder="Share your feedback..."
                      className="glass-input flex-1 rounded-xl px-3.5 py-2 text-sm"
                    />
                    <NeonButton type="submit" variant="cyan" size="sm">Post</NeonButton>
                  </div>
                </form>

                <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                  {interactions.reviews.length === 0 ? (
                    <p className="text-xs text-[#71717A] py-4 text-center">No delegate reviews yet.</p>
                  ) : (
                    interactions.reviews.map((r) => (
                      <div key={r._id} className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E4E4E7] text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-[#18181B]">{r.user?.name} • {r.rating}★</span>
                          <StatusBadge color={r.aiSentiment?.label === 'constructive' ? 'amber' : 'emerald'}>
                            {r.aiSentiment?.label || 'positive'} ({Math.round((r.aiSentiment?.score || 0.9) * 100)}%)
                          </StatusBadge>
                        </div>
                        <p className="text-[#71717A]">{r.content}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </GlassCard>
        </div>
      </div>

      {/* Sticky Mobile Registration Action Bar */}
      {canRegister && user?.role !== 'vendor' && tiers.length > 0 && (() => {
        const minTierPrice = Math.min(...tiers.map((t) => Number(t.price || 0)));
        const anyRemaining = tiers.some((t) => Math.max(0, (t.capacity || 0) - (t.sold || 0)) > 0);
        if (!anyRemaining) return null;
        return (
          <div className="lg:hidden fixed bottom-[62px] inset-x-3 z-30 pb-safe no-print">
            <div className="bg-white/95 dark:bg-[#151917]/95 backdrop-blur-md border border-[#E6E2D8] shadow-xl rounded-2xl px-4 py-2.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] uppercase tracking-wider font-semibold text-[#71717A]">Registration From</p>
                <p className="font-mono font-extrabold text-base text-[#18181B]">
                  {minTierPrice === 0 ? 'Free RSVP' : formatINR(minTierPrice)}
                </p>
              </div>
              <NeonButton
                variant="emerald"
                size="md"
                onClick={() => (isAuthenticated ? navigate(`/checkout/${event._id}`) : navigate('/auth'))}
              >
                <Ticket className="w-4 h-4" /> Register Now
              </NeonButton>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
