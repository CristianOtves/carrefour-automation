import {useState} from 'react';
import {ChevronDown, Ban} from 'lucide-react';

interface Story {
    id: string;
    link?: string;
    title: string;
    status: string;
    type: string;
    storyStatus?: string;
}

interface OOSItem {
    id: string;
    title: string;
    reason: string;
}

interface Epic {
    id: string;
    title: string;
    completion: number;
    stories: {total: number; done: number; inProgress: number; todo: number};
    inScopeItems: Story[];
    outOfScopeItems: OOSItem[];
}

const statusConfig: Record<string, {label: string; color: string; bg: string}> = {
    done: {label: 'Done', color: 'text-emerald-600', bg: 'bg-emerald-50'},
    inProgress: {label: 'In Progress', color: 'text-amber-600', bg: 'bg-amber-50'},
    todo: {label: 'To Do', color: 'text-gray-400', bg: 'bg-gray-50'},
};

function completionColor(pct: number) {
    if (pct >= 80) return {bar: 'bg-emerald-400', text: 'text-emerald-600', badge: 'bg-emerald-50 text-emerald-700'};
    if (pct >= 50) return {bar: 'bg-amber-400', text: 'text-amber-600', badge: 'bg-amber-50 text-amber-700'};
    return {bar: 'bg-rose-400', text: 'text-rose-600', badge: 'bg-rose-50 text-rose-700'};
}

