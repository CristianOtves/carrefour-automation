import {useState} from 'react';
import {
    keyMetrics,
    coverageTrend,
    coverageTrendSeries,
} from '../data/reportData';
import {AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer} from 'recharts';

function CircularProgress({value, size = 80}: {value: number; size?: number}) {
    const r = (size - 12) / 2;
    const circumference = 2 * Math.PI * r;
    const offset = circumference - (value / 100) * circumference;

    return (
        <svg
            width={size}
            height={size}
            className='-rotate-90'
        >
            <circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                stroke='#e5e7eb'
                strokeWidth={8}
                fill='none'
            />
            <circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                stroke='url(#coverageGrad)'
                strokeWidth={8}
                fill='none'
                strokeDasharray={circumference}
                strokeDashoffset={offset}
                strokeLinecap='round'
                style={{transition: 'stroke-dashoffset 1s ease'}}
            />
            <defs>
                <linearGradient
                    id='coverageGrad'
                    x1='0%'
                    y1='0%'
                    x2='100%'
                    y2='0%'
                >
                    <stop
                        offset='0%'
                        stopColor='#6366f1'
                    />
                    <stop
                        offset='100%'
                        stopColor='#8b5cf6'
                    />
                </linearGradient>
            </defs>
        </svg>
    );
}

function StatPill({label, value, color}: {label: string; value: number; color: string}) {
    return (
        <div className='flex items-center gap-2'>
            <span className={`w-2 h-2 rounded-full ${color}`} />
            <span className='text-gray-500 text-sm'>{label}</span>
            <span className='ml-auto text-sm font-semibold text-gray-800'>{value}</span>
        </div>
    );
}

const CustomTooltip = ({active, payload, label}: any) => {
    if (active && payload && payload.length) {
        return (
            <div className='bg-white border border-gray-100 rounded-xl shadow-lg px-3 py-2'>
                <p className='text-xs text-gray-500'>{label}</p>
                <p className='text-sm font-semibold text-indigo-600'>{payload[0].value}% coverage</p>
            </div>
        );
    }
    return null;
};

