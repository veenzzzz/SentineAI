import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Download, FileText, Search } from 'lucide-react';
import type { RepoCategory, RepoFileContent, RepoTreeResponse } from '../types';

interface RepoExplorerViewProps {
  repoTree: RepoTreeResponse | null;
  selectedPath: string | null;
  onSelectPath: (path: string) => void;
  onDownloadZip: () => void;
  isDownloading: boolean;
}

const FILTER_OPTIONS: Array<{ value: 'all' | RepoCategory; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'backend', label: 'Backend' },
  { value: 'tests', label: 'Tests' },
  { value: 'config', label: 'Config' },
  { value: 'docker', label: 'Docker' },
  { value: 'docs', label: 'Docs' },
  { value: 'roadmap', label: 'Modules' },
];

export function RepoExplorerView({
  repoTree,
  selectedPath,
  onSelectPath,
  onDownloadZip,
  isDownloading,
}: RepoExplorerViewProps) {
  const [filter, setFilter] = useState<'all' | RepoCategory>('all');
  const [query, setQuery] = useState('');
  const [fileContent, setFileContent] = useState<RepoFileContent | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const filteredFiles = useMemo(() => {
    if (!repoTree) return [];
    const normalizedQuery = query.trim().toLowerCase();
    return repoTree.files.filter((file) => {
      if (filter !== 'all' && file.category !== filter) return false;
      if (normalizedQuery && !file.path.toLowerCase().includes(normalizedQuery)) return false;
      return true;
    });
  }, [repoTree, filter, query]);

  const activePath = selectedPath ?? filteredFiles[0]?.path ?? repoTree?.files[0]?.path ?? null;

  useEffect(() => {
    if (!activePath) return;
    let cancelled = false;
    setLoadingFile(true);
    setErrorMsg(null);

    fetch(`/api/v1/repo/file?path=${encodeURIComponent(activePath)}`)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Unable to read file (${res.status})`);
        }
        return (await res.json()) as RepoFileContent;
      })
      .then((data) => {
        if (!cancelled) {
          setFileContent(data);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Failed to load file');
          setFileContent(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingFile(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activePath]);

  const handleCopy = async () => {
    if (!fileContent) return;
    try {
      await navigator.clipboard.writeText(fileContent.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const lines = fileContent ? fileContent.content.split('\n') : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5 border-b border-[#e5e2da]">
        <div>
          <h1 className="text-3xl font-medium text-stone-900">Repository explorer</h1>
          <p className="text-sm text-stone-600 mt-1">
            Live read-only view of <span className="font-mono text-stone-700">sentinel-ai/</span> files on disk
            {repoTree ? ` · ${repoTree.totalFiles} files · ${(repoTree.totalBytes / 1024).toFixed(1)} KB` : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={onDownloadZip}
          disabled={isDownloading}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          {isDownloading ? 'Packing archive...' : 'Download Repo ZIP'}
        </button>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 card-paper border border-[#e5e2da] rounded-lg">
          {FILTER_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setFilter(option.value)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === option.value
                  ? 'bg-stone-900 text-white'
                  : 'text-stone-600 hover:text-stone-800 hover:bg-white'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-stone-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter file paths..."
            className="w-full pl-9 pr-3 py-2 text-sm card-paper border border-[#e5e2da] rounded-lg text-stone-800 placeholder:text-stone-500 focus:outline-none focus:border-blue-500 transition-colors"
          />
        </div>
      </div>

      {/* File List + Code Viewer Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 border border-[#e5e2da] rounded-xl card-paper overflow-hidden min-h-[540px]">
        <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-[#e5e2da] overflow-y-auto max-h-[580px]">
          <div className="px-4 py-3 border-b border-[#e5e2da] text-xs font-medium text-stone-600 flex items-center justify-between">
            <span>Files</span>
            <span className="font-mono tabular-nums">{filteredFiles.length}</span>
          </div>

          {filteredFiles.length === 0 ? (
            <div className="p-6 text-center text-xs text-stone-500">
              No files match the current filter.
            </div>
          ) : (
            <ul className="divide-y divide-[#efece5]">
              {filteredFiles.map((file) => {
                const isActive = file.path === activePath;
                return (
                  <li key={file.path}>
                    <button
                      type="button"
                      onClick={() => onSelectPath(file.path)}
                      className={`w-full px-4 py-2.5 text-left transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                        isActive
                          ? 'bg-stone-900 text-white'
                          : 'text-stone-700 hover:bg-white'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <FileText className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-stone-200' : 'text-stone-400'}`} />
                        <span className="text-xs font-mono truncate">{file.path}</span>
                      </div>
                      <span className={`text-[11px] font-mono tabular-nums shrink-0 ${isActive ? 'text-stone-300' : 'text-stone-500'}`}>
                        {file.lineCount}L
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>

        <section className="lg:col-span-8 flex flex-col min-w-0 bg-[#faf9f6]">
          <div className="px-4 py-3 border-b border-[#e5e2da] flex items-center justify-between gap-4 card-paper">
            <div className="min-w-0">
              <p className="text-xs font-mono text-stone-900 truncate">
                {fileContent ? `sentinel-ai/${fileContent.path}` : activePath ?? 'Select a file'}
              </p>
              {fileContent && (
                <p className="text-[11px] text-stone-500 font-mono tabular-nums mt-0.5">
                  {fileContent.lineCount} lines · {fileContent.sizeBytes.toLocaleString()} bytes
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={handleCopy}
              disabled={!fileContent}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 hover:text-stone-900 bg-white hover:bg-stone-100 border border-[#d9d5cc] rounded-md disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy file'}
            </button>
          </div>

          <div className="flex-1 overflow-auto max-h-[520px] p-4">
            {loadingFile ? (
              <div className="space-y-2 animate-pulse">
                {Array.from({ length: 12 }).map((_, i) => (
                  <div key={i} className="h-4 bg-white rounded w-3/4" />
                ))}
              </div>
            ) : errorMsg ? (
              <p className="text-sm text-rose-700">{errorMsg}</p>
            ) : fileContent ? (
              <pre className="text-xs leading-6 font-mono text-stone-800 min-w-max">
                {lines.map((line, index) => (
                  <div key={index} className="flex">
                    <span className="select-none w-10 pr-4 text-right text-stone-400 tabular-nums shrink-0">
                      {index + 1}
                    </span>
                    <span className="whitespace-pre">{line || ' '}</span>
                  </div>
                ))}
              </pre>
            ) : (
              <p className="text-sm text-stone-500">Select a file from the left to inspect its contents.</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
