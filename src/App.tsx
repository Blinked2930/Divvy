import { Dashboard } from './components/Dashboard';
import { NotificationsProvider } from './components/Notifications';
import { LandingScreen } from './components/LandingScreen';
import { OfflineProvider, useSession } from './offline/OfflineProvider';

export default function App() {
  const { user, isSignedOut } = useSession();

  if (user) {
    return (
      <OfflineProvider key={user.id} user={user}>
        <NotificationsProvider>
          <Dashboard />
        </NotificationsProvider>
      </OfflineProvider>
    );
  }
  if (isSignedOut) return <LandingScreen />;
  if (!navigator.onLine) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8 text-center text-sm font-medium text-slate-500">
        Connect to the internet to sign in. After that, Divvy also works offline.
      </div>
    );
  }
  return null;
}
