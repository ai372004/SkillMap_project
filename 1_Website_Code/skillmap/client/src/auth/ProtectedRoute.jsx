import { Navigate, createPath, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext.jsx';
import { ErrorState, Loading } from '../components/States.jsx';

export default function ProtectedRoute({ children, admin = false }) {
  const { user, ready, error, restore } = useAuth();
  const location = useLocation();

  if (error) return <ErrorState error={error} onRetry={restore} />;
  if (!ready) return <Loading />;
  if (!user) return <Navigate to="/login" replace state={{ from: createPath(location) }} />;
  if (user.mustChangePassword && location.pathname !== '/account') return <Navigate to="/account" replace />;
  if (admin && user.role !== 'admin') return <Navigate to="/dashboard" replace />;
  return children;
}