function scrollToSection(sectionId: string) {
    const target = document.getElementById(sectionId);
    if (target) {
        target.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
}

export function MetricsSection() {
    const [trendMode, setTrendMode] = useState<'weekly' | 'monthly'>('weekly');
    const {totalCoverage, inScope, testCases, pendingReview, testRuns, bugs} = keyMetrics;
    const weeklySeries =
        coverageTrendSeries && Array.isArray(coverageTrendSeries.weekly) && coverageTrendSeries.weekly.length > 0
            ? coverageTrendSeries.weekly
            : coverageTrend;
    const latestWeeklyCoverage = Number(weeklySeries[weeklySeries.length - 1]?.coverage || totalCoverage || 0);
    const previousWeeklyCoverage =
        weeklySeries.length >= 2
            ? (() => {
                  for (let i = weeklySeries.length - 2; i >= 0; i -= 1) {
                      const value = Number(weeklySeries[i]?.coverage);
                      if (Number.isFinite(value) && value !== latestWeeklyCoverage) {
                          return value;
                      }
                  }

                  return Number(weeklySeries[weeklySeries.length - 2]?.coverage || totalCoverage || 0);
              })()
            : Number(totalCoverage || 0);
    const weeklyChange = latestWeeklyCoverage - previousWeeklyCoverage;
    const weeklyChangeSign = weeklyChange > 0 ? '+' : '';
    const series =
        coverageTrendSeries &&
        Array.isArray(coverageTrendSeries[trendMode]) &&
        coverageTrendSeries[trendMode].length > 0
            ? coverageTrendSeries[trendMode]
            : coverageTrend;
    const testCaseTotal = testCases.automated + testCases.manual;
    const automationRate = testCaseTotal === 0 ? 0 : Math.round((testCases.automated / testCaseTotal) * 100);
    const trendWindowText = trendMode === 'weekly' ? 'last 12 weeks' : 'last 12 months';
    const metricCardTitleClass = 'text-xs font-semibold uppercase tracking-widest text-gray-400 text-center';

    return (
        <section className='grid grid-cols-12 gap-4'>
            {/* Total Coverage */}
            <div className='col-span-12 md:col-span-3 bg-white rounded-2xl p-6 border border-gray-100 shadow-sm flex flex-col'>
                <div className='h-10 flex items-start justify-center'><p className={metricCardTitleClass}>Total Coverage</p></div>
                <div className='flex items-center justify-center'>
                    <div className='relative flex items-center justify-center'>
                        <CircularProgress
                            value={totalCoverage}
                            size={110}
                        />
                        <div className='absolute flex flex-col items-center'>
                            <span className='text-3xl font-bold text-gray-900'>{totalCoverage}%</span>
                        </div>
                    </div>
                </div>
                <div className='flex justify-center mt-auto'>
                    <span className='text-xs text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-full font-medium flex items-center gap-1'>
                        {`${weeklyChangeSign}${weeklyChange}% last week`}
                    </span>
                </div>
            </div>

            {/* In Scope */}
            <div className='col-span-12 md:col-span-3 bg-white rounded-2xl p-6 border border-gray-100 shadow-sm flex flex-col'>
                <div className='h-10 flex items-start justify-center'><p className={`${metricCardTitleClass}`}>In Scope</p></div>
                <div>
                    <div className='flex items-baseline gap-2 mb-2'>
                        <span className='text-4xl font-bold text-gray-900'>{inScope.total}</span>
                        <span className='text-sm text-gray-400'>stories</span>
                    </div>
                    <div className='flex gap-1 h-2 rounded-full overflow-hidden'>
                        <div
                            className='bg-emerald-400 rounded-l-full transition-all'
                            style={{width: `${(inScope.done / inScope.total) * 100}%`}}
                        />
                        <div
                            className='bg-amber-400 transition-all'
                            style={{width: `${(inScope.inProgress / inScope.total) * 100}%`}}
                        />
                        <div
                            className='bg-gray-200 rounded-r-full transition-all'
                            style={{width: `${(inScope.todo / inScope.total) * 100}%`}}
                        />
                    </div>
                </div>
                <div className='flex flex-col gap-2 mt-auto'>
                    <StatPill
                        label='Done'
                        value={inScope.done}
                        color='bg-emerald-400'
                    />
                    <StatPill
                        label='In Progress'
                        value={inScope.inProgress}
                        color='bg-amber-400'
                    />
                    <StatPill
                        label='To Do'
                        value={inScope.todo}
                        color='bg-gray-300'
                    />
                </div>
            </div>

            <div className='col-span-12 md:col-span-3 bg-white rounded-2xl p-6 border border-gray-100 shadow-sm flex flex-col'>
                <div className='h-10 flex items-start justify-center'><p className={`${metricCardTitleClass}`}>
                    Manual vs Automation Stories
                </p></div>
                <div>
                    <div className='flex gap-3 mt-[7px] mb-2'>
                        <div className='flex-1 bg-indigo-50 rounded-xl p-3 flex flex-col items-center gap-1'>
                            <span className='text-2xl font-bold text-indigo-700'>{testCases.automated}</span>
                            <span className='text-xs text-indigo-400'>Automation</span>
                        </div>
                        <div className='flex-1 bg-violet-50 rounded-xl p-3 flex flex-col items-center gap-1'>
                            <span className='text-2xl font-bold text-violet-700'>{testCases.manual}</span>
                            <span className='text-xs text-violet-400'>Manual</span>
                        </div>
                    </div>
                    <div className='flex gap-1 h-2 rounded-full overflow-hidden'>
                        <div
                            className='bg-indigo-400 rounded-l-full'
                            style={{width: `${automationRate}%`}}
                        />
                        <div
                            className='bg-violet-300 rounded-r-full'
                            style={{width: `${100 - automationRate}%`}}
                        />
                    </div>
                </div>
                <p className='text-xs text-gray-400 mt-auto'>{automationRate}% automation rate</p>
            </div>

            {/* Pending Review */}
            <div className='col-span-12 md:col-span-3 grid grid-cols-1 gap-y-[7px] auto-rows-auto'>
                <button
                    onClick={() => scrollToSection('pending-scenarios')}
                    className={`min-w-0 min-h-[120px] rounded-2xl shadow-sm px-4 py-3 text-left transition-colors bg-amber-50 hover:bg-amber-100 cursor-pointer`}
                >
                    <div className='flex h-full flex-col justify-between'>
                        <div className='flex min-h-8 items-center justify-center'>
                            <p className={metricCardTitleClass} style={{color: '#f59e0b'}}>Pending</p>
                        </div>
                        <div className='text-center'>
                            <p className={`text-[24px] font-bold ${pendingReview > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                                {pendingReview}
                            </p>
                            <p className={`mt-1 text-xs whitespace-nowrap ${pendingReview > 0 ? 'text-amber-700/80' : 'text-emerald-700/80'}`}>
                                Missing tests
                            </p>
                        </div>
                    </div>
                </button>

                <button
                    onClick={() => scrollToSection('bugs')}
                    className='rounded-2xl bg-rose-50 p-4 shadow-sm text-left transition-colors hover:bg-rose-100 cursor-pointer'
                >
                    <p className={`${metricCardTitleClass.replace('text-gray-400', 'text-rose-600')} mb-2`}>Bugs</p>
                    <div className='flex flex-col gap-2'>
                        <div className='flex items-center gap-2'>
                            <span className='text-gray-500 text-[12px]'>No. bugs</span>
                            <span className='ml-auto text-[12px] text-gray-800' style={{fontWeight: 400}}>{bugs.total}</span>
                        </div>
                        <div className='flex items-center gap-2'>
                            <span className='text-gray-500 text-[12px]'>Bug ratio</span>
                            <span className={`ml-auto text-[12px] ${
                                bugs.ratio < 10 ? 'text-emerald-600' :
                                bugs.ratio <= 15 ? 'text-amber-600' :
                                'text-rose-600'
                            }`} style={{fontWeight: 400}}>{bugs.ratio}%</span>
                        </div>
                        <div className='flex items-center gap-2'>
                            <span className='text-gray-500 text-[12px]'>Average time</span>
                            <span className='ml-auto text-[12px] text-gray-800' style={{fontWeight: 400}}>{bugs.averageTimeSpentText}</span>
                        </div>
                    </div>
                </button>
            </div>

            {/* Coverage Trend */}
            <div className='col-span-12 bg-white rounded-2xl p-6 border border-gray-100 shadow-sm'>
                <div className='flex items-center justify-between mb-4'>
                    <div>
                        <p className='text-xs font-semibold uppercase tracking-widest text-gray-400'>Coverage Trend</p>
                        <p className='text-sm text-gray-500 mt-0.5'>
                            Automation coverage growth over {trendWindowText}
                        </p>
                    </div>
                    <div className='flex items-center gap-2'>
                        <div className='inline-flex items-center rounded-full bg-gray-100 p-1'>
                            <button
                                onClick={() => setTrendMode('weekly')}
                                className={`px-3 py-1 text-xs rounded-full transition-colors ${trendMode === 'weekly' ? 'bg-white text-gray-700 shadow-sm' : 'text-gray-500'}`}
                            >
                                Weekly
                            </button>
                            <button
                                onClick={() => setTrendMode('monthly')}
                                className={`px-3 py-1 text-xs rounded-full transition-colors ${trendMode === 'monthly' ? 'bg-white text-gray-700 shadow-sm' : 'text-gray-500'}`}
                            >
                                Monthly
                            </button>
                        </div>
                    </div>
                </div>
                <div className='h-44'>
                    <ResponsiveContainer
                        width='100%'
                        height='100%'
                    >
                        <AreaChart
                            data={series}
                            margin={{top: 5, right: 10, left: -20, bottom: 0}}
                        >
                            <defs>
                                <linearGradient
                                    id='trendGrad'
                                    x1='0'
                                    y1='0'
                                    x2='0'
                                    y2='1'
                                >
                                    <stop
                                        offset='5%'
                                        stopColor='#6366f1'
                                        stopOpacity={0.15}
                                    />
                                    <stop
                                        offset='95%'
                                        stopColor='#6366f1'
                                        stopOpacity={0}
                                    />
                                </linearGradient>
                            </defs>
                            <CartesianGrid
                                strokeDasharray='3 3'
                                stroke='#f1f5f9'
                                vertical={false}
                            />
                            <XAxis
                                dataKey='label'
                                tick={{fontSize: 11, fill: '#94a3b8'}}
                                axisLine={false}
                                tickLine={false}
                            />
                            <YAxis
                                domain={[0, 100]}
                                tick={{fontSize: 11, fill: '#94a3b8'}}
                                axisLine={false}
                                tickLine={false}
                                tickFormatter={(v) => `${v}%`}
                            />
                            <Tooltip content={<CustomTooltip />} />
                            <Area
                                type='monotone'
                                dataKey='coverage'
                                stroke='#6366f1'
                                strokeWidth={2.5}
                                fill='url(#trendGrad)'
                                dot={false}
                                activeDot={{r: 5, fill: '#6366f1', strokeWidth: 0}}
                            />
                        </AreaChart>
                    </ResponsiveContainer>
                </div>
            </div>
        </section>
    );
}
