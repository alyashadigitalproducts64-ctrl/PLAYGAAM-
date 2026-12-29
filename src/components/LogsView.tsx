import { useMemo, useState } from 'react';
import { RefreshCw, Search, Trash2 } from 'lucide-react';
import type { LogEntry, LogLevel, SessionRecord } from '../../shared/types.ts';
import { formatTimestamp } from '../lib/api.ts';

interface LogsViewProps {
  logs: LogEntry[];
  sessions: SessionRecord[];
  busy: boolean;
  onRefresh: () => Promise<void>;
  onClearLogs: () => Promise<void>;
}

const FILTER_TABS: { id: LogLevel | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'info', label: 'Info' },
  { id: 'warn', label: 'Warnings' },
  { id: 'error', label: 'Errors' },
];

export function LogsView({ logs, sessions, busy, onRefresh, onClearLogs }: LogsViewProps) {
  const [levelFilter, setLevelFilter] = useState<LogLevel | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((entry) => {
      if (levelFilter !== 'all' && entry.level !== levelFilter) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.source.toLowerCase().includes(q) ||
        entry.level.toLowerCase().includes(q)
      );
    });
  }, [logs, levelFilter, searchQuery]);

  function levelTone(level: LogLevel): string {
    if (level === 'error') return 'text-red-700 font-medium';
    if (level === 'warn') return 'text-amber-700 font-medium';
    return 'text-slate-600';
  }

  return (
    <div className="space-y-6">
      {/* Activity Logs Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Activity Logs</h2>
            <p className="mt-1 text-sm text-slate-600">
              Persisted operational events streamed live from the background scheduler.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onRefresh()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Refresh
            </button>

            {!confirmClear ? (
              <button
                type="button"
                disabled={busy || logs.length === 0}
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Clear Logs
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await onClearLogs();
                    setConfirmClear(false);
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-red-700 rounded-md hover:bg-red-800 transition-colors whitespace-nowrap shrink-0"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md">
            {FILTER_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setLevelFilter(tab.id)}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  levelFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter logs…"
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          {filteredLogs.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-slate-500">
              No matching log entries recorded yet.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-white">
                  <th className="py-2.5 px-5 w-48 whitespace-nowrap">Timestamp</th>
                  <th className="py-2.5 px-3 w-24 whitespace-nowrap">Level</th>
                  <th className="py-2.5 px-3 w-28 whitespace-nowrap">Source</th>
                  <th className="py-2.5 px-5">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredLogs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-5 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {formatTimestamp(entry.timestamp)}
                    </td>
                    <td className={`py-2.5 px-3 capitalize whitespace-nowrap ${levelTone(entry.level)}`}>
                      {entry.level === 'warn' ? 'Warning' : entry.level}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                      {entry.source}
                    </td>
                    <td className="py-2.5 px-5 text-slate-800 break-words">
                      {entry.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Session History */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-5 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">Session History</h2>
          <p className="mt-1 text-sm text-slate-600">
            Recent automated runs preserved in <span className="font-mono text-xs text-slate-800">history.json</span> across restarts.
          </p>
        </div>

        <div className="overflow-x-auto">
          {sessions.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-slate-500">
              No automation sessions have run yet. Enable automation on the Overview page to begin.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50">
                  <th className="py-2.5 px-5 whitespace-nowrap">Started</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Cycle</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Game</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Adapter</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Mode</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Status</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Actions</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Frames</th>
                  <th className="py-2.5 px-5 text-right whitespace-nowrap">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {sessions.map((session) => (
                  <tr key={session.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatTimestamp(session.startedAt)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      #{session.cycleNumber || 1}
                    </td>
                    <td className="py-2.5 px-3 text-slate-800 whitespace-nowrap max-w-[180px] truncate" title={session.gameUrl}>
                      {session.gameName || session.platform || 'Web Game'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                      {session.adapter || session.platform || 'generic-web'}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                      {session.mode === 'playwright' ? 'Chromium' : 'Monitor'}
                    </td>
                    <td
                      className={`py-2.5 px-3 font-medium capitalize whitespace-nowrap ${
                        session.status === 'active'
                          ? 'text-emerald-700'
                          : session.status === 'failed'
                            ? 'text-red-700'
                            : 'text-slate-600'
                      }`}
                    >
                      {session.status}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      {session.actionsSent.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {(session.canvasChanges ?? 0).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {session.lastLatencyMs != null ? `${session.lastLatencyMs} ms` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
