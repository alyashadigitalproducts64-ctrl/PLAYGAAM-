import { useState, type FormEvent } from 'react';
import { ExternalLink, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import type {
  AutomationStrategy,
  GameEntry,
  StatusPayload,
} from '../../shared/types.ts';
import {
  formatGameStatus,
  formatPlayDuration,
  formatTimestamp,
  isSafeHttpHref,
} from '../lib/api.ts';

interface GamesPanelProps {
  status: StatusPayload;
  busy: boolean;
  errorMessage: string | null;
  onAddGame: (input: {
    url: string;
    name?: string;
    enabled: boolean;
    strategyOverride: AutomationStrategy | null;
    autoStart: boolean;
  }) => Promise<boolean>;
  onUpdateGame: (
    id: string,
    patch: {
      url?: string;
      name?: string;
      enabled?: boolean;
      strategyOverride?: AutomationStrategy | null;
    }
  ) => Promise<boolean>;
  onToggleGame: (id: string, enabled: boolean) => Promise<void>;
  onDeleteGame: (id: string) => Promise<void>;
  onPlayGame: (id: string) => Promise<void>;
  compactHeader?: boolean;
}

const STRATEGY_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Use global default' },
  { value: 'casual-arcade', label: 'Casual Arcade' },
  { value: 'action-wasd', label: 'Action WASD' },
  { value: 'pointer-sweep', label: 'Pointer Sweep' },
  { value: 'idle-keepalive', label: 'Idle Keepalive' },
];

