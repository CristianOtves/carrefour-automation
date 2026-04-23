import {useMemo, useState} from 'react';
import {performanceIssues, performanceSummary} from '../data/reportData';
import {AlertTriangle, ChevronDown} from 'lucide-react';

type PerformanceIssue = {
    endpoint: string;
    environment: string;
    date: string;
    totalCalls: number;
    avgMs: number;
    p95Ms: number;
    maxMs: number;
    thresholdMs: number;
    exceedCount: number;
    exceedRate: number;
};

type IssueGroup = {
    key: string;
    environment: string;
    date: string;
    issues: PerformanceIssue[];
};

function groupIssues(items: PerformanceIssue[]): IssueGroup[] {
    const groups = new Map<string, IssueGroup>();

    items.forEach((item) => {
        const env = String(item.environment || 'unknown').toUpperCase();
        const date = String(item.date || '');
        const key = `${env}||${date}`;

        if (!groups.has(key)) {
            groups.set(key, {
                key,
                environment: env,
                date,
                issues: [],
            });
        }

        groups.get(key)!.issues.push(item);
    });

    return [...groups.values()]
        .map((group) => ({
            ...group,
            issues: [...group.issues].sort((a, b) => b.p95Ms - a.p95Ms),
        }))
        .sort((a, b) => {
            if (a.environment !== b.environment) {
                return a.environment.localeCompare(b.environment);
            }
            return b.date.localeCompare(a.date);
        });
}

function formatRate(rate: number) {
    return `${(Number(rate || 0) * 100).toFixed(1)}%`;
}

function formatEnvironment(env: string) {
    return `ENV: ${String(env || 'UNKNOWN').toUpperCase()}`;
}

export function PerformanceIssuesSection() {
  const issues = (performanceIssues as PerformanceIssue[]) || [];
  const [isOpen, setIsOpen] = useState(true);

    const groupedIssues = useMemo(() => groupIssues(issues), [issues]);
    const problematicCount = Number(
        (performanceSummary as {problematicEndpoints?: number})?.problematicEndpoints || issues.length,
    );

    return (
        <section className='scroll-mt-8'>
            <div className='flex items-center justify-between mb-4'>
                <div>
                    <h2 className='text-lg font-semibold text-gray-900'>Performance Issues</h2>
                    <p className='text-sm text-gray-400 mt-0.5'>
                        Endpoints that exceed p95 threshold or error-rate limits
                    </p>
                </div>
                <span className='flex items-center gap-1.5 text-amber-600 bg-amber-50 border border-amber-100 text-sm font-semibold px-3 py-1.5 rounded-full'>
                    <AlertTriangle size={14} />
                    {problematicCount} problematic
                </span>
            </div>

            <div className='bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden'>
                <button
                    onClick={() => setIsOpen((prev) => !prev)}
                    className='w-full flex items-center justify-between px-5 py-4 text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors'
                >
                    <span>{isOpen ? 'Hide problematic endpoints' : 'Click to expand problematic endpoints'}</span>
                    <ChevronDown
                        size={16}
                        className={`transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`}
                    />
                </button>

        {isOpen && (
          <div className="border-t border-gray-100 p-5">
            <div className="flex gap-6">
              {/* Left: Endpoints */}
              <div className="flex-1">
                {groupedIssues.length === 0 ? (
                  <p className="text-sm text-gray-500">No problematic endpoints found.</p>
                ) : (
                  <div className="flex flex-col gap-4">
                    {groupedIssues.map((group) => (
                      <div key={group.key}>
                        <div className="flex items-center gap-2 mb-2">
                          <span className="text-[11px] font-semibold uppercase tracking-widest text-indigo-600 bg-indigo-50 border border-indigo-100 px-2.5 py-1 rounded-full">
                            {formatEnvironment(group.environment)}
                          </span>
                          <span className="text-[11px] font-medium text-gray-500 bg-gray-100 border border-gray-200 px-2.5 py-1 rounded-full">
                            {group.date}
                          </span>
                        </div>
                        <div className="flex flex-col gap-2">
                          {group.issues.map((item) => (
                            <div key={`${group.key}-${item.endpoint}`} className="rounded-xl bg-white border border-rose-100 p-4 shadow-sm">
                              <p className="text-sm font-semibold text-gray-900">{item.endpoint}</p>
                              <div className="mt-2 flex flex-wrap gap-2">
                                <span className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-100 px-2 py-1 rounded-md">
                                  p95: {item.p95Ms}ms
                                </span>
                                <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-100 px-2 py-1 rounded-md">
                                  threshold: {item.thresholdMs}ms
                                </span>
                                <span className="text-xs font-medium text-violet-700 bg-violet-50 border border-violet-100 px-2 py-1 rounded-md">
                                  exceed rate: {formatRate(item.exceedRate)}
                                </span>
                                <span className="text-xs font-medium text-sky-700 bg-sky-50 border border-sky-100 px-2 py-1 rounded-md">
                                  total calls: {item.totalCalls}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Right: Legend */}
              <div className="w-64 flex-shrink-0">
                <div className="sticky top-5 rounded-lg bg-gray-50 border border-gray-200 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-widest text-gray-700 mb-3">Legend</h3>
                  <div className="flex flex-col gap-4">
                    <div className="flex items-start gap-1">
                      <span className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-100 px-1.5 py-1 rounded flex-shrink-0">p95</span>
                      <span className="text-[10px] text-gray-600 flex-1">Time under which 95% of requests finish</span>
                    </div>
                    <div className="flex items-start gap-1">
                      <span className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-100 px-1.5 py-1 rounded flex-shrink-0">Threshold</span>
                      <span className="text-[10px] text-gray-600 flex-1">Maximum acceptable response time</span>
                    </div>
                    <div className="flex items-start gap-1">
                      <span className="text-xs font-semibold text-violet-700 bg-violet-50 border border-violet-100 px-1.5 py-1 rounded flex-shrink-0">Exceed Rate</span>
                      <span className="text-[10px] text-gray-600 flex-1">% of requests exceeding threshold</span>
                    </div>
                    <div className="flex items-start gap-1">
                      <span className="text-xs font-semibold text-sky-700 bg-sky-50 border border-sky-100 px-1.5 py-1 rounded flex-shrink-0">Total Calls</span>
                      <span className="text-[10px] text-gray-600 flex-1">Total number of requests to the endpoint</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
