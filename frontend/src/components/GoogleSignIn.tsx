import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAuthStore } from '../store/useAuthStore';

interface GoogleIdentity {
  initialize(options: { client_id: string; callback: (response: { credential: string }) => void }): void;
  renderButton(element: HTMLElement, options: { size: string; text: string }): void;
}

let library: Promise<GoogleIdentity> | undefined;

function loadGoogle() {
  if (!library) {
    library = new Promise<GoogleIdentity>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.onload = () => {
        const sdk = (window as Window & { google?: { accounts: { id: GoogleIdentity } } }).google;
        if (sdk) resolve(sdk.accounts.id);
        else reject(new Error('Google unavailable'));
      };
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }
  return library;
}

export function GoogleSignIn() {
  const container = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const cache = useQueryClient();
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    async function setup() {
      const { data } = await api.get('/auth/google/client');
      if (!active || !data.clientId) return;
      const google = await loadGoogle();
      if (!active || !container.current) return;
      google.initialize({
        client_id: data.clientId,
        callback: async ({ credential }) => {
          if (!active) return;
          setMessage('Signing in…');
          try {
            const result = await api.post('/auth/google', { credential });
            if (!active) return;
            const { user, accessToken } = result.data.data;
            cache.clear();
            useAuthStore.getState().setAuth(user, accessToken);
            navigate('/');
          } catch (error: any) {
            if (active) setMessage(error.response?.data?.error || 'Unable to sign in with Google.');
          }
        },
      });
      google.renderButton(container.current, { size: 'large', text: 'continue_with' });
    }
    setup().catch(() => {
      if (active) setMessage('Google is unavailable. Please use email sign-in.');
    });
    return () => { active = false; };
  }, [cache, navigate]);

  return (
    <div className="flex flex-col items-center gap-2">
      <div ref={container} />
      {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
    </div>
  );
}
