import React, { useState, useEffect, Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth, getRoleDashboardPath } from './context/AuthContext.jsx';
import { SocketProvider } from './context/SocketContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import { AuroraBackground } from './components/layout/AuroraBackground.jsx';
import { GlassNavbar } from './components/layout/GlassNavbar.jsx';
import { Footer } from './components/layout/Footer.jsx';
import { ProtectedRoute } from './components/layout/ProtectedRoute.jsx';
import { PartnerVerificationGate } from './components/layout/PartnerVerificationGate.jsx';
import { ScrollToTop } from './components/layout/ScrollToTop.jsx';
import { AICopilotDrawer } from './components/ai/AICopilotDrawer.jsx';
import { CommandPalette } from './components/ui/CommandPalette.jsx';

const LandingPage = lazy(() => import('./pages/LandingPage.jsx').then((m) => ({ default: m.LandingPage })));
const AuthPage = lazy(() => import('./pages/AuthPage.jsx').then((m) => ({ default: m.AuthPage })));
const RoleLoginPage = lazy(() => import('./pages/RoleLoginPage.jsx').then((m) => ({ default: m.RoleLoginPage })));
const StaffActivatePage = lazy(() => import('./pages/StaffActivatePage.jsx').then((m) => ({ default: m.StaffActivatePage })));
const PartnerPortalPage = lazy(() => import('./pages/PartnerPortalPage.jsx').then((m) => ({ default: m.PartnerPortalPage })));
const PartnerProgramPage = lazy(() => import('./pages/PartnerProgramPage.jsx').then((m) => ({ default: m.PartnerProgramPage })));
const PlatformGuidePage = lazy(() => import('./pages/PlatformGuidePage.jsx').then((m) => ({ default: m.PlatformGuidePage })));
const PrivacyPolicyPage = lazy(() => import('./pages/PrivacyPolicyPage.jsx').then((m) => ({ default: m.PrivacyPolicyPage })));
const TermsPage = lazy(() => import('./pages/TermsPage.jsx').then((m) => ({ default: m.TermsPage })));
const ContactUsPage = lazy(() => import('./pages/ContactUsPage.jsx').then((m) => ({ default: m.ContactUsPage })));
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
  if (user.role !== 'attendee') {
    return <Navigate to={getRoleDashboardPath(user.role)} replace />;
  }
  return <AttendeeDashboard />;
}

function VerifiedPartnerRoute({ allowedRoles, loginPath, children }) {
  const { user } = useAuth();
  return (
    <ProtectedRoute allowedRoles={allowedRoles} loginPath={loginPath}>
      {user?.verificationStatus && user.verificationStatus !== 'approved' ? (
        <PartnerVerificationGate />
      ) : (
        children
      )}
    </ProtectedRoute>
  );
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
      <ScrollToTop />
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
            <Route path="/organizer/login" element={<RoleLoginPage portal="organizer" />} />
            <Route path="/vendor/login" element={<RoleLoginPage portal="vendor" />} />
            <Route path="/staff-portal/login" element={<RoleLoginPage portal="staff" />} />
            <Route path="/stsff-portal/login" element={<Navigate to="/staff-portal/login" replace />} />
            <Route path="/staff-portal/activate" element={<StaffActivatePage />} />
            <Route path="/system-control/login" element={<RoleLoginPage portal="super_admin" />} />
            <Route path="/system-control" element={<RoleLoginPage portal="super_admin" />} />
            <Route path="/partner-program" element={<PartnerProgramPage />} />
            <Route path="/guide" element={<PlatformGuidePage />} />
            <Route path="/how-it-works" element={<PlatformGuidePage />} />
            <Route path="/partners" element={<PartnerPortalPage />} />
            <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
            <Route path="/privacy" element={<PrivacyPolicyPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/terms-and-conditions" element={<TermsPage />} />
            <Route path="/contact" element={<ContactUsPage />} />
            <Route path="/contact-us" element={<ContactUsPage />} />
            <Route path="/explore" element={<EventsExplorePage />} />
            <Route path="/events/:id" element={<EventDetailPage />} />
            <Route
              path="/checkout/:eventId"
              element={
                <ProtectedRoute loginPath="/auth">
                  <CheckoutPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute loginPath="/auth">
                  <RoleDashboardRouter />
                </ProtectedRoute>
              }
            />
            <Route
              path="/organizer/dashboard"
              element={
                <VerifiedPartnerRoute allowedRoles={['organizer']} loginPath="/organizer/login">
                  <OrganizerDashboard />
                </VerifiedPartnerRoute>
              }
            />
            <Route
              path="/vendor/dashboard"
              element={
                <VerifiedPartnerRoute allowedRoles={['vendor']} loginPath="/vendor/login">
                  <VendorDashboard />
                </VerifiedPartnerRoute>
              }
            />
            <Route
              path="/staff/dashboard"
              element={
                <ProtectedRoute allowedRoles={['staff']} loginPath="/staff-portal/login">
                  <StaffDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/dashboard"
              element={
                <ProtectedRoute allowedRoles={['super_admin']} loginPath="/system-control/login">
                  <AdminDashboard />
                </ProtectedRoute>
              }
            />
            <Route
              path="/profile"
              element={
                <ProtectedRoute loginPath="/auth">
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
