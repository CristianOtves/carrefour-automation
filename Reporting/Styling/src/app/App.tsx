import {useEffect, useState} from 'react';
import {reportMeta, epics, uncoveredStories} from './data/reportData';
import {SideNav} from './components/SideNav';
import {MetricsSection} from './components/MetricsSection';
import {EpicCard} from './components/EpicCard';
import {BugsSection} from './components/BugsSection';
import {OutOfScopeSection} from './components/OutOfScopeSection';
import {Calendar, Clock} from 'lucide-react';

function formatDate(d: Date) {
    return d.toLocaleDateString('en-GB', {day: '2-digit', month: 'long', year: 'numeric'});
}
function formatTime(d: Date) {
    return d.toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'});
}

const readyForAutomationStatuses = new Set([
    'testing',
    'ready for uat',
    'resolved',
    'closed',
]);

const pendingDevelopmentStatuses = new Set([
    'open',
    'blocked',
    'validation required',
    'ready for technical review',
    'in progress',
    'pending',
    'reopen',
    'under review',
    'ready for development',
    'testing in uat',
    'ready for uat approval',
    'ready for production',
]);

const SECTIONS = ['metrics', 'inscope-ready', 'inscope-pending', 'pending-scenarios', 'bugs', 'oos'];

type Story = {
    id: string;
    link?: string;
    title: string;
    status: string;
    type: string;
    storyStatus?: string;
};

type Epic = {
    id: string;
    title: string;
    completion: number;
    stories: {total: number; done: number; inProgress: number; todo: number};
    inScopeItems: Story[];
    outOfScopeItems: {id: string; title: string; reason: string}[];
};

function buildStoryStats(items: Story[]) {
    return {
        total: Math.max(1, items.length),
        done: items.filter((item) => item.status === 'done').length,
        inProgress: items.filter((item) => item.status === 'inProgress').length,
        todo: items.filter((item) => item.status === 'todo').length,
    };
}

function filterEpicsByStatuses(statuses: Set<string>) {
    return (epics as Epic[])
        .map((epic) => {
            const filteredItems = epic.inScopeItems.filter((item) => {
                const normalizedStatus = String(item.storyStatus || '')
                    .trim()
                    .toLowerCase();
                return statuses.has(normalizedStatus);
            });

            if (filteredItems.length === 0) {
                return null;
            }

            return {
                ...epic,
                inScopeItems: filteredItems,
                stories: buildStoryStats(filteredItems),
            };
        })
        .filter(Boolean) as Epic[];
}

function formatUncoveredStoriesAsEpics(stories: any[]): Epic[] {
    // Group uncovered stories by epic
    if (!stories || stories.length === 0) {
        return [];
    }

    const storyByEpic: { [key: string]: any[] } = {};

    // Group stories by epic
    stories.forEach((story) => {
        const epicName = story.epic || 'Uncategorized';
        if (!storyByEpic[epicName]) {
            storyByEpic[epicName] = [];
        }
        storyByEpic[epicName].push(story);
    });

    // Convert to epic cards
    return Object.entries(storyByEpic).map(([epicName, epicStories]) => {
        const inScopeItems = epicStories.map((story) => ({
            id: story.id,
            link: story.link,
            title: story.title,
            status: 'todo' as const,
            type: 'manual' as const,
            storyStatus: story.status,
        }));

        return {
            id: epicName,
            title: epicName,
            completion: 0,
            stories: buildStoryStats(inScopeItems),
            inScopeItems,
            outOfScopeItems: [],
        };
    });
}

