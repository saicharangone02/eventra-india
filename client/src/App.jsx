import React, { useState, useEffect, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { SocketProvider } from './context/SocketContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import { AuroraBackground } from './components/layout/AuroraBackground.jsx';
import { GlassNavbar } from './components/layout/GlassNavbar.jsx';
import { Footer } from './components/layout/Footer.jsx';
import { ProtectedRoute } from './components/layout/ProtectedRoute.jsx';
import { PartnerVerificationGate } from './components/layout/PartnerVerificationGate.jsx';
import { AICopilotDrawer } from './components/ai/AICopilotDrawer.jsx';
import { CommandPalette } from './components/ui/CommandPalette.jsx';

const LandingPage = lazy(() => import('./pages/LandingPage.jsx').then((m) => ({ default: m.LandingPage })));
const AuthPage = lazy(() => import('./pages/AuthPage.jsx').then((m) => ({ default: m.AuthPage })));
const PartnerPortalPage = lazy(() => import('./pages/PartnerPortalPage.jsx').then((m) => ({ default: m.PartnerPortalPage })));
const EventsExplorePage = lazy(() => import('./pages/EventsExplorePage.jsx').then((m) => ({ default: m.EventsExplorePage })));
const EventDetailPage = lazy(() => import('./pages/EventDetailPage.jsx').then((m) => ({ default: m.EventDetailPage })));
const AttendeeDashboard = lazy(() => import('./pages/AttendeeDashboard.jsx').then((m) => ({ default: m.AttendeeDashboard })));
const OrganizerDashboard = lazy(() => import('./pages/OrganizerDashboard.jsx').then((m) => ({ default: m.OrganizerDashboard })));
const VendorDashboard = lazy(() => import('./pages/VendorDashboard.jsx').then((m) => ({ default: m.VendorDashboard })));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard.jsx').then((m) => ({ default: m.AdminDashboard })));
const StaffDashboard = lazy(() => import('./pages/StaffDashboard.jsx').then((m) => ({ default: m.StaffDashboard })));
const ProfilePage = lazy(() => import('./pages/ProfilePage.jsx').then((m) => ({ default: m.ProfilePage })));
const CheckoutPage = lazy(() => import('./pages/CheckoutPage.jsx').then((m) => ({ default: m.CheckoutPage })));

function PageSuspenseFallback() {
  return (
    <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-12 space-y-4">
      <div className="h-28 rounded-2xl glass-panel animate-pulse" />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="h-44 rounded-2xl glass-panel animate-pulse" />
        <div className="h-44 rounded-2xl glass-panel animate-pulse" />
        <div className="h-44 rounded-2xl glass-panel animate-pulse" />
      </div>
    </div>
  );
}

function RoleDashboardRouter() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/auth" replace />;
  if (user.role === 'super_admin') return <AdminDashboard />;
  if ((user.role === 'organizer' || user.role === 'vendor') && user.verificationStatus && user.verificationStatus !== 'approved') {
    return <PartnerVerificationGate />;
  }
  if (user.role === 'organizer') return <OrganizerDashboard />;
  if (user.role === 'vendor') return <VendorDashboard />;
  if (user.role === 'staff') return <StaffDashboard />;
  return <AttendeeDashboard />;
}

function AppShell() {
  const { user } = useAuth();
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="min-h-screen flex flex-col relative pb-16 md:pb-0">
      <AuroraBackground />
      <GlassNavbar
        onOpenCopilot={() => setCopilotOpen(true)}
        onOpenPalette={() => setPaletteOpen(true)}
      />
      <main className="flex-1">
        <Suspense fallback={<PageSuspenseFallback />}>
          <Routes>
            <Route path="/" element={<LandingPage onOpenCopilot={() => setCopilotOpen(true)} />} />
            <Route path="/auth" element={<AuthPage />} />
            <Route path="/partners" element={<PartnerPortalPage />} />
            <Route path="/explore" element={<EventsExplorePage />} />
            <Route path="/events/:id" element={<EventDetailPage />} />
            <Route
              path="/checkout/:eventId"
              element={
                <ProtectedRoute>
                  <CheckoutPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute>
                  <RoleDashboardRouter />
                </ProtectedRoute>
              }
            />
            <Route
              path="/profile"
              element={
                <ProtectedRoute>
                  <ProfilePage />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
      <Footer />
      <AICopilotDrawer key={user?._id || 'guest'} open={copilotOpen} onClose={() => setCopilotOpen(false)} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onOpenCopilot={() => setCopilotOpen(true)}
      />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <SocketProvider>
              <AppShell />
            </SocketProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
