import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Compass, LayoutDashboard, UserCircle, Bot, ArrowRight, Sparkles, X } from 'lucide-react';
import { apiRequest } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';

export function CommandPalette({ open, onClose, onOpenCopilot }) {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const [query, setQuery] = useState('');
  const [events, setEvents] = useState([]);

  useEffect(() => {
    if (!open) return;
    apiRequest('/events')
      .then((res) => setEvents(res.events || []))
      .catch(() => {});
  }, [open]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filteredEvents = events
    .filter((ev) => !q || `${ev.title} ${ev.category} ${ev.venue?.city}`.toLowerCase().includes(q))
    .slice(0, 5);

  const go = (path) => {
    onClose();
    navigate(path);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center pt-[12vh] px-4 bg-[#18181B]/40"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#E4E4E7] shadow-xl w-full max-w-2xl rounded-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-5 py-4 border-b border-[#E4E4E7]">
          <Search className="w-5 h-5 text-[#065F46] shrink-0" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to any show, workspace, or city..."
            className="bg-transparent text-[#18181B] placeholder:text-[#A1A1AA] text-sm flex-1 focus:outline-none"
          />
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-[#FAF9F6] border border-[#E4E4E7] text-[#71717A] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 max-h-[60vh] overflow-y-auto space-y-4">
          <div>
            <p className="px-3 pb-1.5 text-[10px] font-mono uppercase tracking-widest text-[#71717A]">
              Quick Navigation
            </p>
            <div className="space-y-1">
              <button
                onClick={() => go('/explore')}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-[#FAF9F6] text-sm text-[#18181B] cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <Compass className="w-4 h-4 text-[#065F46]" /> Explore All Shows &amp; Events
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-[#71717A]" />
              </button>
              {isAuthenticated && (
                <button
                  onClick={() => go('/dashboard')}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-[#FAF9F6] text-sm text-[#18181B] cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <LayoutDashboard className="w-4 h-4 text-[#065F46]" /> Open Role Workspace
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#71717A]" />
                </button>
              )}
              {isAuthenticated && (
                <button
                  onClick={() => go('/profile')}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-[#FAF9F6] text-sm text-[#18181B] cursor-pointer"
                >
                <span className="flex items-center gap-2.5">
                  <UserCircle className="w-4 h-4 text-[#065F46]" /> Profile &amp; Preferences
                </span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#71717A]" />
                </button>
              )}
              <button
                onClick={() => {
                  onClose();
                  onOpenCopilot?.();
                }}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-[#ECFDF5] text-sm text-[#065F46] font-semibold cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <Bot className="w-4 h-4" /> Open Eventra Assistant
                </span>
                <Sparkles className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {filteredEvents.length > 0 && (
            <div>
              <p className="px-3 pb-1.5 text-[10px] font-mono uppercase tracking-widest text-[#71717A]">
                Live Shows &amp; Events
              </p>
              <div className="space-y-1">
                {filteredEvents.map((ev) => (
                  <div key={ev._id} className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl hover:bg-[#FAF9F6]">
                    <button onClick={() => go(`/events/${ev._id}`)} className="text-left flex-1 cursor-pointer">
                      <p className="text-sm font-semibold text-[#18181B]">{ev.title}</p>
                      <p className="text-[11px] text-[#71717A]">
                        {ev.category} • {ev.venue?.city} • In-Person
                      </p>
                    </button>
                    <button
                      onClick={() => go(isAuthenticated ? `/checkout/${ev._id}` : '/auth')}
                      className="px-2.5 py-1 rounded-lg bg-[#065F46] text-[11px] font-semibold text-white cursor-pointer"
                    >
                      Book Now
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-[#E4E4E7] bg-[#FAF9F6] flex items-center justify-between text-[11px] text-[#71717A] font-mono">
          <span>Navigate with clicks • Press ESC to close</span>
          <span>⌘K / Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}