export default function App() {
  const [activeSection, setActiveSection] = useState("metrics");
  const readyForAutomationEpics = filterEpicsByStatuses(readyForAutomationStatuses);
  const pendingDevelopmentEpics = filterEpicsByStatuses(pendingDevelopmentStatuses);
  const uncoveredEpics = formatUncoveredStoriesAsEpics(uncoveredStories as any[]);
  const readyForAutomationStoryCount = readyForAutomationEpics.reduce((total, epic) => total + epic.inScopeItems.length, 0);
  const pendingDevelopmentStoryCount = pendingDevelopmentEpics.reduce((total, epic) => total + epic.inScopeItems.length, 0);
  const uncoveredStoryCount = uncoveredEpics.reduce((total, epic) => total + epic.inScopeItems.length, 0);

    useEffect(() => {
        const getActive = () => {
            const midpoint = window.scrollY + window.innerHeight * 0.35;
            let active = SECTIONS[0];
            for (const id of SECTIONS) {
                const el = document.getElementById(id);
                if (el && el.offsetTop <= midpoint) active = id;
            }
            setActiveSection(active);
        };

        window.addEventListener('scroll', getActive, {passive: true});
        getActive();
        return () => window.removeEventListener('scroll', getActive);
    }, []);

    return (
        <div className='min-h-screen bg-gray-50 flex'>
            <SideNav activeSection={activeSection} />

            {/* Main content */}
            <main className='flex-1 ml-16 min-h-screen'>
                <div className='max-w-6xl mx-auto px-6 py-8'>
                    {/* Report Header */}
                    <header className='mb-8'>
                        <div className='flex items-start justify-between flex-wrap gap-4'>
                            <div>
                                <h1 className='text-2xl font-bold text-gray-900 mb-1'>{reportMeta.title}</h1>
                            </div>
                            <div className='flex flex-col items-end gap-1.5 text-right'>
                                <div className='flex items-center gap-1.5 text-xs text-gray-400'>
                                    <Calendar size={12} />
                                    <span>Generated on {formatDate(reportMeta.generatedAt)}</span>
                                </div>
                                <div className='flex items-center gap-1.5 text-xs text-gray-400'>
                                    <Clock size={12} />
                                    <span>at {formatTime(reportMeta.generatedAt)}</span>
                                </div>
                            </div>
                        </div>

                        <div className='mt-6 h-px bg-gradient-to-r from-indigo-100 via-violet-100 to-transparent' />
                    </header>

                    {/* Metrics */}
                    <div
                        id='metrics'
                        className='mb-10 scroll-mt-8'
                    >
                        <MetricsSection />
                    </div>

          {/* In Scope - Ready for Automation */}
          <section id="inscope-ready" className="mb-10 scroll-mt-8">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">In Scope - Ready for Automation</h2>
                <p className="text-[13px] text-gray-400 mt-0.5">Stories with Status Testing, Ready for UAT, Resolved, Closed</p>
              </div>
              <span className="text-sm text-indigo-600 bg-indigo-50 border border-indigo-100 px-3 py-1.5 rounded-full font-medium whitespace-nowrap">
                {readyForAutomationEpics.length} epics · {readyForAutomationStoryCount} stories
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
              {readyForAutomationEpics.map((epic) => (
                <EpicCard
                  key={`ready-${epic.id}`}
                  epic={epic}
                  inScopeTitle="Ready for Automation"
                  inScopeSubtitle="Stories matching the ready-for-automation status set"
                  showOutOfScopeItems={false}
                />
              ))}
            </div>
          </section>

          {/* In Scope - Pending Development and Deployment */}
          <section id="inscope-pending" className="mb-10 scroll-mt-8">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">In Scope - Automation Backlog</h2>
                <p className="text-[13px] text-gray-400 mt-0.5">Stories with status Open, Blocked, Validation Required, Ready for Technical Review, In Progress, Pending, Reopen, Under Review, Ready for Development</p>
              </div>
              <span className="text-sm text-indigo-600 bg-indigo-50 border border-indigo-100 px-3 py-1.5 rounded-full font-medium whitespace-nowrap">
                {pendingDevelopmentEpics.length} epics · {pendingDevelopmentStoryCount} stories
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
              {pendingDevelopmentEpics.map((epic) => (
                <EpicCard
                  key={`pending-${epic.id}`}
                  epic={epic}
                  showInScopeHeading={false}
                  useJiraStatusBadge={true}
                  showOutOfScopeItems={false}
                />
              ))}
            </div>
          </section>

          {/* Pending Scenarios - Uncovered Stories */}
          <section id="pending-scenarios" className="mb-10 scroll-mt-8">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Pending Scenarios</h2>
                <p className="text-[13px] text-gray-400 mt-0.5">Stories without coverage - project = CRFRM AND Requirement Status = UNCOVERED AND issuetype = Story</p>
              </div>
              <span className="text-sm text-orange-600 bg-orange-50 border border-orange-100 px-3 py-1.5 rounded-full font-medium whitespace-nowrap">
                {uncoveredStoryCount} stories
              </span>
            </div>
            
            {uncoveredEpics.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-start">
                {uncoveredEpics.map((epic) => (
                  <EpicCard
                    key={`uncovered-${epic.id}`}
                    epic={epic}
                    inScopeTitle="Uncovered"
                    inScopeSubtitle="Stories requiring test coverage"
                    showOutOfScopeItems={false}
                  />
                ))}
              </div>
            ) : (
              <div className="bg-gray-50 rounded-lg border border-gray-200 p-6 text-center">
                <p className="text-gray-500">No uncovered stories found.</p>
              </div>
            )}
          </section>

                    <div
                        id='bugs'
                        className='mb-10 scroll-mt-8'
                    >
                        <BugsSection />
                    </div>

                    {/* Out of Scope */}
                    <div
                        id='oos'
                        className='mb-12 scroll-mt-8'
                    >
                        <OutOfScopeSection />
                    </div>

                </div>
            </main>
        </div>
    );
}
