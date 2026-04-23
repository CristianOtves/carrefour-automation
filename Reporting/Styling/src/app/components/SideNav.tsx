import {ArrowUp, BarChart2, CheckCircle2, List, Hourglass, Ban, Bug} from 'lucide-react';

interface SideNavProps {
    activeSection: string;
}

const navItems = [
    {id: 'metrics', label: 'Overview', icon: BarChart2},
    {id: 'inscope-ready', label: 'In Scope – Ready for Automation', icon: CheckCircle2},
    {id: 'inscope-pending', label: 'In Scope – Automation Backlog', icon: List},
    {id: 'pending-cucumber', label: 'Pending Cucumber', icon: Hourglass},
    {id: 'bugs', label: 'Bugs', icon: Bug},
    {id: 'oos', label: 'Out of Scope', icon: Ban},
];

export function SideNav({activeSection}: SideNavProps) {
    const scrollTo = (id: string) => {
        if (id === 'metrics') {
            window.scrollTo({top: 0, behavior: 'smooth'});
            return;
        }

        const el = document.getElementById(id);
        if (el) el.scrollIntoView({behavior: 'smooth', block: 'start'});
    };

    return (
        <nav className='fixed left-0 top-0 h-full w-16 flex flex-col items-center py-8 gap-1 z-40 bg-white border-r border-gray-100'>
            {/* Logo mark */}
            <div className='mb-6 w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center'>
                <span className='text-white text-xs font-bold'>ACR</span>
            </div>

            <div className='flex flex-col gap-1 flex-1'>
                {navItems.map(({id, label, icon: Icon}) => {
                    const isActive = activeSection === id;
                    return (
                        <button
                            key={id}
                            onClick={() => scrollTo(id)}
                            title={label}
                            className={`group relative flex flex-col items-center justify-center w-10 h-10 rounded-xl transition-all duration-200 ${
                                isActive
                                    ? 'bg-indigo-50 text-indigo-600'
                                    : 'text-gray-400 hover:text-gray-700 hover:bg-gray-50'
                            }`}
                        >
                            <Icon
                                size={18}
                                strokeWidth={isActive ? 2.2 : 1.8}
                            />
                            {/* Tooltip */}
                            <span className='absolute left-12 bg-gray-900 text-white text-xs px-2 py-1 rounded-md opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-50'>
                                {label}
                            </span>
                            {isActive && (
                                <span className='absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-5 bg-indigo-600 rounded-r-full' />
                            )}
                        </button>
                    );
                })}
            </div>

            {/* Back to top */}
            <button
                onClick={() => window.scrollTo({top: 0, behavior: 'smooth'})}
                title='Back to top'
                className='group relative flex items-center justify-center w-10 h-10 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-50 transition-all duration-200'
            >
                <ArrowUp
                    size={18}
                    strokeWidth={1.8}
                />
                <span className='absolute left-12 bg-gray-900 text-white text-xs px-2 py-1 rounded-md opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-50'>
                    Back to top
                </span>
            </button>
        </nav>
    );
}
