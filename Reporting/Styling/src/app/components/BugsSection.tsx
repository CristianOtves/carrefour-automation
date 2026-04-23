import {useState} from 'react';
import {ChevronDown, ChevronUp} from 'lucide-react';
import {bugs, keyMetrics} from '../data/reportData';

type BugItem = {
    key: string;
    link?: string;
    summary: string;
    status: string;
    rootCause: string;
    createdAt?: string;
    statusChangedAt?: string;
    timeSpentText: string;
};

const BUGS_PREVIEW_COUNT = 6;

function formatTimeSinceOpen(bug: BugItem): string {
    const statusValue = String(bug.status || '').trim().toLowerCase();
    if (statusValue !== 'open') {
        return 'Closed';
    }

    const openSinceRaw = bug.statusChangedAt || bug.createdAt;
    if (!openSinceRaw) {
        return '--d --h --m';
    }

    const openSinceMs = new Date(openSinceRaw).getTime();
    if (!Number.isFinite(openSinceMs)) {
        return '--d --h --m';
    }

    const elapsedMs = Math.max(0, Date.now() - openSinceMs);
    const totalMinutes = Math.floor(elapsedMs / (1000 * 60));
    const days = Math.floor(totalMinutes / (60 * 24));
    const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
    const minutes = totalMinutes % 60;

    const dd = String(days).padStart(2, '0');
    const hh = String(hours).padStart(2, '0');
    const mm = String(minutes).padStart(2, '0');
    return `${dd}d ${hh}h ${mm}m`;
}

export function BugsSection() {
    const bugItems = bugs as BugItem[];
    const bugMetrics = keyMetrics.bugs;
    const [isExpanded, setIsExpanded] = useState(false);

    const displayedBugs = isExpanded ? bugItems : bugItems.slice(0, BUGS_PREVIEW_COUNT);
    const hasMoreBugs = bugItems.length > BUGS_PREVIEW_COUNT;

    return (
        <section>
            <div className='flex items-center justify-between mb-4'>
                <div className='flex-1'>
                    <div className='flex items-center gap-2'>
                        <h2 className='text-lg font-semibold text-gray-900'>Bugs</h2>
                        <button
                            onClick={() => setIsExpanded(!isExpanded)}
                            className='inline-flex items-center justify-center w-6 h-6 rounded hover:bg-gray-100 transition-colors'
                            title={isExpanded ? 'Collapse' : 'Expand'}
                        >
                            {isExpanded ? (
                                <ChevronUp className='w-4 h-4 text-gray-600' />
                            ) : (
                                <ChevronDown className='w-4 h-4 text-gray-600' />
                            )}
                        </button>
                    </div>
                    <p className='text-sm text-gray-400 mt-0.5'>
                        Linked bug and sub-defect issues for in-scope stories
                        {!isExpanded && hasMoreBugs && (
                            <span className='text-gray-500 ml-1'>
                                ({displayedBugs.length} of {bugItems.length} shown)
                            </span>
                        )}
                    </p>
                </div>
                <span className='text-xs font-semibold bg-rose-100 text-rose-700 px-3 py-1 rounded-full'>
                    {bugMetrics.open} open / {bugMetrics.closed} closed
                </span>
            </div>

            <div className='bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden'>
                <div className='hidden md:grid grid-cols-[110px_minmax(0,2fr)_120px_190px_120px_140px] gap-4 px-4 py-2 bg-gray-50 border-b border-gray-100 text-[11px] font-semibold uppercase tracking-widest text-gray-400 sticky top-0 z-10'>
                    <div>Jira Key</div>
                    <div>Summary</div>
                    <div>Status</div>
                    <div>Root Cause</div>
                    <div>Time Spent</div>
                    <div>Time Since Open (D/H/M)</div>
                </div>

                <div className={`${!isExpanded && hasMoreBugs ? 'max-h-96 overflow-y-auto' : ''} divide-y divide-gray-100`}>
                    {displayedBugs.map((bug) => (
                        <div
                            key={bug.key}
                            className='px-4 py-3 grid grid-cols-1 md:grid-cols-[110px_minmax(0,2fr)_120px_190px_120px_140px] gap-2 md:gap-3 items-start'
                        >
                            <div>
                                <div className='text-[11px] font-semibold uppercase tracking-widest text-gray-400 md:hidden'>Jira Key</div>
                                <a
                                    href={bug.link || '#'}
                                    target='_blank'
                                    rel='noreferrer'
                                    className='font-mono text-[12px] text-indigo-600 hover:text-indigo-700'
                                >
                                    {bug.key}
                                </a>
                            </div>
                            <div>
                                <div className='text-[11px] font-semibold uppercase tracking-widest text-gray-400 md:hidden'>Summary</div>
                                <p className='text-[12px] text-gray-800 leading-5 truncate' title={bug.summary}>
                                    {bug.summary}
                                </p>
                            </div>
                            <div>
                                <div className='text-[11px] font-semibold uppercase tracking-widest text-gray-400 md:hidden'>Status</div>
                                <span className='inline-flex rounded-full bg-gray-100 px-2 py-1 text-[12px] font-medium text-gray-700'>
                                    {bug.status}
                                </span>
                            </div>
                            <div>
                                <div className='text-[11px] font-semibold uppercase tracking-widest text-gray-400 md:hidden'>Root Cause</div>
                                <p
                                    className={`text-[12px] leading-5 ${
                                        String(bug.rootCause || '').trim().toLowerCase() === 'unspecified'
                                            ? 'text-red-600 font-semibold'
                                            : 'text-gray-700'
                                    }`}
                                >
                                    {bug.rootCause}
                                </p>
                            </div>
                            <div>
                                <div className='text-[11px] font-semibold uppercase tracking-widest text-gray-400 md:hidden'>Time Spent</div>
                                <p className='text-[12px] font-semibold text-gray-800'>{bug.timeSpentText}</p>
                            </div>
                            <div>
                                <div className='text-[11px] font-semibold uppercase tracking-widest text-gray-400 md:hidden'>Time Since Open</div>
                                <p className='text-[12px] font-semibold text-gray-800'>{formatTimeSinceOpen(bug)}</p>
                            </div>
                        </div>
                    ))}

                    {bugItems.length === 0 && (
                        <div className='px-5 py-10 text-center text-sm text-gray-500'>No bugs found for the current scope.</div>
                    )}
                </div>

                {!isExpanded && hasMoreBugs && (
                    <div className='px-4 py-3 bg-gray-50 border-t border-gray-100 flex items-center justify-center'>
                        <button
                            onClick={() => setIsExpanded(true)}
                            className='inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg transition-colors'
                        >
                            <span>
                                View all {bugItems.length} bugs
                            </span>
                            <ChevronDown className='w-4 h-4' />
                        </button>
                    </div>
                )}

                {isExpanded && hasMoreBugs && (
                    <div className='px-4 py-3 bg-gray-50 border-t border-gray-100 flex items-center justify-center'>
                        <button
                            onClick={() => setIsExpanded(false)}
                            className='inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg transition-colors'
                        >
                            <span>
                                Collapse
                            </span>
                            <ChevronUp className='w-4 h-4' />
                        </button>
                    </div>
                )}
            </div>
        </section>
    );
}