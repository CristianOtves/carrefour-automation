import {useState} from 'react';
import {epics} from '../data/reportData';
import {Ban, ChevronDown} from 'lucide-react';

type OOSStory = {
    id: string;
    title: string;
    reason: string;
    link?: string;
};

type EpicWithOOS = {
    id: string;
    title: string;
    outOfScopeItems: OOSStory[];
};

export function OutOfScopeSection() {
    const epicsWithOOS = (epics as EpicWithOOS[])
        .filter((epic) => Array.isArray(epic.outOfScopeItems) && epic.outOfScopeItems.length > 0)
        .sort((a, b) => a.title.localeCompare(b.title));
    const [openEpicIds, setOpenEpicIds] = useState<Record<string, boolean>>({});

    const totalStories = epicsWithOOS.reduce((acc, epic) => acc + epic.outOfScopeItems.length, 0);

    const toggleEpic = (epicId: string) => {
        setOpenEpicIds((prev) => ({
            ...prev,
            [epicId]: !prev[epicId],
        }));
    };

    return (
        <section className='scroll-mt-8'>
            <div className='flex items-center justify-between mb-4'>
                <div>
                    <h2 className='text-lg font-semibold text-gray-900'>Out of Scope</h2>
                    <p className='text-sm text-gray-400 mt-0.5'>
                        Stories excluded from automation coverage, grouped by epic
                    </p>
                </div>
                <span className='text-sm text-gray-500 bg-gray-100 px-3 py-1.5 rounded-full font-medium'>
                    {epicsWithOOS.length} epics · {totalStories} stories
                </span>
            </div>

            <div className='grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start'>
                {epicsWithOOS.map((epic) => (
                    <div
                        key={epic.id}
                        className='bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden'
                    >
                        <div className='p-5'>
                            <div className='flex items-start gap-3 mb-3'>
                                <span className='font-mono text-indigo-400 bg-indigo-50 px-2 py-0.5 rounded-md mt-0.5 shrink-0 text-[10px] leading-[14px]'>
                                    {epic.id}
                                </span>
                                <h3 className='text-sm font-semibold text-gray-800 leading-snug'>{epic.title}</h3>
                            </div>
                            <div className='flex items-center justify-between'>
                                <span className='text-xs text-gray-500'>Out-of-scope stories</span>
                                <span className='text-sm font-semibold text-gray-700 bg-gray-100 px-2.5 py-0.5 rounded-full'>
                                    {epic.outOfScopeItems.length}
                                </span>
                            </div>
                        </div>

                        <button
                            onClick={() => toggleEpic(epic.id)}
                            className='w-full flex items-center justify-between px-5 py-3 bg-gray-50 border-t border-gray-100 text-xs font-medium text-gray-500 hover:bg-gray-100 transition-colors'
                        >
                            <span>{openEpicIds[epic.id] ? 'Hide details' : 'View story details'}</span>
                            <ChevronDown
                                size={15}
                                className={`transition-transform duration-300 ${openEpicIds[epic.id] ? 'rotate-180' : ''}`}
                            />
                        </button>

                        {openEpicIds[epic.id] && (
                            <div className='p-5 border-t border-gray-100'>
                                <div className='flex flex-col gap-2'>
                                    {epic.outOfScopeItems.map((story) => (
                                        <div
                                            key={story.id}
                                            className='flex items-start gap-3 p-2.5 rounded-xl bg-red-50/40'
                                        >
                                            <Ban
                                                size={14}
                                                className='text-gray-300 mt-0.5 shrink-0'
                                            />
                                            <span className='font-mono text-gray-400 text-[10px] leading-[14px] mt-0.5 shrink-0'>
                                                {story.id}
                                            </span>
                                            <div className='min-w-0 flex-1'>
                                                <a
                                                    href={story.link || '#'}
                                                    target='_blank'
                                                    rel='noreferrer'
                                                    className='text-gray-700 hover:text-indigo-600'
                                                    style={{
                                                        fontSize: '12px',
                                                        lineHeight: '16px',
                                                        display: '-webkit-box',
                                                        WebkitLineClamp: 2,
                                                        WebkitBoxOrient: 'vertical',
                                                        overflow: 'hidden',
                                                    }}
                                                >
                                                    {story.title}
                                                </a>
                                                <p className='text-xs text-gray-500 mt-1'>{story.reason}</p>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                ))}
            </div>
        </section>
    );
}
