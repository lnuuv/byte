import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router';
import { useAuth } from './lib/auth';
import { AppShell } from './components/app/AppShell';
import { Spinner } from './components/ui';

const Landing = lazy(() => import('./landing/Landing'));
const AuthPage = lazy(() => import('./pages/AuthPage'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const KnowledgePage = lazy(() => import('./pages/knowledge/KnowledgePage'));
const DocumentPage = lazy(() => import('./pages/knowledge/DocumentPage'));
const AssignmentsPage = lazy(() => import('./pages/assignments/AssignmentsPage'));
const AssignmentPage = lazy(() => import('./pages/assignments/AssignmentPage'));
const MaterialPage = lazy(() => import('./pages/assignments/MaterialPage'));
const AssessmentsPage = lazy(() => import('./pages/assessment/AssessmentsPage'));
const AssessmentWorkspace = lazy(() => import('./pages/assessment/AssessmentWorkspace'));
const AssessmentPrint = lazy(() => import('./pages/assessment/AssessmentPrint'));
const AssistantPage = lazy(() => import('./pages/assistant/AssistantPage'));
const DetectorPage = lazy(() => import('./pages/detector/DetectorPage'));
const DetectionPage = lazy(() => import('./pages/detector/DetectionPage'));
const HistoryPage = lazy(() => import('./pages/HistoryPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const NotFound = lazy(() => import('./pages/NotFound'));

function PageFallback() {
  return <div className="flex min-h-[40vh] items-center justify-center"><Spinner /></div>;
}
const S = (node: ReactNode) => <Suspense fallback={<PageFallback />}>{node}</Suspense>;

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading, recovery } = useAuth();
  const location = useLocation();
  if (loading) return <PageFallback />;
  if (!session || recovery) return <Navigate to={session ? '/auth?mode=reset' : '/welcome'} replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { session, loading, recovery } = useAuth();
  if (loading) return <PageFallback />;
  if (session && !recovery) return <Navigate to="/" replace />;
  return <>{children}</>;
}

const router = createBrowserRouter([
  { path: '/welcome', element: <PublicOnly>{S(<Landing />)}</PublicOnly> },
  { path: '/auth', element: S(<AuthPage />) },
  { path: '/assessments/:id/print', element: <RequireAuth>{S(<AssessmentPrint />)}</RequireAuth> },
  {
    path: '/',
    element: <RequireAuth><AppShell /></RequireAuth>,
    children: [
      { index: true, element: S(<Dashboard />) },
      { path: 'knowledge', element: S(<KnowledgePage />) },
      { path: 'knowledge/:id', element: S(<DocumentPage />) },
      { path: 'assignments', element: S(<AssignmentsPage />) },
      { path: 'assignments/:id', element: S(<AssignmentPage />) },
      { path: 'materials/:id', element: S(<MaterialPage />) },
      { path: 'assessments', element: S(<AssessmentsPage />) },
      { path: 'assessments/:id', element: S(<AssessmentWorkspace />) },
      { path: 'assistant', element: S(<AssistantPage />) },
      { path: 'assistant/:id', element: S(<AssistantPage />) },
      { path: 'detector', element: S(<DetectorPage />) },
      { path: 'detector/:id', element: S(<DetectionPage />) },
      { path: 'history', element: S(<HistoryPage />) },
      { path: 'settings', element: S(<SettingsPage />) },
      { path: '*', element: S(<NotFound />) },
    ],
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
