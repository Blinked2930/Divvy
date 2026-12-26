import { SignedIn, SignedOut } from '@clerk/clerk-react';
import { Dashboard } from './components/Dashboard';
import { NotificationsProvider } from './components/Notifications';
import { LandingScreen } from './components/LandingScreen';

export default function App() {
  return (
    <>
      <SignedIn>
        <NotificationsProvider>
          <Dashboard />
        </NotificationsProvider>
      </SignedIn>
      <SignedOut>
        <LandingScreen />
      </SignedOut>
    </>
  );
}