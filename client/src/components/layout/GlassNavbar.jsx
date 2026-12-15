import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link, NavLink, useNavigate, useLocation } from 'react-router-dom';
import {
  Bell, Compass, LayoutDashboard, UserCircle, LogOut,
  Menu, X, Sparkles, Search, Home, Sun, Moon, CheckCheck, CalendarCheck2, Building2, Mail, BookOpen
} from 'lucide-react';
import { useAuth, getRoleDashboardPath } from '../../context/AuthContext.jsx';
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
  const menuRef = useRef(null);

  const [menuOpen, setMenuOpen] = useState(false);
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
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!notifOpen && !menuOpen) return undefined;
    const handleOutside = (e) => {
      if (notifOpen && notifRef.current && !notifRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
      if (menuOpen && menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (e) => {
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [notifOpen, menuOpen]);

  const handleToggleNotif = () => {
    setMenuOpen(false);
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
    setMenuOpen(false);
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

        <div className="hidden md:flex items-center gap-1.5">
          <NavLink to="/explore" className={navLinkClass}>
            <Compass className="w-4 h-4" /> Shows &amp; Events
          </NavLink>
          {isAuthenticated && (
            <NavLink to={getRoleDashboardPath(user?.role)} className={navLinkClass}>
              <LayoutDashboard className="w-4 h-4" /> {user?.role === 'attendee' ? 'My Passes' : 'Workspace'}
            </NavLink>
          )}
          <NavLink to="/partner-program" className={navLinkClass}>
            <Sparkles className="w-4 h-4 text-[#D97706]" /> Partner With Eventra
          </NavLink>
          <NavLink to="/contact" className={navLinkClass}>
            <Mail className="w-4 h-4 text-[#065F46]" /> Contact Us
          </NavLink>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-2 rounded-xl border bg-white hover:bg-[#FAF9F6] border-[#E4E4E7] text-[#18181B] transition-colors cursor-pointer"
          >
            {isDark ? <Sun className="w-4 h-4 text-[#FBBF24]" /> : <Moon className="w-4 h-4 text-[#065F46]" />}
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

              <div className="hidden lg:flex items-center gap-2 pl-2 border-l border-[#E4E4E7]">
                <div className="text-right leading-tight">
                  <p className="text-xs font-semibold text-[#18181B]">{user.name}</p>
                  {user.role !== 'attendee' && <RoleBadge role={user.role} />}
                </div>
              </div>
            </>
          ) : (
            <Link to="/auth" className="hidden sm:inline-flex">
              <NeonButton variant="cyan" size="sm">Sign In</NeonButton>
            </Link>
          )}

          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setNotifOpen(false);
                setMenuOpen((v) => !v);
              }}
              aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={menuOpen}
              className={`inline-flex items-center gap-2 px-2.5 py-2 rounded-xl border transition-colors cursor-pointer ${
                menuOpen
                  ? 'bg-[#ECFDF5] border-[#065F46] text-[#065F46]'
                  : 'bg-white hover:bg-[#FAF9F6] border-[#E4E4E7] text-[#18181B]'
              }`}
            >
              {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              <span className="hidden sm:inline text-xs font-semibold">Menu</span>
            </button>

            {menuOpen && (
              <div
                role="menu"
                aria-label="Navigation menu"
                className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-3 sm:w-80 bg-white border border-[#E4E4E7] shadow-2xl rounded-2xl p-4 space-y-4 z-50 max-h-[82vh] overflow-y-auto"
              >
                <div className="space-y-1">
                  <p className="px-2 text-[10px] font-mono uppercase tracking-wider text-[#71717A]">Discover</p>
                  <NavLink to="/" end onClick={() => setMenuOpen(false)} className={navLinkClass}>
                    <Home className="w-4 h-4" /> Home
                  </NavLink>
                  <NavLink to="/explore" onClick={() => setMenuOpen(false)} className={navLinkClass}>
                    <Compass className="w-4 h-4" /> Shows &amp; Events
                  </NavLink>
                  <NavLink to="/guide" onClick={() => setMenuOpen(false)} className={navLinkClass}>
                    <BookOpen className="w-4 h-4 text-[#065F46]" /> How It Works / Guide
                  </NavLink>
                  <NavLink to="/contact" onClick={() => setMenuOpen(false)} className={navLinkClass}>
                    <Mail className="w-4 h-4 text-[#065F46]" /> Contact Us
                  </NavLink>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenPalette?.();
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-sm font-medium text-[#6B6B73] hover:text-[#141413] hover:bg-[#F5F2EB] transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2"><Search className="w-4 h-4 text-[#065F46]" /> Search Events</span>
                    <kbd className="px-1.5 py-0.5 rounded bg-[#FAF9F6] border border-[#E4E4E7] font-mono text-[10px]">⌘K</kbd>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenCopilot?.();
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium text-[#6B6B73] hover:text-[#141413] hover:bg-[#F5F2EB] transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4 text-[#D97706]" /> AI Event Concierge
                  </button>
                </div>

                {isAuthenticated ? (
                  <div className="pt-3 border-t border-[#E4E4E7] space-y-1">
                    <p className="px-2 text-[10px] font-mono uppercase tracking-wider text-[#71717A]">Workspace</p>
                    <NavLink to={getRoleDashboardPath(user?.role)} onClick={() => setMenuOpen(false)} className={navLinkClass}>
                      <LayoutDashboard className="w-4 h-4" /> {user?.role === 'attendee' ? 'My Passes' : 'Workspace Dashboard'}
                    </NavLink>
                    <NavLink to="/profile" onClick={() => setMenuOpen(false)} className={navLinkClass}>
                      <UserCircle className="w-4 h-4" /> Profile &amp; Security
                    </NavLink>
                  </div>
                ) : (
                  <div className="pt-3 border-t border-[#E4E4E7] space-y-1">
                    <p className="px-2 text-[10px] font-mono uppercase tracking-wider text-[#71717A]">Account &amp; Partners</p>
                    <NavLink to="/auth" onClick={() => setMenuOpen(false)} className={navLinkClass}>
                      <UserCircle className="w-4 h-4" /> Customer Sign In
                    </NavLink>
                    <NavLink to="/partner-program" onClick={() => setMenuOpen(false)} className={navLinkClass}>
                      <Sparkles className="w-4 h-4 text-[#D97706]" /> Partner With Eventra
                    </NavLink>
                  </div>
                )}

                <div className="pt-3 border-t border-[#E4E4E7] space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      toggleTheme();
                      setMenuOpen(false);
                    }}
                    className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-sm font-medium text-[#6B6B73] hover:text-[#141413] hover:bg-[#F5F2EB] transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      {isDark ? <Sun className="w-4 h-4 text-[#FBBF24]" /> : <Moon className="w-4 h-4 text-[#065F46]" />}
                      {isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                    </span>
                  </button>

                  {isAuthenticated && (
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold text-[#E11D48] hover:bg-[#FFF1F2] transition-colors cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" /> Sign Out
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </nav>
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
            <NavLink to={getRoleDashboardPath(user?.role)} className={bottomNavClass}>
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
            <NavLink to="/partner-program" className={bottomNavClass}>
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
