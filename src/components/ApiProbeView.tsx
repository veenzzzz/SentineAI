import { useState } from 'react';
import { Play } from 'lucide-react';
import type { ProbeHistoryEntry } from '../types';

interface ApiProbeViewProps {
  onRecordProbe: (entry: ProbeHistoryEntry) => void;
  probeHistory: ProbeHistoryEntry[];
}

interface ProbeResponseState {
  endpoint: string;
  method: 'GET' | 'POST';
  statusCode: number;
  latencyMs: number;
  requestId: string;
  body: unknown;
  ok: boolean;
}

export function ApiProbeView({ onRecordProbe, probeHistory }: ApiProbeViewProps) {
  const [prompt, setPrompt] = useState('Reply with exactly: SENTINEL_OK');
  const [loadingEndpoint, setLoadingEndpoint] = useState<string | null>(null);
  const [result, setResult] = useState<ProbeResponseState | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);

  const runRequest = async (endpoint: string, method: 'GET' | 'POST', payload?: Record<string, unknown>) => {
    setLoadingEndpoint(endpoint);
    setNetworkError(null);
    const started = performance.now();

    try {
      const response = await fetch(endpoint, {
        method,
        headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
        body: method === 'POST' ? JSON.stringify(payload ?? {}) : undefined,
      });
      const latencyMs = Number((performance.now() - started).toFixed(1));
      const requestId = response.headers.get('X-Request-ID') ?? 'none';
      const body: unknown = await response.json();

      setResult({
        endpoint,
        method,
        statusCode: response.status,
        latencyMs,
        requestId,
        body,
        ok: response.ok,
      });

      onRecordProbe({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        endpoint,
        method,
        statusCode: response.status,
        latencyMs,
        ok: response.ok,
        timestamp: new Date().toLocaleTimeString(),
      });
    } catch (err: unknown) {
      setNetworkError(err instanceof Error ? err.message : 'Network request failed');
      setResult(null);
    } finally {
      setLoadingEndpoint(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="pb-5 border-b border-[#e5e2da]">
        <h1 className="text-3xl font-medium text-stone-900">API & Gemini probe</h1>
        <p className="text-sm text-stone-600 mt-1">
          Invoke the live server-side Phase 1 routes and inspect exact status codes, correlation IDs, and JSON responses. No responses are mocked or faked.
        </p>
      </div>

      {/* Endpoint Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="card-paper border border-[#e5e2da] rounded-xl p-5 flex flex-col justify-between gap-4">
          <div>
            <p className="text-xs font-mono text-emerald-700">GET · Liveness</p>
            <p className="text-sm font-mono font-medium text-stone-900 mt-1">/api/v1/health</p>
            <p className="text-xs text-stone-600 mt-2">
              Confirms server availability, runtime environment, Phase 1 version, and uptime seconds.
            </p>
          </div>
          <button
            type="button"
            onClick={() => runRequest('/api/v1/health', 'GET')}
            disabled={loadingEndpoint !== null}
            className="inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-stone-900 bg-stone-100 hover:bg-stone-100 border border-[#d9d5cc] rounded-lg disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Play className="w-3 h-3" />
            {loadingEndpoint === '/api/v1/health' ? 'Sending...' : 'Send request'}
          </button>
        </div>

        <div className="card-paper border border-[#e5e2da] rounded-xl p-5 flex flex-col justify-between gap-4">
          <div>
            <p className="text-xs font-mono text-[#2557a7]">GET · Configuration</p>
            <p className="text-sm font-mono font-medium text-stone-900 mt-1">/api/v1/system/info</p>
            <p className="text-xs text-stone-600 mt-2">
              Returns sanitized runtime settings, repository module counts, and Gemini configuration flag.
            </p>
          </div>
          <button
            type="button"
            onClick={() => runRequest('/api/v1/system/info', 'GET')}
            disabled={loadingEndpoint !== null}
            className="inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-stone-900 bg-stone-100 hover:bg-stone-100 border border-[#d9d5cc] rounded-lg disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Play className="w-3 h-3" />
            {loadingEndpoint === '/api/v1/system/info' ? 'Sending...' : 'Send request'}
          </button>
        </div>

        <div className="card-paper border border-[#e5e2da] rounded-xl p-5 flex flex-col justify-between gap-4">
          <div>
            <p className="text-xs font-mono text-amber-700">POST · Live LLM check</p>
            <p className="text-sm font-mono font-medium text-stone-900 mt-1">/api/v1/health/gemini</p>
            <p className="text-xs text-stone-600 mt-2">
              Executes a server-side Gemini Interactions API request. Returns 503 if unconfigured.
            </p>
          </div>
          <button
            type="button"
            onClick={() => runRequest('/api/v1/health/gemini', 'POST', { prompt })}
            disabled={loadingEndpoint !== null}
            className="inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-lg disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Play className="w-3 h-3" />
            {loadingEndpoint === '/api/v1/health/gemini' ? 'Probing...' : 'Run Gemini probe'}
          </button>
        </div>
      </div>

      {/* Gemini Prompt Payload */}
      <div className="card-paper border border-[#e5e2da] rounded-xl p-5 space-y-2">
        <label htmlFor="gemini-probe-prompt" className="block text-xs font-medium text-stone-700">
          Diagnostic prompt for POST /api/v1/health/gemini
        </label>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            id="gemini-probe-prompt"
            type="text"
            value={prompt}
            maxLength={500}
            onChange={(e) => setPrompt(e.target.value)}
            className="flex-1 px-3 py-2 text-sm font-mono bg-[#f5f3ed] border border-[#e5e2da] rounded-lg text-stone-800 focus:outline-none focus:border-blue-500"
          />
          <button
            type="button"
            onClick={() => runRequest('/api/v1/health/gemini', 'POST', { prompt })}
            disabled={loadingEndpoint !== null}
            className="px-4 py-2 text-sm font-medium text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Execute probe
          </button>
        </div>
        <p className="text-xs text-stone-500">
          The server accesses <span className="font-mono">GEMINI_API_KEY</span> directly from its environment; keys are never returned or exposed in the browser.
        </p>
      </div>

      {/* Response Inspector */}
      <div className="card-paper border border-[#e5e2da] rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-[#e5e2da] flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium text-stone-800">Response payload</span>
          {result && (
            <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-stone-600">
              <span className={result.ok ? 'text-emerald-700' : 'text-rose-700'}>
                HTTP {result.statusCode}
              </span>
              <span aria-hidden="true">·</span>
              <span>{result.latencyMs} ms</span>
              <span aria-hidden="true">·</span>
              <span className="truncate max-w-[200px]">ID {result.requestId}</span>
            </div>
          )}
        </div>

        <div className="p-5 bg-[#faf9f6] min-h-[180px]">
          {networkError ? (
            <p className="text-sm font-mono text-rose-700">{networkError}</p>
          ) : result ? (
            <pre className="text-xs leading-6 font-mono text-stone-800 overflow-x-auto">
              {JSON.stringify(result.body, null, 2)}
            </pre>
          ) : (
            <p className="text-sm text-stone-500">
              Trigger any endpoint above to inspect its raw JSON output.
            </p>
          )}
        </div>
      </div>

      {/* Probe History Table */}
      <div className="card-paper border border-[#e5e2da] rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-[#e5e2da] text-xs font-medium text-stone-800">
          Session request log ({probeHistory.length})
        </div>
        {probeHistory.length === 0 ? (
          <p className="p-5 text-xs text-stone-500">No requests executed yet in this session.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#e5e2da] text-stone-600 bg-[#faf9f6]">
                  <th className="py-2.5 px-5">Time</th>
                  <th className="py-2.5 px-4">Method</th>
                  <th className="py-2.5 px-4">Endpoint</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-5 text-right">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efece5] font-mono tabular-nums">
                {[...probeHistory].reverse().map((row) => (
                  <tr key={row.id} className="hover:bg-white">
                    <td className="py-2.5 px-5 text-stone-600 whitespace-nowrap">{row.timestamp}</td>
                    <td className="py-2.5 px-4 text-stone-800 whitespace-nowrap">{row.method}</td>
                    <td className="py-2.5 px-4 text-stone-700 whitespace-nowrap">{row.endpoint}</td>
                    <td className={`py-2.5 px-4 whitespace-nowrap ${row.ok ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {row.statusCode} {row.ok ? 'OK' : 'Error'}
                    </td>
                    <td className="py-2.5 px-5 text-right text-stone-700 whitespace-nowrap">{row.latencyMs} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
