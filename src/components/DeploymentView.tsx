import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import type { DeploymentFileInfo, StatusPayload } from '../../shared/types.ts';
import { formatBytes, getAccessToken } from '../lib/api.ts';

interface DeploymentViewProps {
  status: StatusPayload;
  files: DeploymentFileInfo[];
}

export function DeploymentView({ status, files }: DeploymentViewProps) {
  const [activeFileId, setActiveFileId] = useState<string>(files[0]?.id ?? 'dockerfile');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeFile = files.find((f) => f.id === activeFileId) ?? files[0];
  const configPreview = JSON.stringify(status.config, null, 2);

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard API unavailable
    }
  }

  async function downloadConfigJson() {
    const token = getAccessToken();
    const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch('/api/config/export', { headers });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'config.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      {/* Persisted config.json inspector */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Persistent config.json</h2>
            <p className="mt-1 text-xs font-mono text-slate-600 break-all">
              {status.storage.configPath}
              <span className="mx-2 text-slate-400" aria-hidden="true">·</span>
              <span className="font-sans tabular-nums">
                {formatBytes(status.storage.configFileSizeBytes)}
              </span>
              <span className="mx-2 text-slate-400" aria-hidden="true">·</span>
              <span className="font-sans">
                {status.storage.backupExists ? 'Atomic backup active' : 'No backup yet'}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void copyText('config-json', configPreview)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              {copiedId === 'config-json' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  Copy JSON
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void downloadConfigJson()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download Backup
            </button>
          </div>
        </div>

        <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto max-h-72">
          {configPreview}
        </pre>
      </section>

      {/* Self-hosted 24/7 Deployment Files */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-5 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">
            RAMYAM Cloud 24/7 Deployment Files
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            These files are already included in the repository root. Mount <span className="font-mono text-xs text-slate-800">DATA_DIR</span> on a persistent volume so your saved games and schedule survive every update, container rebuild, and reboot.
          </p>
        </div>

        {files.length > 0 && (
          <>
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-md">
                {files.map((file) => (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => setActiveFileId(file.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      activeFile?.id === file.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {file.filename}
                  </button>
                ))}
              </div>

              {activeFile && (
                <button
                  type="button"
                  onClick={() => void copyText(activeFile.id, activeFile.content)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedId === activeFile.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      Copy File
                    </>
                  )}
                </button>
              )}
            </div>

            {activeFile && (
              <div>
                <div className="px-5 py-3 border-b border-slate-100 text-xs text-slate-600">
                  <span className="font-semibold text-slate-900">{activeFile.title}</span>
                  <span className="mx-2 text-slate-400" aria-hidden="true">·</span>
                  <span>{activeFile.description}</span>
                </div>
                <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto">
                  {activeFile.content}
                </pre>
              </div>
            )}
          </>
        )}
      </section>

      {/* Quick Start Commands */}
      <section className="bg-white border border-slate-200 rounded-lg p-6">
        <h3 className="text-sm font-semibold text-slate-900">Quick Launch Commands</h3>
        <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
            <div className="text-xs font-semibold text-slate-900">Docker Compose (Recommended)</div>
            <pre className="mt-2 font-mono text-xs text-slate-700 whitespace-pre-wrap">
{`docker compose up -d --build
docker compose logs -f`}
            </pre>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
            <div className="text-xs font-semibold text-slate-900">PM2 Process Manager</div>
            <pre className="mt-2 font-mono text-xs text-slate-700 whitespace-pre-wrap">
{`npm run build
npx pm2 start ecosystem.config.cjs
npx pm2 save && npx pm2 startup`}
            </pre>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-md">
            <div className="text-xs font-semibold text-slate-900">systemd Service</div>
            <pre className="mt-2 font-mono text-xs text-slate-700 whitespace-pre-wrap">
{`sudo cp ramyam-gaming.service /etc/systemd/system/
sudo systemctl enable --now ramyam-gaming`}
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
}