export function EpicCard({
    epic,
    inScopeTitle = 'In Scope',
    inScopeSubtitle,
    showInScopeHeading = true,
    useJiraStatusBadge = false,
    showOutOfScopeItems = true,
}: {
    epic: Epic;
    inScopeTitle?: string;
    inScopeSubtitle?: string;
    showInScopeHeading?: boolean;
    useJiraStatusBadge?: boolean;
    showOutOfScopeItems?: boolean;
}) {
    const [expanded, setExpanded] = useState(false);
    const colors = completionColor(epic.completion);
    const shouldScrollInScope = epic.inScopeItems.length > 5;

    return (
        <div className='bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden transition-all duration-300'>
            {/* Card Header */}
            <div className='p-5'>
                <div className='flex items-start justify-between gap-3 mb-4'>
                    <div className='flex items-start gap-3'>
                        <span className='font-mono text-indigo-400 bg-indigo-50 px-2 py-0.5 rounded-md mt-0.5 shrink-0 text-[10px] leading-[14px]'>
                            {epic.id}
                        </span>
                        <h3 className='text-sm font-semibold text-gray-800 leading-snug'>{epic.title}</h3>
                    </div>
                    <span className={`text-sm font-bold px-2.5 py-0.5 rounded-full shrink-0 ${colors.badge}`}>
                        {epic.completion}%
                    </span>
                </div>

                {/* Progress bar */}
                <div className='flex gap-1 h-1.5 rounded-full overflow-hidden bg-gray-100 mb-4'>
                    <div
                        className={`${colors.bar} rounded-l-full transition-all duration-700`}
                        style={{width: `${epic.completion}%`}}
                    />
                </div>

                {/* Story counts */}
                <div className='flex items-center gap-4'>
                    <div className='flex items-center gap-1.5'>
                        <span className='w-1.5 h-1.5 rounded-full bg-emerald-400' />
                        <span className='text-xs text-gray-500'>{epic.stories.done} done</span>
                    </div>
                    <div className='flex items-center gap-1.5'>
                        <span className='w-1.5 h-1.5 rounded-full bg-amber-400' />
                        <span className='text-xs text-gray-500'>{epic.stories.inProgress} in progress</span>
                    </div>
                    <div className='flex items-center gap-1.5'>
                        <span className='w-1.5 h-1.5 rounded-full bg-gray-300' />
                        <span className='text-xs text-gray-500'>{epic.stories.todo} to do</span>
                    </div>
                    <div className='ml-auto text-xs text-gray-400'>{epic.stories.total} total</div>
                </div>
            </div>

            {/* Expand toggle */}
            <button
                onClick={() => setExpanded(!expanded)}
                className='w-full flex items-center justify-between px-5 py-3 bg-gray-50 border-t border-gray-100 text-xs font-medium text-gray-500 hover:bg-gray-100 transition-colors'
            >
                <span>{expanded ? 'Hide details' : 'View story details'}</span>
                <ChevronDown
                    size={15}
                    className={`transition-transform duration-300 ${expanded ? 'rotate-180' : ''}`}
                />
            </button>

            {/* Expanded content */}
            {expanded && (
                <div className='border-t border-gray-100'>
                    {/* In Scope Items */}
                    <div className='p-5'>
                        {showInScopeHeading ? (
                            <>
                                <p className='text-xs font-semibold uppercase tracking-widest text-gray-400 mb-3'>
                                    {inScopeTitle} ({epic.inScopeItems.length})
                                </p>
                                {inScopeSubtitle ? (
                                    <p className='text-xs text-gray-400 mb-3'>{inScopeSubtitle}</p>
                                ) : null}
                            </>
                        ) : null}
                        <div
                            className={`flex flex-col gap-2 ${shouldScrollInScope ? 'max-h-[320px] overflow-y-auto pr-1' : ''}`}
                        >
                            {epic.inScopeItems.map((item) => {
                                const sc = statusConfig[item.status];
                                const jiraStatusLabel = String(item.storyStatus || '').trim();
                                const trimmedJiraStatus = jiraStatusLabel ? jiraStatusLabel.slice(0, 10) : '';
                                const badgeLabel =
                                    useJiraStatusBadge && trimmedJiraStatus ? trimmedJiraStatus : sc.label;
                                const badgeClass = useJiraStatusBadge
                                    ? 'text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600'
                                    : `text-xs px-2 py-0.5 rounded-full ${sc.bg} ${sc.color}`;
                                return (
                                    <div
                                        key={item.id}
                                        className='flex items-center gap-3 p-2.5 rounded-xl bg-gray-50 hover:bg-gray-100 transition-colors'
                                    >
                                        <span className='font-mono text-gray-400 text-[10px] leading-[14px]'>
                                            {item.id}
                                        </span>
                                        <a
                                            href={item.link || '#'}
                                            target='_blank'
                                            rel='noreferrer'
                                            className='text-gray-700 flex-1 hover:text-indigo-600'
                                            style={{
                                                fontSize: '12px',
                                                lineHeight: '16px',
                                                display: '-webkit-box',
                                                WebkitLineClamp: 2,
                                                WebkitBoxOrient: 'vertical',
                                                overflow: 'hidden',
                                            }}
                                        >
                                            {item.title}
                                        </a>
                                        <div className='flex items-center gap-1.5'>
                                            <span className={badgeClass}>{badgeLabel}</span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Out of Scope Items */}
                    {showOutOfScopeItems && epic.outOfScopeItems.length > 0 && (
                        <div className='px-5 pb-5 border-t border-dashed border-gray-100 pt-4'>
                            <p className='text-xs font-semibold uppercase tracking-widest text-gray-400 mb-3'>
                                Out of Scope ({epic.outOfScopeItems.length})
                            </p>
                            <div className='flex flex-col gap-2'>
                                {epic.outOfScopeItems.map((item) => (
                                    <div
                                        key={item.id}
                                        className='flex items-start gap-3 p-2.5 rounded-xl bg-red-50/50'
                                    >
                                        <Ban
                                            size={14}
                                            className='text-gray-300 mt-0.5 shrink-0'
                                        />
                                        <span className='text-xs font-mono text-gray-300 shrink-0 mt-0.5'>
                                            {item.id}
                                        </span>
                                        <div>
                                            <p className='text-sm text-gray-500'>{item.title}</p>
                                            <p className='text-xs text-gray-400 mt-0.5'>{item.reason}</p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
