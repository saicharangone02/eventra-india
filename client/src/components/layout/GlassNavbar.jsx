import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link, NavLink, useNavigate, useLocation } from 'react-router-dom';
import {
  Bell, Compass, LayoutDashboard, UserCircle, LogOut,
  Menu, X, Sparkles, Search, Home, Sun, Moon, CheckCheck
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTheme } from '../../context/ThemeContext.jsx';
import { apiRequest } from '../../services/api.js';
import { BrandLogo } from '../ui/BrandLogo.jsx';
import { NeonButton, RoleBadge } from '../ui/GlassUI.jsx';

export function GlassNavbar({ onOpenCopilot, onOpenPalette }) {
  const { user, isAuthenticated, logout } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const notifRef = useRef(null);

  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const fetchNotifications = useCallback(() => {
    if (!isAuthenticated) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }
    apiRequest('/notifications')
      .then((res) => {
        setNotifications(res.notifications || []);
        setUnreadCount(res.unreadCount || 0);
      })
      .catch(() => {});
  }, [isAuthenticated]);

  useEffect(() => {
    fetchNotifications();
  }, [fetchNotifications, location.pathname]);

  useEffect(() => {
    setNotifOpen(false);
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!notifOpen) return undefined;
    const handleOutside = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [notifOpen]);

  const handleToggleNotif = () => {
    setMobileOpen(false);
    setNotifOpen((prev) => {
      const next = !prev;
      if (next) fetchNotifications();
      return next;
    });
  };

  const handleMarkAllRead = async () => {
    try {
      await apiRequest('/notifications/read-all', { method: 'POST' });
      setUnreadCount(0);
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch {
      // ignore
    }
  };

  const handleClickNotification = async (item) => {
    if (!item.read) {
      setNotifications((prev) => prev.map((n) => (n._id === item._id ? { ...n, read: true } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
      apiRequest(`/notifications/${item._id}/read`, { method: 'PATCH' }).catch(() => {});
    }
    setNotifOpen(false);
    if (item.link) {
      navigate(item.link);
    }
  };

  const handleLogout = async () => {
    setNotifOpen(false);
    setMobileOpen(false);
    await logout();
    navigate('/');
  };

  const navLinkClass = ({ isActive }) =>
    `flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium transition-colors ${
      isActive
        ? 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]'
        : 'text-[#6B6B73] hover:text-[#141413] hover:bg-[#F5F2EB]'
    }`;

  const bottomNavClass = ({ isActive }) =>
    `flex-1 flex flex-col items-center justify-center gap-1 py-2 text-[10px] font-semibold transition-colors ${
      isActive ? 'text-[#065F46] dark:text-[#34D399]' : 'text-[#71717A] dark:text-[#A3A098]'
    }`;

  return (
    <>
    <header className="sticky top-0 z-40 px-3 sm:px-4 pt-2 sm:pt-3 pb-2 no-print bg-[#FAF8F4]/92 dark:bg-[#0D0F0E]/92 backdrop-blur-md border-b border-[#E6E2D8] dark:border-[#272D2A] transition-colors">
      <nav className="relative max-w-[1400px] mx-auto px-0.5 sm:px-4 h-12 sm:h-14 flex items-center justify-between gap-2 sm:gap-3">
        <Link to="/" className="group shrink-0 hover:opacity-95 transition-opacity">
          <span className="sm:hidden"><BrandLogo size="sm" showTagline={false} /></span>
          <span className="hidden sm:inline-flex"><BrandLogo size="md" tagline="Live Events • India" /></span>
        </Link>

        <div className="hidden md:flex items-center gap-1">
          <NavLink to="/" end className={navLinkClass}>
            <Home className="w-4 h-4" /> Home
          </NavLink>
          <NavLink to="/explore" className={navLinkClass}>
            <Compass className="w-4 h-4" /> Shows &amp; Events
          </NavLink>
          {isAuthenticated && (
            <NavLink to="/dashboard" className={navLinkClass}>
              <LayoutDashboard className="w-4 h-4" /> {user?.role === 'attendee' ? 'My Passes' : 'Workspace'}
            </NavLink>
          )}
          {isAuthenticated && (
            <NavLink to="/profile" className={navLinkClass}>
              <UserCircle className="w-4 h-4" /> Profile
            </NavLink>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onOpenPalette}
            aria-label="Open command search"
            className="flex lg:hidden p-2 rounded-xl bg-white hover:bg-[#FAF9F6] border border-[#E4E4E7] text-[#71717A] hover:text-[#065F46] transition-colors cursor-pointer"
          >
            <Search className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onOpenPalette}
            className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white hover:bg-[#FAF9F6] border border-[#E4E4E7] text-xs text-[#71717A] transition-colors cursor-pointer"
          >
            <Search className="w-3.5 h-3.5 text-[#065F46]" />
            <span>Search...</span>
            <kbd className="px-1.5 py-0.5 rounded bg-[#FAF9F6] border border-[#E4E4E7] font-mono text-[10px] text-[#71717A]">
              ⌘K
            </kbd>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            title={isDark ? 'Switch to Light theme' : 'Switch to Dark theme'}
            aria-label={isDark ? 'Switch to Light theme' : 'Switch to Dark theme'}
            className="p-2 rounded-xl bg-white hover:bg-[#FBF9F5] border border-[#E2DDD2] text-[#141413] transition-colors cursor-pointer"
          >
            {isDark ? <Sun className="w-4 h-4 text-[#FBBF24]" /> : <Moon className="w-4 h-4 text-[#065F46]" />}
          </button>

          <button
            type="button"
            onClick={onOpenCopilot}
            className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-white hover:bg-[#FBF9F5] border border-[#E2DDD2] text-[#141413] text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-[#D97706]" />
            <span className="hidden sm:inline">Concierge</span>
          </button>

          {isAuthenticated ? (
            <>
              <div ref={notifRef} className="sm:relative">
                <button
                  type="button"
                  aria-label="Notifications"
                  aria-expanded={notifOpen}
                  onClick={handleToggleNotif}
                  className={`relative p-2 rounded-xl border transition-colors cursor-pointer ${
                    notifOpen
                      ? 'bg-[#ECFDF5] border-[#065F46] text-[#065F46]'
                      : 'bg-white hover:bg-[#FAF9F6] border-[#E4E4E7] text-[#18181B]'
                  }`}
                >
                  <Bell className="w-4 h-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-[#E11D48] text-[10px] font-bold text-white flex items-center justify-center">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <div
                    role="dialog"
                    aria-label="Notifications panel"
                    className="absolute left-1 right-1 top-full mt-2 sm:left-auto sm:right-0 sm:mt-3 sm:w-96 bg-white border border-[#E4E4E7] shadow-2xl rounded-2xl overflow-hidden z-50"
                  >
                    <div className="px-4 py-3 border-b border-[#E4E4E7] bg-[#FAF9F6] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-[#18181B]">Notifications</span>
                        {unreadCount > 0 && (
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46]">
                            {unreadCount} new
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={handleMarkAllRead}
                            className="inline-flex items-center gap-1 text-xs text-[#065F46] font-semibold hover:underline cursor-pointer"
                          >
                            <CheckCheck className="w-3.5 h-3.5" /> Mark all read
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setNotifOpen(false)}
                          aria-label="Close notifications"
                          className="p-1 rounded-lg bg-white border border-[#E4E4E7] text-[#71717A] hover:text-[#18181B] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="p-3 space-y-2 max-h-80 overflow-y-auto">
                      {notifications.length === 0 ? (
                        <div className="py-8 text-center space-y-1">
                          <Bell className="w-6 h-6 text-[#71717A] mx-auto opacity-50" />
                          <p className="text-xs text-[#71717A]">You&apos;re all caught up. No notifications yet.</p>
                        </div>
                      ) : (
                        notifications.map((n) => (
                          <button
                            key={n._id}
                            type="button"
                            onClick={() => handleClickNotification(n)}
                            className={`w-full text-left p-3 rounded-xl border text-xs transition-colors cursor-pointer ${
                              n.read
                                ? 'bg-[#FAF9F6] border-[#E4E4E7] text-[#71717A] hover:border-[#D4D4D8]'
                                : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#18181B] hover:border-[#065F46]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-semibold text-[#18181B] flex items-center gap-1.5">
                                {!n.read && <span className="w-2 h-2 rounded-full bg-[#065F46] shrink-0" />}
                                {n.title}
                              </p>
                              {n.createdAt && (
                                <span className="text-[10px] font-mono text-[#71717A] shrink-0">
                                  {new Date(n.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                                </span>
                              )}
                            </div>
                            <p className="mt-1 leading-relaxed">{n.message}</p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="hidden xl:flex items-center gap-2 pl-2 border-l border-[#E4E4E7]">
                <div className="text-right leading-tight">
                  <p className="text-xs font-semibold text-[#18181B]">{user.name}</p>
                  {user.role !== 'attendee' && <RoleBadge role={user.role} />}
                </div>
              </div>

              <button
                type="button"
                onClick={handleLogout}
                title="Sign out"
                className="p-2 rounded-xl bg-white hover:bg-[#FFF1F2] border border-[#E4E4E7] hover:border-[#FECDD3] text-[#71717A] hover:text-[#E11D48] transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </>
          ) : (
            <div className="hidden sm:flex items-center gap-2">
              <Link to="/partners">
                <NeonButton variant="glass" size="sm">Partner Portal</NeonButton>
              </Link>
              <Link to="/auth">
                <NeonButton variant="cyan" size="sm">Sign In</NeonButton>
              </Link>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setNotifOpen(false);
              setMobileOpen((v) => !v);
            }}
            aria-label="Toggle menu"
            className="md:hidden p-2 rounded-xl bg-white border border-[#E4E4E7] text-[#18181B]"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </nav>

      {mobileOpen && (
        <div className="md:hidden mt-2 bg-white border border-[#E4E4E7] rounded-2xl p-4 space-y-2 max-w-7xl mx-auto">
          <NavLink to="/" end onClick={() => setMobileOpen(false)} className={navLinkClass}>
            <Home className="w-4 h-4" /> Home
          </NavLink>
          <NavLink to="/explore" onClick={() => setMobileOpen(false)} className={navLinkClass}>
            <Compass className="w-4 h-4" /> Shows &amp; Events
          </NavLink>
          {isAuthenticated ? (
            <>
              <NavLink to="/dashboard" onClick={() => setMobileOpen(false)} className={navLinkClass}>
                <LayoutDashboard className="w-4 h-4" /> {user?.role === 'attendee' ? 'My Passes' : 'Workspace'}
              </NavLink>
              <NavLink to="/profile" onClick={() => setMobileOpen(false)} className={navLinkClass}>
                <UserCircle className="w-4 h-4" /> Profile
              </NavLink>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium text-[#E11D48] hover:bg-[#FFF1F2] transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" /> Sign Out
              </button>
            </>
          ) : (
            <div className="space-y-2 pt-2">
              <Link to="/partners" onClick={() => setMobileOpen(false)} className="block">
                <NeonButton variant="glass" className="w-full">Partner Portal</NeonButton>
              </Link>
              <Link to="/auth" onClick={() => setMobileOpen(false)} className="block">
                <NeonButton variant="cyan" className="w-full">Sign In</NeonButton>
              </Link>
            </div>
          )}
        </div>
      )}
    </header>

    {/* Native Mobile Bottom Quick-Navigation Bar */}
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 no-print bg-white/95 dark:bg-[#151917]/95 backdrop-blur-lg border-t border-[#E6E2D8] dark:border-[#272D2A] shadow-[0_-4px_20px_rgba(20,20,19,0.06)] pb-safe"
    >
      <div className="flex items-stretch justify-around px-2">
        <NavLink to="/" end className={bottomNavClass}>
          <Home className="w-5 h-5" />
          <span>Home</span>
        </NavLink>
        <NavLink to="/explore" className={bottomNavClass}>
          <Compass className="w-5 h-5" />
          <span>Shows</span>
        </NavLink>
        {isAuthenticated ? (
          <>
            <NavLink to="/dashboard" className={bottomNavClass}>
              <LayoutDashboard className="w-5 h-5" />
              <span>{user?.role === 'attendee' ? 'Passes' : 'Studio'}</span>
            </NavLink>
            <NavLink to="/profile" className={bottomNavClass}>
              <UserCircle className="w-5 h-5" />
              <span>Profile</span>
            </NavLink>
          </>
        ) : (
          <>
            <NavLink to="/partners" className={bottomNavClass}>
              <Sparkles className="w-5 h-5" />
              <span>Partners</span>
            </NavLink>
            <NavLink to="/auth" className={bottomNavClass}>
              <UserCircle className="w-5 h-5" />
              <span>Sign In</span>
            </NavLink>
          </>
        )}
      </div>
    </nav>
    </>
  );
}
