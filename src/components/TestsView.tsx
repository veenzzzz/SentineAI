import { useState } from 'react';
import { ArrowRight, Check, Copy, ShieldCheck } from 'lucide-react';
import { PYTEST_CATALOG } from '../data/phase1Data';
import type { NavSection, PyCompileResponse } from '../types';

interface TestsViewProps {
  pyVerify: PyCompileResponse | null;
  busyAction: string | null;
  onVerifyPython: () => void;
  onNavigate: (section: NavSection, filePath?: string) => void;
}

export function TestsView({ pyVerify, busyAction, onVerifyPython, onNavigate }: TestsViewProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);
  const pytestCommand = 'uv run pytest && uv run ruff check backend tests';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(pytestCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      setCopiedCmd(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5 border-b border-[#e5e2da]">
        <div>
          <h1 className="text-3xl font-medium text-stone-900">Automated test suite</h1>
          <p className="text-sm text-stone-600 mt-1">
            Live Python syntax checks execute directly in this server container; full <span className="font-mono text-stone-700">pytest</span> runtime execution runs locally via <span className="font-mono text-stone-700">uv</span>.
          </p>
        </div>

        <button
          type="button"
          onClick={onVerifyPython}
          disabled={busyAction !== null}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4" />
          {busyAction === 'pycheck' ? 'Running py_compile...' : 'Run Python syntax check'}
        </button>
      </div>

      {/* Honest Environment Notice */}
      <div className="card-paper border border-[#e5e2da] rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h2 className="text-sm font-semibold text-stone-900">Local test runner command</h2>
          <p className="text-xs text-stone-600 leading-relaxed">
            This hosted sandbox includes Python 3.11 for syntax verification, without <span className="font-mono">uv</span>, <span className="font-mono">pytest</span>, or Docker installed. Run the full suite locally in VS Code PowerShell to verify runtime assertions.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <code className="px-3 py-2 text-xs font-mono bg-[#f5f3ed] border border-[#e5e2da] rounded-lg text-stone-800 whitespace-nowrap">
            {pytestCommand}
          </code>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 hover:text-stone-900 bg-stone-100 hover:bg-stone-100 border border-[#d9d5cc] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedCmd ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      {/* Live py_compile Output */}
      <section className="card-paper border border-[#e5e2da] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#e5e2da] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">Server-side py_compile results</h2>
            <p className="text-xs text-stone-500 mt-0.5">
              {pyVerify
                ? `${pyVerify.pythonVersion} · ${pyVerify.passed} passed · ${pyVerify.failed} failed`
                : 'Click "Run Python syntax check" to compile all .py files in sentinel-ai/'}
            </p>
          </div>
          {pyVerify && (
            <span className="text-xs font-mono text-stone-600 tabular-nums">
              {new Date(pyVerify.checkedAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        {!pyVerify ? (
          <p className="p-5 text-xs text-stone-500">No syntax check has been executed in this session yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#e5e2da] text-stone-600 bg-[#faf9f6]">
                  <th className="py-2.5 px-5">Module path</th>
                  <th className="py-2.5 px-4">Result</th>
                  <th className="py-2.5 px-5 text-right">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efece5] font-mono">
                {pyVerify.results.map((item) => (
                  <tr key={item.path} className="hover:bg-white">
                    <td className="py-2.5 px-5 text-stone-800">{item.path}</td>
                    <td className={`py-2.5 px-4 ${item.status === 'passed' ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {item.status === 'passed' ? 'Passed' : `Failed: ${item.error ?? 'Syntax error'}`}
                    </td>
                    <td className="py-2.5 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => onNavigate('repository', item.path)}
                        className="inline-flex items-center gap-1 text-[#2557a7] hover:text-[#2557a7] font-sans cursor-pointer"
                      >
                        Inspect
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Pytest Catalog */}
      <section className="card-paper border border-[#e5e2da] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#e5e2da] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">Phase 1 pytest test catalog</h2>
            <p className="text-xs text-stone-500 mt-0.5">
              {PYTEST_CATALOG.length} isolated unit and endpoint tests — zero external network calls required.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#e5e2da] text-stone-600 bg-[#faf9f6]">
                <th className="py-2.5 px-5 whitespace-nowrap">Test file</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Test function</th>
                <th className="py-2.5 px-4 min-w-[260px]">Verification focus</th>
                <th className="py-2.5 px-5 text-right whitespace-nowrap">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#efece5]">
              {PYTEST_CATALOG.map((spec) => (
                <tr key={spec.name} className="hover:bg-white">
                  <td className="py-3 px-5 font-mono text-stone-600 whitespace-nowrap">{spec.file}</td>
                  <td className="py-3 px-4 font-mono text-stone-800 whitespace-nowrap">{spec.name}</td>
                  <td className="py-3 px-4 text-stone-600">{spec.focus}</td>
                  <td className="py-3 px-5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onNavigate('repository', spec.file)}
                      className="text-[#2557a7] hover:text-[#2557a7] font-medium cursor-pointer"
                    >
                      Open file
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
