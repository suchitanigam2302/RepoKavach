import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  HelpCircle, BookOpen, ChevronDown, ChevronRight, MessageCircle,
  Rocket, ShieldCheck, ExternalLink,
} from 'lucide-react';
import { PageHeader, EmptyState, Tabs } from '@/components/common/ui';
import { SearchInput } from '@/components/common/controls';
import { helpArticles, faqs } from '@/data/help';

const categoryLinks: Record<string, string> = {
  'Getting Started': '/repositories',
  Scanning: '/new-scan',
  Policies: '/policies',
  Reports: '/reports',
  Integrations: '/integrations',
};

export default function Help() {
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState('guides');
  const [openArticle, setOpenArticle] = useState<string | null>(helpArticles[0]?.id ?? null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const categories = useMemo(
    () => Array.from(new Set(helpArticles.map((a) => a.category))),
    []
  );

  const filteredArticles = useMemo(() => {
    const q = query.toLowerCase();
    return helpArticles.filter(
      (a) => !q || `${a.title} ${a.summary} ${a.body.join(' ')}`.toLowerCase().includes(q)
    );
  }, [query]);

  const filteredFaqs = useMemo(() => {
    const q = query.toLowerCase();
    return faqs.map((f, i) => ({ ...f, index: i })).filter((f) => !q || `${f.q} ${f.a}`.toLowerCase().includes(q));
  }, [query]);

  return (
    <div className="max-w-4xl">
      <PageHeader
        breadcrumb={['Dashboard', 'Help & Documentation']}
        title="Help & Documentation"
        subtitle="Guides, FAQs and platform usage instructions for RepoKavach."
      />

      <div className="glass-panel p-5 mb-6 flex flex-col sm:flex-row items-start sm:items-center gap-4">
        <div className="w-11 h-11 rounded-lg bg-blue-500/10 border border-blue-500/25 flex items-center justify-center shrink-0">
          <Rocket className="w-5 h-5 text-blue-400" />
        </div>
        <div className="flex-1">
          <h3 className="text-sm font-semibold text-white">New to RepoKavach?</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Start by connecting a repository, run your first scan, then enforce a policy — the guides below walk through each step.
          </p>
        </div>
        <Link to="/new-scan" className="btn-primary !py-2 text-xs shrink-0">Run first scan</Link>
      </div>

      <div className="glass-panel overflow-hidden mb-6">
        <div className="px-5 pt-1">
          <Tabs
            tabs={[
              { id: 'guides', label: 'Guides', count: helpArticles.length },
              { id: 'faq', label: 'FAQs', count: faqs.length },
            ]}
            active={activeTab}
            onChange={setActiveTab}
          />
        </div>
        <div className="px-5 py-4 border-b border-white/[0.06]">
          <SearchInput value={query} onChange={setQuery} placeholder="Search help articles and FAQs..." className="sm:max-w-sm" />
        </div>

        {activeTab === 'guides' && (
          filteredArticles.length === 0 ? (
            <EmptyState icon={BookOpen} title="No guides match your search" description="Try a different keyword, such as “scan” or “policy”." />
          ) : (
            <div className="divide-y divide-white/[0.04]">
              {categories.map((cat) => {
                const inCat = filteredArticles.filter((a) => a.category === cat);
                if (inCat.length === 0) return null;
                return (
                  <div key={cat} className="px-5 py-4">
                    <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-2">{cat}</p>
                    <div className="space-y-2">
                      {inCat.map((a) => {
                        const open = openArticle === a.id;
                        return (
                          <div key={a.id} className="rounded-lg border border-white/[0.05] bg-white/[0.02] overflow-hidden">
                            <button
                              onClick={() => setOpenArticle(open ? null : a.id)}
                              className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-white/[0.02] transition-colors"
                            >
                              <BookOpen className="w-4 h-4 text-blue-400 shrink-0" />
                              <span className="flex-1 min-w-0">
                                <span className="block text-sm font-medium text-white">{a.title}</span>
                                <span className="block text-xs text-slate-500 mt-0.5">{a.summary}</span>
                              </span>
                              {open ? <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" /> : <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />}
                            </button>
                            {open && (
                              <div className="px-4 pb-4 pt-1 space-y-3 border-t border-white/[0.04]">
                                {a.body.map((para, i) => (
                                  <p key={i} className="text-sm text-slate-300 leading-relaxed">{para}</p>
                                ))}
                                {categoryLinks[a.category] && (
                                  <Link
                                    to={categoryLinks[a.category]}
                                    className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 hover:text-blue-300"
                                  >
                                    Open the related page <ChevronRight className="w-3 h-3" />
                                  </Link>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        )}

        {activeTab === 'faq' && (
          filteredFaqs.length === 0 ? (
            <EmptyState icon={HelpCircle} title="No FAQs match your search" description="Try a different keyword or browse all questions." />
          ) : (
            <div className="px-5 py-4 space-y-2">
              {filteredFaqs.map((f) => {
                const open = openFaq === f.index;
                return (
                  <div key={f.index} className="rounded-lg border border-white/[0.05] bg-white/[0.02] overflow-hidden">
                    <button
                      onClick={() => setOpenFaq(open ? null : f.index)}
                      className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-white/[0.02] transition-colors"
                    >
                      <HelpCircle className="w-4 h-4 text-yellow-400 shrink-0" />
                      <span className="flex-1 text-sm font-medium text-white">{f.q}</span>
                      <ChevronDown className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
                    </button>
                    {open && (
                      <p className="px-4 pb-4 pt-1 text-sm text-slate-300 leading-relaxed border-t border-white/[0.04] pt-3">{f.a}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )
        )}
      </div>

      <div className="glass-panel p-6">
        <div className="flex items-start gap-4">
          <div className="w-11 h-11 rounded-lg bg-violet-500/10 border border-violet-500/25 flex items-center justify-center shrink-0">
            <MessageCircle className="w-5 h-5 text-violet-300" />
          </div>
          <div className="flex-1">
            <h3 className="text-sm font-semibold text-white">Still need help?</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-lg">
              Reach the security team through your connected Slack channel, or review the platform's security
              posture tools directly in the workspace.
            </p>
            <div className="flex flex-wrap gap-3 mt-4">
              <Link to="/integrations" className="btn-secondary !py-2 text-xs">
                <MessageCircle className="w-3.5 h-3.5" /> Notification settings
              </Link>
              <a href="https://docs.github.com" target="_blank" rel="noreferrer" className="btn-secondary !py-2 text-xs">
                <ExternalLink className="w-3.5 h-3.5" /> GitHub App docs
              </a>
              <Link to="/policies" className="btn-secondary !py-2 text-xs">
                <ShieldCheck className="w-3.5 h-3.5" /> Policy reference
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
