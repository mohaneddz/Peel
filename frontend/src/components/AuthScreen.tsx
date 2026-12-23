import React, { useEffect, useState } from 'react';
import { FolderKey, KeyRound, Lock, Phone, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import type { AuthStatusResponse } from '../types';
import { PeelLogo } from './PeelBrand';

interface AuthScreenProps {
  onConnected: (status: AuthStatusResponse) => void;
}

const LS_API_JSON = 'peel_api_json_path';
const LS_SESSION = 'peel_session_path';

export const AuthScreen: React.FC<AuthScreenProps> = ({ onConnected }) => {
  const [tab, setTab] = useState<'browser' | 'local' | 'session'>('browser');
  const [hosted, setHosted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.health().then((h) => setHosted(Boolean(h?.hosted))).catch(() => {});
  }, []);

  const [apiId, setApiId] = useState('');
  const [apiHash, setApiHash] = useState('');
  const [phone, setPhone] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [password, setPassword] = useState('');

  const [sessionStr, setSessionStr] = useState('');
  const [apiJsonPath, setApiJsonPath] = useState(() => localStorage.getItem(LS_API_JSON) || '');
  const [sessionPath, setSessionPath] = useState(() => localStorage.getItem(LS_SESSION) || '');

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
      if (res.connected) onConnected(res);
      else setCodeSent(true);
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
      if (res.needs_password) setNeedsPassword(true);
      else if (res.connected) onConnected(res);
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
    <div className="min-h-screen w-full bg-[#0B0B0D] flex items-center justify-center p-6 relative overflow-hidden">
      <div className="pointer-events-none absolute -top-44 left-1/2 -translate-x-1/2 w-[680px] h-[380px] rounded-full bg-[#D7FA79]/[0.08] blur-3xl" />

      <div className="w-full max-w-lg bg-[#121215] border border-white/[0.08] rounded-3xl shadow-[0_24px_80px_rgba(0,0,0,0.75)] overflow-hidden relative z-10">
        <div className="p-6 pb-5 border-b border-white/[0.06] flex items-center justify-between">
          <PeelLogo showStickerTag />
        </div>

        <div className={`grid ${hosted ? 'grid-cols-2' : 'grid-cols-3'} gap-1 p-2 bg-[#0E0E11] border-b border-white/[0.06]`}>
          {(
            [
              ['browser', 'Telegram Login', <Phone key="p" className="w-3.5 h-3.5" />],
              ...(!hosted ? ([['local', 'Local Session', <FolderKey key="f" className="w-3.5 h-3.5" />]] as const) : []),
              ['session', 'Session String', <KeyRound key="k" className="w-3.5 h-3.5" />],
            ] as const
          ).map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition cursor-pointer ${
                tab === id
                  ? 'bg-[#D7FA79] text-[#141512]'
                  : 'text-[#9C9E96] hover:text-white'
              }`}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>

        <div className="p-6">
          {error && (
            <div className="mb-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              {error}
            </div>
          )}

          {tab === 'browser' &&
            (!codeSent ? (
              <form onSubmit={handleBrowserStart} className="space-y-4">
                <p className="text-xs text-[#9C9E96] leading-relaxed">
                  Enter your Telegram API credentials from{' '}
                  <a
                    href="https://my.telegram.org"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#D7FA79] hover:underline"
                  >
                    my.telegram.org
                  </a>{' '}
                  and your phone number to receive a Telegram login code.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#C4C6BC] mb-1">API ID</label>
                    <input
                      type="number"
                      required
                      value={apiId}
                      onChange={(e) => setApiId(e.target.value)}
                      placeholder="12345678"
                      className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-sm text-white focus:outline-none focus:border-[#D7FA79]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#C4C6BC] mb-1">Phone Number</label>
                    <input
                      type="text"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+213..."
                      className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-sm text-white focus:outline-none focus:border-[#D7FA79]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#C4C6BC] mb-1">API Hash</label>
                  <input
                    type="password"
                    required
                    value={apiHash}
                    onChange={(e) => setApiHash(e.target.value)}
                    placeholder="32-character hex string"
                    className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-sm text-white focus:outline-none focus:border-[#D7FA79]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] disabled:opacity-50 text-[#141512] text-sm font-extrabold transition cursor-pointer"
                >
                  {loading ? 'Sending Telegram Code...' : 'Send Login Code'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleBrowserVerify} className="space-y-4">
                <div className="p-3 rounded-xl bg-[#D7FA79]/10 border border-[#D7FA79]/30 text-xs text-[#D7FA79]">
                  Telegram sent a login code to <strong>{phone}</strong>.
                </div>
                {!needsPassword ? (
                  <div>
                    <label className="block text-xs font-semibold text-[#C4C6BC] mb-1">Login Code</label>
                    <input
                      type="text"
                      required
                      autoFocus
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="12345"
                      className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-sm text-white tracking-widest focus:outline-none focus:border-[#D7FA79]"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-[#C4C6BC] mb-1 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-[#D7FA79]" />
                      Two-Step Verification Password
                    </label>
                    <input
                      type="password"
                      required
                      autoFocus
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Your Telegram 2FA password"
                      className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-sm text-white focus:outline-none focus:border-[#D7FA79]"
                    />
                  </div>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCodeSent(false);
                      setNeedsPassword(false);
                    }}
                    className="px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 text-sm font-semibold cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 py-2.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] disabled:opacity-50 text-[#141512] text-sm font-extrabold transition cursor-pointer"
                  >
                    {loading ? 'Signing in...' : 'Verify & Connect'}
                  </button>
                </div>
              </form>
            ))}

          {tab === 'local' && (
            <form onSubmit={handleLocalConnect} className="space-y-4">
              <p className="text-xs text-[#9C9E96] leading-relaxed">
                Connect directly to an existing signed-in Telethon session on this machine. Files are
                read in-place and never copied or committed.
              </p>
              <div>
                <label className="block text-xs font-semibold text-[#C4C6BC] mb-1">
                  Path to <code className="text-[#D7FA79]">api.json</code>
                </label>
                <input
                  type="text"
                  required
                  value={apiJsonPath}
                  onChange={(e) => setApiJsonPath(e.target.value)}
                  placeholder="C:\...\work\telegram_private\api.json"
                  className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-xs font-mono-code text-white focus:outline-none focus:border-[#D7FA79]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#C4C6BC] mb-1">
                  Path to Telethon <code className="text-[#D7FA79]">.session</code> file
                </label>
                <input
                  type="text"
                  required
                  value={sessionPath}
                  onChange={(e) => setSessionPath(e.target.value)}
                  placeholder="C:\...\work\telegram_private\account.session"
                  className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-xs font-mono-code text-white focus:outline-none focus:border-[#D7FA79]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] disabled:opacity-50 text-[#141512] text-sm font-extrabold transition cursor-pointer"
              >
                {loading ? 'Connecting Local Session...' : 'Connect Existing Session'}
              </button>
            </form>
          )}

          {tab === 'session' && (
            <form onSubmit={handleSessionStringConnect} className="space-y-4">
              <p className="text-xs text-[#9C9E96] leading-relaxed">
                Reconnect instantly with a Telethon <code className="text-[#D7FA79]">StringSession</code>.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#C4C6BC] mb-1">API ID</label>
                  <input
                    type="number"
                    required
                    value={apiId}
                    onChange={(e) => setApiId(e.target.value)}
                    placeholder="12345678"
                    className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-sm text-white focus:outline-none focus:border-[#D7FA79]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#C4C6BC] mb-1">API Hash</label>
                  <input
                    type="password"
                    required
                    value={apiHash}
                    onChange={(e) => setApiHash(e.target.value)}
                    placeholder="32-char hex"
                    className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-sm text-white focus:outline-none focus:border-[#D7FA79]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#C4C6BC] mb-1">Session String</label>
                <textarea
                  rows={3}
                  required
                  value={sessionStr}
                  onChange={(e) => setSessionStr(e.target.value)}
                  placeholder="1BVtsOH..."
                  className="w-full px-3 py-2 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-xs font-mono-code text-white focus:outline-none focus:border-[#D7FA79]"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] disabled:opacity-50 text-[#141512] text-sm font-extrabold transition cursor-pointer"
              >
                {loading ? 'Connecting...' : 'Connect with Session String'}
              </button>
            </form>
          )}

          <div className="mt-5 pt-4 border-t border-white/[0.06] flex items-center gap-2 text-[11px] text-[#8A8C84]">
            <ShieldCheck className="w-4 h-4 text-[#D7FA79] shrink-0" />
            <span>
              All edits stay in a local draft until you click{' '}
              <strong className="text-[#F4F4F0]">Sync to Telegram</strong>. Pre-apply backups are
              saved automatically.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
