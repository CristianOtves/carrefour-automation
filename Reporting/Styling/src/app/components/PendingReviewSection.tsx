import {useState} from 'react';
import {pendingReviewStories} from '../data/reportData';
import {ChevronDown} from 'lucide-react';

type PendingStory = {
    id: string;
    epic: string;
    epicTitle: string;
    title: string;
    reason: string;
    link?: string;
};

type PendingGroup = {
    epicId: string;
    epicTitle: string;
    stories: PendingStory[];
};

function groupByEpic(stories: PendingStory[]): PendingGroup[] {
    const map = new Map<string, PendingGroup>();

    stories.forEach((story) => {
        const key = `${story.epic}||${story.epicTitle}`;
        if (!map.has(key)) {
            map.set(key, {
                epicId: story.epic,
                epicTitle: story.epicTitle,
                stories: [],
            });
        }

        map.get(key)!.stories.push(story);
    });

    return [...map.values()].sort((a, b) => a.epicTitle.localeCompare(b.epicTitle));
}

export function PendingReviewSection() {
    const groups = groupByEpic(pendingReviewStories as PendingStory[]);
    const [openEpicIds, setOpenEpicIds] = useState<Record<string, boolean>>({});

    const toggleEpic = (epicId: string) => {
        setOpenEpicIds((prev) => ({
            ...prev,
            [epicId]: !prev[epicId],
        }));
    };

    return (
        <section>
            <div className='flex items-center justify-between mb-4'>
                <div>
                    <h2 className='text-lg font-semibold text-gray-900'>Pending Cucumber Scenarios</h2>
                    <p className='text-sm text-gray-400 mt-0.5'>Stories without test cases</p>
                </div>
                <span className='text-xs font-semibold bg-amber-100 text-amber-700 px-3 py-1 rounded-full'>
                    {pendingReviewStories.length} open
                </span>
            </div>

            <div className='grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start'>
                {groups.map((group) => {
                    const isOpen = !!openEpicIds[group.epicId];

                    return (
                        <div
                            key={`${group.epicId}-${group.epicTitle}`}
                            className='bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden transition-all duration-300'
                        >
                            <div className='p-5'>
                                <div className='flex items-start gap-3 mb-3'>
                                    <span className='font-mono text-indigo-400 bg-indigo-50 px-2 py-0.5 rounded-md mt-0.5 shrink-0 text-[10px] leading-[14px]'>
                                        {group.epicId}
                                    </span>
                                    <h3 className='text-sm font-semibold text-gray-800 leading-snug'>
                                        {group.epicTitle}
                                    </h3>
                                </div>

                                <div className='flex items-center justify-between'>
                                    <span className='text-xs text-gray-500'>Pending Cucumber Scenarios</span>
                                    <span className='text-sm font-semibold text-amber-700 bg-amber-50 px-2.5 py-0.5 rounded-full'>
                                        {group.stories.length}
                                    </span>
                                </div>
                            </div>

                            <button
                                onClick={() => toggleEpic(group.epicId)}
                                className='w-full flex items-center justify-between px-5 py-3 bg-gray-50 border-t border-gray-100 text-xs font-medium text-gray-500 hover:bg-gray-100 transition-colors'
                            >
                                <span>{isOpen ? 'Hide details' : 'View story details'}</span>
                                <ChevronDown
                                    size={15}
                                    className={`transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`}
                                />
                            </button>

                            {isOpen && (
                                <div className='border-t border-gray-100 p-5'>
                                    <div className='flex flex-col gap-2'>
                                        {group.stories.map((story) => (
                                            <div
                                                key={story.id}
                                                className='flex items-start gap-3 p-2.5 rounded-xl bg-gray-50 hover:bg-gray-100 transition-colors'
                                            >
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
                                                    <p className='text-xs text-amber-700 mt-1'>
                                                        {story.reason === 'Awaiting automation review'
                                                            ? 'Please cover the acceptance criteria with test cases'
                                                            : story.reason}
                                                    </p>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </section>
    );
}
