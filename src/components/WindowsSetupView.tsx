import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { WINDOWS_SETUP_STEPS } from '../data/phase1Data';

interface WindowsSetupViewProps {
  onDownloadZip: () => void;
  isDownloading: boolean;
}

export function WindowsSetupView({ onDownloadZip, isDownloading }: WindowsSetupViewProps) {
  const [copiedStep, setCopiedStep] = useState<string | null>(null);

  const handleCopy = async (step: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedStep(step);
      setTimeout(() => setCopiedStep(null), 1800);
    } catch {
      setCopiedStep(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5 border-b border-[#e5e2da]">
        <div>
          <h1 className="text-3xl font-medium text-stone-900">Windows PowerShell setup</h1>
          <p className="text-sm text-stone-600 mt-1">
            Exact commands for VS Code on Windows with Python 3.12, <span className="font-mono text-stone-700">uv</span>, and Docker Desktop.
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadZip}
          disabled={isDownloading}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          {isDownloading ? 'Packing archive...' : 'Download SentinelAI ZIP'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4">
        {WINDOWS_SETUP_STEPS.map((item) => {
          const isCopied = copiedStep === item.step;
          return (
            <div
              key={item.step}
              className="card-paper border border-[#e5e2da] rounded-xl p-5 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-stone-900">
                    {item.step}. {item.title}
                  </h2>
                  <p className="text-sm text-stone-600">{item.description}</p>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopy(item.step, item.command)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 hover:text-stone-900 bg-white hover:bg-stone-100 border border-[#d9d5cc] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                  {isCopied ? 'Copied' : 'Copy command'}
                </button>
              </div>

              <pre className="p-4 rounded-lg bg-[#f5f3ed] border border-[#e5e2da] text-xs leading-6 font-mono text-stone-800 overflow-x-auto">
                {item.command}
              </pre>

              {item.note && (
                <p className="text-xs text-stone-500 leading-relaxed">{item.note}</p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
