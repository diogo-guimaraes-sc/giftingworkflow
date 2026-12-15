import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { AirtableService, DashboardIdentity } from '../services/airtable';
import { clearDashboardKey, getDashboardKey, onAccessDenied, setDashboardKey } from '../services/dashboardKey';

// Outside partners land on their own dashboard; the team can open every page.
// (The server enforces what each password can read and change; this only routes.)
function homePath(who: DashboardIdentity): string | null {
  switch (who.role) {
    case 'team': return null;
    case 'design': return '/dashboard/design';
    case 'fulfill': return '/dashboard/fulfill';
  }
}

type GateError = 'wrong' | 'offline' | null;

function PasswordScreen({ onSubmit, error, busy }: { onSubmit: (pw: string) => void; error: GateError; busy: boolean }) {
  const [value, setValue] = useState('');
  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center p-6 font-sans">
      <form
        className="bg-white shadow rounded-lg p-8 w-full max-w-sm"
        onSubmit={(e) => { e.preventDefault(); if (value.trim()) onSubmit(value); }}
      >
        <h1 className="text-xl font-semibold text-gray-900">Spacecadet Gifting</h1>
        <p className="mt-2 text-sm text-gray-600">
          Enter the dashboard password. This browser will remember it.
        </p>
        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          className="mt-4 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-gray-500 focus:outline-none"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label="Dashboard password"
        />
        {error === 'wrong' && <p className="mt-2 text-sm text-red-600">That password didn't work. Check it with Diogo.</p>}
        {error === 'offline' && <p className="mt-2 text-sm text-red-600">Couldn't reach the server. Check your connection and try again.</p>}
        <button
          type="submit"
          disabled={busy || !value.trim()}
          className="mt-4 w-full rounded-md bg-gray-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {busy ? 'Checking...' : 'Open dashboard'}
        </button>
      </form>
    </div>
  );
}

type GateState =
  | { status: 'checking' } // saved password being checked: show nothing, no flash of the form
  | { status: 'locked'; error: GateError; busy: boolean }
  | { status: 'ok'; who: DashboardIdentity };

const AccessGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const [state, setState] = useState<GateState>({ status: 'checking' });

  const check = async (afterTyping: boolean) => {
    const who = await AirtableService.whoami();
    if (who) return setState({ status: 'ok', who });
    // A refused password is cleared by signalAccessDenied; if it's still saved, the server
    // was unreachable, so keep it (a network blip shouldn't make people retype it).
    const refused = !getDashboardKey();
    if (refused) setState({ status: 'locked', error: afterTyping ? 'wrong' : null, busy: false });
    else {
      if (afterTyping) clearDashboardKey();
      setState({ status: 'locked', error: 'offline', busy: false });
    }
  };

  useEffect(() => {
    const stop = onAccessDenied(() => setState({ status: 'locked', error: null, busy: false }));
    if (getDashboardKey()) check(false);
    else setState({ status: 'locked', error: null, busy: false });
    return stop;
  }, []);

  if (state.status === 'checking') return null;
  if (state.status === 'locked') {
    return (
      <PasswordScreen
        busy={state.busy}
        error={state.error}
        onSubmit={(pw) => {
          setDashboardKey(pw);
          setState({ status: 'locked', error: null, busy: true });
          check(true);
        }}
      />
    );
  }

  const home = homePath(state.who);
  if (home && location.pathname !== home) return <Navigate to={home} replace />;
  return <>{children}</>;
};

export default AccessGate;
