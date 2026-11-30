import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import AppLayout from './components/layout/AppLayout'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Infrastructure from './pages/Infrastructure'
import Applications from './pages/Applications'
import Incidents from './pages/Incidents'
import Alerts from './pages/Alerts'
import Users from './pages/Users'
import Settings from './pages/Settings'
import ServiceHealth from './pages/ServiceHealth'
import Recovery from './pages/Recovery'
import Reports from './pages/Reports'
import Observability from './pages/Observability'

// Redirects to /login when nobody is signed in.
function RequireAuth({ children }) {
  const { user } = useAuth()
  const location = useLocation()
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />
  return children
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <RequireAuth>
            <AppLayout />
          </RequireAuth>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="services" element={<ServiceHealth />} />
        <Route path="infrastructure" element={<Infrastructure />} />
        <Route path="applications" element={<Applications />} />
        <Route path="incidents" element={<Incidents />} />
        <Route path="alerts" element={<Alerts />} />
        <Route path="recovery" element={<Recovery />} />
        <Route path="observability" element={<Observability />} />
        <Route path="reports" element={<Reports />} />
        <Route path="users" element={<Users />} />
        <Route path="settings" element={<Settings />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