export function GamesPanel({
  status,
  busy,
  errorMessage,
  onAddGame,
  onUpdateGame,
  onToggleGame,
  onDeleteGame,
  onPlayGame,
  compactHeader = false,
}: GamesPanelProps) {
  const { config, runtime } = status;
  const games = config.games;

  const [showAddForm, setShowAddForm] = useState(games.length === 0);
  const [newUrl, setNewUrl] = useState('');
  const [newName, setNewName] = useState('');
  const [newStrategy, setNewStrategy] = useState('');
  const [newEnabled, setNewEnabled] = useState(true);
  const [autoStartOnAdd, setAutoStartOnAdd] = useState(games.length === 0 || !config.automationEnabled);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editUrl, setEditUrl] = useState('');
  const [editName, setEditName] = useState('');
  const [editStrategy, setEditStrategy] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  function startEdit(game: GameEntry) {
    setEditingId(game.id);
    setEditUrl(game.url);
    setEditName(game.name);
    setEditStrategy(game.strategyOverride ?? '');
    setConfirmDeleteId(null);
  }

  async function handleAddSubmit(e: FormEvent) {
    e.preventDefault();
    const ok = await onAddGame({
      url: newUrl.trim(),
      name: newName.trim() || undefined,
      enabled: newEnabled,
      strategyOverride: newStrategy ? (newStrategy as AutomationStrategy) : null,
      autoStart: autoStartOnAdd,
    });
    if (ok) {
      setNewUrl('');
      setNewName('');
      setNewStrategy('');
      setNewEnabled(true);
      setShowAddForm(false);
    }
  }

  async function handleEditSubmit(e: FormEvent) {
    e.preventDefault();
    if (!editingId) return;
    const ok = await onUpdateGame(editingId, {
      url: editUrl.trim(),
      name: editName.trim(),
      strategyOverride: editStrategy ? (editStrategy as AutomationStrategy) : null,
    });
    if (ok) {
      setEditingId(null);
    }
  }

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            {compactHeader ? 'Saved Games Rotation Library' : 'Multi-Game Library'}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            All games persist permanently in <span className="font-mono text-xs text-slate-800">config.json</span>. Enabled games rotate fairly every {config.settings.playDurationMinutes}m playing / {config.settings.idleDurationMinutes}m idle with duplicates blocked.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowAddForm((prev) => !prev);
            setEditingId(null);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          {showAddForm ? 'Close Form' : 'Add Game URL'}
        </button>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="mx-5 mt-4 px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-md"
        >
          {errorMessage}
        </div>
      )}

      {/* Add Game Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddSubmit}
          className="p-5 bg-slate-50 border-b border-slate-200 space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-6">
              <label htmlFor="new-game-url" className="block text-xs font-medium text-slate-700">
                Game URL
              </label>
              <input
                id="new-game-url"
                type="url"
                required
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                placeholder="https://playgama.com/game/your-game"
                className="mt-1 w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div className="md:col-span-3">
              <label htmlFor="new-game-name" className="block text-xs font-medium text-slate-700">
                Display Name <span className="font-normal text-slate-500">(optional)</span>
              </label>
              <input
                id="new-game-name"
                type="text"
                maxLength={120}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Auto-derived if blank"
                className="mt-1 w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="new-game-strategy"
                className="block text-xs font-medium text-slate-700"
              >
                Input Strategy
              </label>
              <select
                id="new-game-strategy"
                value={newStrategy}
                onChange={(e) => setNewStrategy(e.target.value)}
                className="mt-1 w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              >
                {STRATEGY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newEnabled}
                  onChange={(e) => setNewEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                />
                Include in rotation immediately
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoStartOnAdd}
                  onChange={(e) => setAutoStartOnAdd(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                />
                Start scheduler if stopped
              </label>
            </div>

            <div className="flex items-center gap-2.5">
              {games.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 bg-white rounded-md hover:bg-slate-50 transition-colors"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={busy || !newUrl.trim()}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {busy ? 'Validating & Saving…' : 'Save Game'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Saved Games List */}
      {games.length === 0 ? (
        <div className="px-6 py-10 text-center space-y-2">
          <div className="text-sm font-medium text-slate-700">No games saved yet</div>
          <p className="text-xs text-slate-500">
            Add one or more Playgama or HTML5 game URLs above. They will be stored permanently and rotated automatically 24/7.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-200">
          {games.map((game) => {
            const isActive = runtime.activeGameId === game.id;
            const isNext = runtime.nextGameId === game.id && !isActive && game.enabled;
            const statusMeta = formatGameStatus(game.status);
            const safeHref = isSafeHttpHref(game.url) ? game.url : null;

            if (editingId === game.id) {
              return (
                <form
                  key={game.id}
                  onSubmit={handleEditSubmit}
                  className="p-5 bg-blue-50/40 space-y-3"
                >
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="md:col-span-5">
                      <label className="block text-xs font-medium text-slate-700">Game URL</label>
                      <input
                        type="url"
                        required
                        value={editUrl}
                        onChange={(e) => setEditUrl(e.target.value)}
                        className="mt-1 w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                      />
                    </div>
                    <div className="md:col-span-4">
                      <label className="block text-xs font-medium text-slate-700">Name</label>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="mt-1 w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="block text-xs font-medium text-slate-700">Strategy</label>
                      <select
                        value={editStrategy}
                        onChange={(e) => setEditStrategy(e.target.value)}
                        className="mt-1 w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                      >
                        {STRATEGY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60"
                    >
                      Save Changes
                    </button>
                  </div>
                </form>
              );
            }

            return (
              <div
                key={game.id}
                className={`p-5 transition-colors ${isActive ? 'bg-blue-50/30' : 'hover:bg-slate-50/70'}`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="text-sm font-semibold text-slate-900 truncate">
                        {game.name}
                      </span>
                      <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                      <span className={`text-xs ${statusMeta.toneClass}`}>
                        {statusMeta.label}
                      </span>
                      {isActive && runtime.cyclePhase === 'playing' && (
                        <>
                          <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                          <span className="text-xs font-medium text-blue-700">Active now</span>
                        </>
                      )}
                      {isNext && (
                        <>
                          <span className="text-xs text-slate-400" aria-hidden="true">·</span>
                          <span className="text-xs text-slate-600">Next in queue</span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-xs text-slate-600 truncate">
                        {game.url}
                      </span>
                      {safeHref && (
                        <a
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-slate-400 hover:text-slate-700 shrink-0"
                          title="Open game URL in new tab"
                        >
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 tabular-nums">
                      <span>{game.platform}</span>
                      <span aria-hidden="true">·</span>
                      <span>Adapter: {game.adapter}</span>
                      <span aria-hidden="true">·</span>
                      <span>Last played: {formatTimestamp(game.lastPlayedAt)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{game.completedSessions} completed / {game.totalSessions} total</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatPlayDuration(game.totalPlayMs)} played</span>
                      <span aria-hidden="true">·</span>
                      <span className={game.gameplayVerified ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                        {game.gameplayVerified ? 'Gameplay verified' : 'Not yet verified'}
                      </span>
                    </div>

                    {game.lastError && (
                      <div className="mt-1.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded px-2.5 py-1.5">
                        Last error: {game.lastError}
                      </div>
                    )}
                  </div>

                  {/* Individual Game Controls */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy || (isActive && runtime.state === 'running')}
                      onClick={() => void onPlayGame(game.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Play className="w-3 h-3" aria-hidden="true" />
                      {isActive && runtime.state === 'running' ? 'Playing' : 'Play Now'}
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onToggleGame(game.id, !game.enabled)}
                      className={`px-3 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                        game.enabled
                          ? 'text-slate-700 border-slate-300 bg-white hover:bg-slate-50'
                          : 'text-emerald-700 border-emerald-300 bg-emerald-50 hover:bg-emerald-100'
                      }`}
                    >
                      {game.enabled ? 'Disable' : 'Enable'}
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => startEdit(game)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Pencil className="w-3 h-3" aria-hidden="true" />
                      Edit
                    </button>

                    {confirmDeleteId !== game.id ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(game.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                        Delete
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            await onDeleteGame(game.id);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium text-white bg-red-700 rounded-md hover:bg-red-800 whitespace-nowrap shrink-0"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 text-xs text-slate-600 border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
