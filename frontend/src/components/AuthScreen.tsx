import React, { useState } from 'react';
import { FolderKey, KeyRound, Lock, Phone, ShieldCheck, Sparkles } from 'lucide-react';
import { api } from '../api';
import type { AuthStatusResponse } from '../types';

interface AuthScreenProps {
  onConnected: (status: AuthStatusResponse) => void;
}

const LS_API_JSON = 'sticker_studio_api_json_path';
const LS_SESSION = 'sticker_studio_session_path';

export const AuthScreen: React.FC<AuthScreenProps> = ({ onConnected }) => {
  const [tab, setTab] = useState<'browser' | 'local' | 'session'>('browser');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Browser login fields
  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [phone, setPhone] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [password, setPassword] = useState('');

  // Session string fields
  const [sessionStr, setSessionStr] = useState('');

  // Local session fields
  const [apiJsonPath, setApiJsonPath] = useState(
    () => localStorage.getItem(LS_API_JSON) || ''
  );
  const [sessionPath, setSessionPath] = useState(
    () => localStorage.getItem(LS_SESSION) || ''
  );

  const handleLocalConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.authLocal(apiJsonPath.trim(), sessionPath.trim());
      localStorage.setItem(LS_API_JSON, apiJsonPath.trim());
      localStorage.setItem(LS_SESSION, sessionPath.trim());
      onConnected(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect local session');
    } finally {
      setLoading(false);
    }
  };

  const handleBrowserStart = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.authStartCredentials(Number(apiId), apiHash.trim(), phone.trim());
      if (res.connected) {
        onConnected(res);
      } else {
        setCodeSent(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request login code');
    } finally {
      setLoading(false);
    }
  };

  const handleBrowserVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.authVerify(otpCode.trim(), password || undefined);
      if (res.needs_password) {
        setNeedsPassword(true);
      } else if (res.connected) {
        onConnected(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSessionStringConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.authSessionString(Number(apiId), apiHash.trim(), sessionStr.trim());
      onConnected(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect with session string');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-zinc-950 flex items-center justify-center p-6 relative overflow-hidden">
      {/* Subtle studio glow */}
      <div className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 w-[720px] h-[420px] rounded-full bg-violet-600/15 blur-3xl" />

      <div className="w-full max-w-lg bg-zinc-900/90 border border-zinc-800 rounded-2xl shadow-2xl backdrop-blur-xl overflow-hidden relative z-10">
        <div className="p-6 pb-4 border-b border-zinc-800/80">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-600 flex items-center justify-center shadow-lg shadow-violet-500/20">
              <Sparkles className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white">Sticker Studio</h1>
              <p className="text-xs text-zinc-400">
                Visual organizer, deduper &amp; auto-sorter for Telegram sticker packs
              </p>
            </div>
          </div>
        </div>

        {/* Auth mode tabs */}
        <div className="grid grid-cols-3 gap-1 p-2 bg-zinc-950/60 border-b border-zinc-800/80">
          <button
            type="button"
            onClick={() => { setTab('browser'); setError(null); }}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-medium transition ${
              tab === 'browser'
                ? 'bg-zinc-800 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Phone className="w-3.5 h-3.5" />
            Telegram Login
          </button>
          <button
            type="button"
            onClick={() => { setTab('local'); setError(null); }}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-medium transition ${
              tab === 'local'
                ? 'bg-zinc-800 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <FolderKey className="w-3.5 h-3.5" />
            Local Session
          </button>
          <button
            type="button"
            onClick={() => { setTab('session'); setError(null); }}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-medium transition ${
              tab === 'session'
                ? 'bg-zinc-800 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            Session String
          </button>
        </div>

        <div className="p-6">
          {error && (
            <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              {error}
            </div>
          )}

          {tab === 'browser' && (
            !codeSent ? (
              <form onSubmit={handleBrowserStart} className="space-y-4">
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Enter your Telegram API credentials from{' '}
                  <a
                    href="https://my.telegram.org"
                    target="_blank"
                    rel="noreferrer"
                    className="text-violet-400 hover:underline"
                  >
                    my.telegram.org
                  </a>{' '}
                  and your phone number to receive a Telegram login code.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">API ID</label>
                    <input
                      type="number"
                      required
                      value={apiId}
                      onChange={(e) => setApiId(e.target.value)}
                      placeholder="12345678"
                      className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-violet-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">Phone Number</label>
                    <input
                      type="text"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+213..."
                      className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-violet-500"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">API Hash</label>
                  <input
                    type="password"
                    required
                    value={apiHash}
                    onChange={(e) => setApiHash(e.target.value)}
                    placeholder="32-character hex string"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-violet-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-sm font-semibold transition cursor-pointer"
                >
                  {loading ? 'Sending Telegram Code...' : 'Send Login Code'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleBrowserVerify} className="space-y-4">
                <div className="p-3 rounded-lg bg-violet-500/10 border border-violet-500/30 text-xs text-violet-200">
                  Telegram sent a login code to <strong>{phone}</strong>.
                </div>
                {!needsPassword ? (
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">Login Code</label>
                    <input
                      type="text"
                      required
                      autoFocus
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="12345"
                      className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white tracking-widest focus:outline-none focus:border-violet-500"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-amber-400" />
                      Two-Step Verification Password
                    </label>
                    <input
                      type="password"
                      required
                      autoFocus
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Your Telegram 2FA password"
                      className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-violet-500"
                    />
                  </div>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => { setCodeSent(false); setNeedsPassword(false); }}
                    className="px-4 py-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-sm font-medium cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-sm font-semibold transition cursor-pointer"
                  >
                    {loading ? 'Signing in...' : 'Verify & Connect'}
                  </button>
                </div>
              </form>
            )
          )}

          {tab === 'local' && (
            <form onSubmit={handleLocalConnect} className="space-y-4">
              <p className="text-xs text-zinc-400 leading-relaxed">
                Connect directly to an existing signed-in Telethon session on this machine. Files are
                read in-place and never copied or committed.
              </p>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Path to <code className="text-violet-300">api.json</code>
                </label>
                <input
                  type="text"
                  required
                  value={apiJsonPath}
                  onChange={(e) => setApiJsonPath(e.target.value)}
                  placeholder="C:\...\work\telegram_private\api.json"
                  className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-white focus:outline-none focus:border-violet-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  Path to Telethon <code className="text-violet-300">.session</code> file
                </label>
                <input
                  type="text"
                  required
                  value={sessionPath}
                  onChange={(e) => setSessionPath(e.target.value)}
                  placeholder="C:\...\work\telegram_private\account.session"
                  className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-white focus:outline-none focus:border-violet-500"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-sm font-semibold transition cursor-pointer"
              >
                {loading ? 'Connecting Local Session...' : 'Connect Existing Session'}
              </button>
            </form>
          )}

          {tab === 'session' && (
            <form onSubmit={handleSessionStringConnect} className="space-y-4">
              <p className="text-xs text-zinc-400 leading-relaxed">
                Reconnect instantly with a Telethon <code className="text-violet-300">StringSession</code>{' '}
                without requesting a new OTP code.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">API ID</label>
                  <input
                    type="number"
                    required
                    value={apiId}
                    onChange={(e) => setApiId(e.target.value)}
                    placeholder="12345678"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-violet-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">API Hash</label>
                  <input
                    type="password"
                    required
                    value={apiHash}
                    onChange={(e) => setApiHash(e.target.value)}
                    placeholder="32-char hex"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-sm text-white focus:outline-none focus:border-violet-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">Session String</label>
                <textarea
                  rows={3}
                  required
                  value={sessionStr}
                  onChange={(e) => setSessionStr(e.target.value)}
                  placeholder="1BVtsOH..."
                  className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-xs font-mono text-white focus:outline-none focus:border-violet-500"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-sm font-semibold transition cursor-pointer"
              >
                {loading ? 'Connecting...' : 'Connect with Session String'}
              </button>
            </form>
          )}

          <div className="mt-5 pt-4 border-t border-zinc-800/80 flex items-center gap-2 text-[11px] text-zinc-500">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>
              All edits stay in a local draft until you click <strong>Apply to Telegram</strong>.
              Automatic pre-apply backups are saved before any live change.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
