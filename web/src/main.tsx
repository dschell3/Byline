import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router';
import './index.css';
import AppLayout from './components/AppLayout.tsx';
import RequireAuth from './components/RequireAuth.tsx';
import AssignmentPage from './pages/AssignmentPage.tsx';
import HomePage from './pages/HomePage.tsx';
import InvitePage from './pages/InvitePage.tsx';
import ProfilePage from './pages/ProfilePage.tsx';
import MyPointsPage from './pages/MyPointsPage.tsx';
import ReviewQueuePage from './pages/ReviewQueuePage.tsx';
import SignInPage from './pages/SignInPage.tsx';
import SubmissionPage from './pages/SubmissionPage.tsx';
import TokensPage from './pages/TokensPage.tsx';
import ForgotPasswordPage from './pages/ForgotPasswordPage.tsx';
import ResetPasswordPage from './pages/ResetPasswordPage.tsx';
import VerifyPage from './pages/VerifyPage.tsx';
import SubmitWorkPage from './pages/SubmitWorkPage.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        {/* Signed-in pages go inside RequireAuth (SCRUM-13). */}
        <Route element={<RequireAuth />}>
          <Route element={<AppLayout />}>
            <Route path="/a/:id/submit" element={<SubmitWorkPage />} />
            <Route path="/" element={<HomePage />} />
            <Route path="/me" element={<ProfilePage />} />
            {/* P12: one assignment, with its criteria as a checklist (SCRUM-18). */}
            <Route path="/a/:id" element={<AssignmentPage />} />
            {/* P19: the review queue, supervisors only (SCRUM-24). */}
            <Route path="/review" element={<ReviewQueuePage />} />
            {/* P15: the member's points, read live from the ledger (SCRUM-29). */}
            <Route path="/points" element={<MyPointsPage />} />
            {/* P14: one submission's versions, reviews and comments (SCRUM-22). */}
            <Route path="/s/:id" element={<SubmissionPage />} />
          </Route>
        </Route>
        <Route path="/signin" element={<SignInPage />} />
        <Route path="/forgot" element={<ForgotPasswordPage />} />
        <Route path="/reset/:token" element={<ResetPasswordPage />} />
        {/* P05: a new intern's invite link (SCRUM-11). Public; signs the browser in on success. */}
        <Route path="/invite/:token" element={<InvitePage />} />
        {/* P04: an email verification link (SCRUM-12). Public; the link may be opened signed out. */}
        <Route path="/verify/:token" element={<VerifyPage />} />
        {/* Linked from P05. Placeholders until the legal copy has a card. */}
        <Route path="/terms" element={<p className="p-8 text-xl">Terms (placeholder)</p>} />
        <Route
          path="/privacy"
          element={<p className="p-8 text-xl">Privacy notice (placeholder)</p>}
        />
        <Route path="/tokens" element={<TokensPage />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
