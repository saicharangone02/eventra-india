import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, Sparkles, SlidersHorizontal, RotateCcw } from 'lucide-react';
import { apiRequest } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../context/SocketContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { GlassCard, NeonButton, StatusBadge } from '../components/ui/GlassUI.jsx';
import { EventCard } from '../components/events/EventCard.jsx';

const DEFAULT_CATEGORIES = [
  'AI & Tech',
  'Design & Creative',
  'Startup & VC',
  'Business & Leadership',
  'Health & Science',
  'Music & Culture'
];

export function EventsExplorePage() {
  const [searchParams] = useSearchParams();
  const initialQ = searchParams.get('q') || '';
  const { user, isAuthenticated, refreshUser } = useAuth();
  const { socket } = useSocket();
  const { toast } = useToast();

  const [events, setEvents] = useState([]);
  const [availableCategories, setAvailableCategories] = useState(DEFAULT_CATEGORIES);
  const [aiReasons, setAiReasons] = useState({});
  const [loading, setLoading] = useState(true);
  const [nlQuery, setNlQuery] = useState(initialQ);
  const [aiModeActive, setAiModeActive] = useState(false);
  const [category, setCategory] = useState('all');
  const [sortBy, setSortBy] = useState('soonest');

  const runAISearch = useCallback(async (queryText) => {
    setLoading(true);
    try {
      const res = await apiRequest('/ai/search', {
        method: 'POST',
        body: { query: queryText }
      });
      const now = Date.now();
      const reasonMap = {};
      const matched = (res.results || [])
        .filter(
          (r) =>
            r.event &&
            !['draft', 'scheduled', 'completed', 'cancelled'].includes(r.event.status) &&
            (!r.event.endDate || new Date(r.event.endDate).getTime() > now)
        )
        .map((r) => {
          reasonMap[r.event._id] = r.reasons?.length
            ? `${r.relevanceScore}% relevance • ${r.reasons[0]}`
            : `${r.relevanceScore}% match`;
          return r.event;
        });
      setEvents(matched);
      setAiReasons(reasonMap);
      setAiModeActive(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const fetchStandard = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (category !== 'all') params.set('category', category);
      const res = await apiRequest(`/events?${params.toString()}`);
      const now = Date.now();
      const activeOnly = (res.events || []).filter(
        (ev) => !['draft', 'scheduled', 'completed', 'cancelled'].includes(ev.status) && (!ev.endDate || new Date(ev.endDate).getTime() > now)
      );
      if (category === 'all') {
        const dynamicCats = Array.from(
          new Set([
            ...DEFAULT_CATEGORIES,
            ...activeOnly.map((ev) => String(ev.category || '').trim()).filter(Boolean)
          ])
        );
        setAvailableCategories(dynamicCats);
      }
      setEvents(activeOnly);
      setAiReasons({});
      setAiModeActive(false);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [category, toast]);

  useEffect(() => {
    const pruneTimer = setInterval(() => {
      const now = Date.now();
      setEvents((prev) =>
        prev.filter((ev) => ev.status !== 'completed' && (!ev.endDate || new Date(ev.endDate).getTime() > now))
      );
    }, 30000);
    return () => clearInterval(pruneTimer);
  }, []);

  useEffect(() => {
    if (!socket) return;
    const onExpired = ({ eventIds = [] } = {}) => {
      if (eventIds.length > 0) {
        const dead = new Set(eventIds.map(String));
        setEvents((prev) => prev.filter((ev) => !dead.has(String(ev._id))));
      } else {
        fetchStandard();
      }
    };
    const onPublished = () => fetchStandard();
    socket.on('events:expired', onExpired);
    socket.on('events:published', onPublished);
    return () => {
      socket.off('events:expired', onExpired);
      socket.off('events:published', onPublished);
    };
  }, [socket, fetchStandard]);

  useEffect(() => {
    if (initialQ) {
      runAISearch(initialQ);
    } else {
      fetchStandard();
    }
  }, [initialQ, runAISearch, fetchStandard]);

  const handleAISearch = async (e) => {
    e.preventDefault();
    if (!nlQuery.trim()) {
      return fetchStandard();
    }
    return runAISearch(nlQuery);
  };

  const handleToggleBookmark = async (eventId) => {
    if (!isAuthenticated) {
      toast('Sign in to bookmark events.', 'info');
      return;
    }
    try {
      const res = await apiRequest(`/events/${eventId}/bookmark`, { method: 'POST' });
      await refreshUser();
      toast(res.bookmarked ? 'Saved to bookmarks' : 'Removed from bookmarks', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const bookmarkedSet = new Set((user?.bookmarkedEvents || []).map(String));
  const sortedEvents = [...events].sort((a, b) => {
    if (sortBy === 'price_low') {
      const pa = Math.min(...(a.ticketTiers || [{ price: 0 }]).map((t) => t.price));
      const pb = Math.min(...(b.ticketTiers || [{ price: 0 }]).map((t) => t.price));
      return pa - pb;
    }
    if (sortBy === 'popular') {
      const sa = (a.ticketTiers || []).reduce((sum, t) => sum + (t.sold || 0), 0);
      const sb = (b.ticketTiers || []).reduce((sum, t) => sum + (t.sold || 0), 0);
      return sb - sa;
    }
    return new Date(a.startDate || 0).getTime() - new Date(b.startDate || 0).getTime();
  });

  return (
    <div className="max-w-[1400px] mx-auto px-3 sm:px-6 py-4 sm:py-8 space-y-5 sm:space-y-8">
      <GlassCard className="p-4 sm:p-8 space-y-4 sm:space-y-5 bg-gradient-to-br from-white to-[#FAF8F4]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <StatusBadge color="amber"><Sparkles className="w-3 h-3" /> Eventra Discovery</StatusBadge>
            <h1 className="text-xl sm:text-4xl font-bold text-[#141413] font-display mt-2">
              Curated Shows, Concerts &amp; Summits
            </h1>
            <p className="text-xs sm:text-sm text-[#6B6B73] mt-1">
              Discover live and upcoming concerts, summits &amp; venue experiences open across India.
            </p>
          </div>
          {aiModeActive && (
            <NeonButton variant="glass" size="sm" onClick={() => { setNlQuery(''); fetchStandard(); }}>
              <RotateCcw className="w-3.5 h-3.5" /> Reset Search
            </NeonButton>
          )}
        </div>

        <form onSubmit={handleAISearch} className="flex flex-col sm:flex-row gap-2.5 sm:gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#71717A] absolute left-3.5 top-3.5" />
            <input
              value={nlQuery}
              onChange={(e) => setNlQuery(e.target.value)}
              placeholder='Search city, venue, or show name...'
              className="glass-input w-full rounded-xl pl-10 pr-4 py-2.5 text-sm"
            />
          </div>
          <NeonButton type="submit" variant="cyan" size="md" className="w-full sm:w-auto">
            <Sparkles className="w-4 h-4" /> Search Shows
          </NeonButton>
        </form>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-3 border-t border-[#E4E4E7]">
          <div className="flex lg:flex-wrap gap-2 overflow-x-auto no-scrollbar pb-1 lg:pb-0 -mx-1 px-1">
            {['all', ...availableCategories].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer border ${
                  category === cat
                    ? 'bg-[#065F46] border-[#065F46] text-white'
                    : 'bg-[#FAF9F6] border-[#E4E4E7] text-[#18181B] hover:border-[#065F46]'
                }`}
              >
                {cat === 'all' ? 'All Categories' : cat}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
            <span className="col-span-2 sm:col-span-1 inline-flex items-center justify-between sm:justify-start gap-2 text-[11px] font-mono text-[#065F46] bg-[#ECFDF5] border border-[#A7F3D0] px-2.5 py-1.5 rounded-lg font-semibold">
              <span>{sortedEvents.length} {sortedEvents.length === 1 ? 'Show' : 'Shows'}</span>
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#065F46] sm:hidden" />
            </span>
            <SlidersHorizontal className="hidden sm:block w-4 h-4 text-[#71717A]" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="glass-input rounded-xl px-3 py-2 text-xs font-medium w-full sm:w-auto"
            >
              <option value="soonest">Soonest Dates</option>
              <option value="popular">Trending Passes</option>
              <option value="price_low">Price: Low to High</option>
            </select>
          </div>
        </div>
      </GlassCard>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="bg-white border border-[#E4E4E7] rounded-2xl h-80 animate-pulse" />
          ))}
        </div>
      ) : events.length === 0 ? (
        <GlassCard className="p-12 text-center space-y-3">
          <p className="text-lg font-bold text-[#18181B]">No events matched your criteria.</p>
          <p className="text-sm text-[#71717A]">Clear filters or search another city or category.</p>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {sortedEvents.map((ev) => (
            <EventCard
              key={ev._id}
              event={ev}
              matchReason={aiReasons[ev._id]}
              bookmarked={bookmarkedSet.has(String(ev._id))}
              onToggleBookmark={handleToggleBookmark}
            />
          ))}
        </div>
      )}
    </div>
  );
}
