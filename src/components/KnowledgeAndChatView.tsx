import { useCallback, useEffect, useState } from 'react';
import { BookOpen, MessageSquare, Search, Send } from 'lucide-react';
import type { KnowledgeBaseEntry, KnowledgeMatch, NaturalLanguageAnswer } from '../types';

const QUICK_QUESTIONS = [
  'Why did payment failures increase?',
  'Which service caused the incident?',
  'What happened before the database failure?',
  'Were there recent deployments?',
  'Have we experienced this incident before?',
  'What recovery action is recommended?',
  'Has the incident been resolved?',
];

export function KnowledgeAndChatView() {
  const [question, setQuestion] = useState('');
  const [useGemini, setUseGemini] = useState(false);
  const [asking, setAsking] = useState(false);
  const [qaHistory, setQaHistory] = useState<NaturalLanguageAnswer[]>([]);

  const [kbQuery, setKbQuery] = useState('');
  const [entries, setEntries] = useState<KnowledgeBaseEntry[]>([]);
  const [matches, setMatches] = useState<KnowledgeMatch[]>([]);

  const loadKnowledge = useCallback(async (q = '') => {
    const res = await fetch(`/api/v1/advanced/knowledge?q=${encodeURIComponent(q)}`);
    if (res.ok) {
      const json = (await res.json()) as { entries: KnowledgeBaseEntry[]; matches: KnowledgeMatch[] };
      setEntries(json.entries);
      setMatches(json.matches);
    }
  }, []);

  useEffect(() => {
    void loadKnowledge('');
  }, [loadKnowledge]);

  const askQuestion = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed) return;
    setAsking(true);
    try {
      const res = await fetch('/api/v1/investigate/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: trimmed, useGemini }),
      });
      if (res.ok) {
        const answer = (await res.json()) as NaturalLanguageAnswer;
        setQaHistory((prev) => [answer, ...prev.slice(0, 9)]);
        setQuestion('');
      }
    } finally {
      setAsking(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="pb-5 border-b border-[#e5e2da]">
        <p className="text-xs font-medium text-[#2557a7]">
          Natural language investigator · Self-learning incident memory
        </p>
        <h1 className="text-3xl font-medium text-stone-900 mt-1">
          Knowledge base & Q&amp;A
        </h1>
        <p className="text-sm text-stone-600 mt-1">
          Ask grounded questions backed by live telemetry, deployments, traces, and resolved incidents. Resolved recovery reports are indexed automatically for similarity retrieval.
        </p>
      </div>

      {/* Natural Language Investigation */}
      <section className="card-paper border border-[#e5e2da] rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <MessageSquare className="w-4 h-4 text-[#2557a7]" />
            Natural language incident investigation
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
            <input
              type="checkbox"
              checked={useGemini}
              onChange={(e) => setUseGemini(e.target.checked)}
              className="rounded border-[#d9d5cc] bg-[#faf9f6]"
            />
            Use Gemini synthesis (falls back to deterministic if unconfigured)
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          {QUICK_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => void askQuestion(q)}
              disabled={asking}
              className="px-2.5 py-1.5 text-xs text-stone-700 hover:text-stone-900 bg-[#faf9f6] hover:bg-stone-100 border border-[#d9d5cc] rounded-md transition-colors cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void askQuestion(question);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask a question grounded in SentinelAI telemetry..."
            className="flex-1 bg-[#faf9f6] border border-[#d9d5cc] rounded-lg px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-500"
          />
          <button
            type="submit"
            disabled={asking || !question.trim()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            {asking ? 'Querying...' : 'Ask'}
          </button>
        </form>

        <div className="space-y-3 pt-2">
          {qaHistory.length === 0 ? (
            <p className="text-xs text-stone-500">Click a suggested prompt above or type a question to query live incident records.</p>
          ) : (
            qaHistory.map((item, idx) => (
              <div key={`${item.answeredAt}-${idx}`} className="bg-[#faf9f6] border border-[#e5e2da] rounded-lg p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-stone-800">{item.question}</span>
                  <span className="font-mono text-[#2557a7]">
                    {item.mode === 'gemini' ? `gemini (${item.model})` : 'deterministic'}
                  </span>
                </div>
                <p className="text-sm text-stone-700 leading-relaxed">{item.answer}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-stone-500 pt-1">
                  <span>
                    Evidence refs: {item.evidenceReferences.length > 0 ? item.evidenceReferences.join(', ') : 'none cited'}
                  </span>
                  <span>{item.groundingNote}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Self-Learning Knowledge Base */}
      <section className="card-paper border border-[#e5e2da] rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <BookOpen className="w-4 h-4 text-emerald-700" />
            Self-learning incident knowledge base ({entries.length} stored)
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadKnowledge(kbQuery);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={kbQuery}
              onChange={(e) => setKbQuery(e.target.value)}
              placeholder="Search similar incidents..."
              className="bg-[#faf9f6] border border-[#d9d5cc] rounded-lg px-3 py-1.5 text-xs text-stone-800"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-800 bg-stone-100 hover:bg-stone-100 border border-[#d9d5cc] rounded-lg cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              Search
            </button>
          </form>
        </div>

        <p className="text-xs text-stone-600">
          Live similarity index mirrors the PostgreSQL + Qdrant Python schema (`knowledge_base/store.py`). Approve and verify an incident in the Recovery tab to store it automatically.
        </p>

        {kbQuery.trim() && matches.length > 0 && (
          <div className="space-y-2 border-t border-[#e5e2da] pt-3">
            <p className="text-xs font-medium text-[#2557a7]">Similarity search matches</p>
            {matches.map((m) => (
              <div key={m.entry.kbId} className="bg-[#faf9f6] border border-stone-300 rounded-lg p-4 space-y-1.5 text-xs">
                <div className="flex justify-between font-mono">
                  <span className="text-stone-900 font-semibold">{m.entry.title}</span>
                  <span className="text-[#2557a7]">Similarity {(m.similarityScore * 100).toFixed(0)}%</span>
                </div>
                <p className="text-stone-600">Shared terms: {m.sharedTerms.join(', ')}</p>
                <p className="text-stone-700">Prior recovery: {m.entry.recoveryAction}</p>
                <p className="text-amber-800">{m.comparisonNote}</p>
              </div>
            ))}
          </div>
        )}

        <div className="divide-y divide-[#efece5]">
          {entries.length === 0 ? (
            <p className="text-xs text-stone-500 py-6 text-center">
              No resolved incidents archived yet. Inject a fault in Chaos Engineering, propose &amp; approve recovery, and the verified report will appear here automatically.
            </p>
          ) : (
            entries.map((entry) => (
              <div key={entry.kbId} className="py-4 space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-stone-900">{entry.title}</span>
                  <span className="font-mono text-emerald-700">
                    {entry.kbId} · {entry.verificationVerdict}
                  </span>
                </div>
                <p className="text-stone-600">
                  Services: <span className="font-mono text-stone-800">{entry.affectedServices.join(', ')}</span> · Root cause: <span className="font-mono text-stone-800">{entry.rootCause}</span>
                </p>
                <p className="text-stone-700">Recovery: {entry.recoveryAction}</p>
                <ul className="text-stone-600 space-y-0.5 pt-1">
                  {entry.preventionRecommendations.map((rec, i) => (
                    <li key={i}>• Prevention: {rec}</li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
