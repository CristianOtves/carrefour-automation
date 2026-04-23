import {pendingReviewStories, performanceIssues, performanceSummary} from '../data/reportData';

function scrollToSection(sectionId: string) {
    const target = document.getElementById(sectionId);
    if (target) {
        target.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
}

export function ReviewSummarySection() {
    const pendingCount = Array.isArray(pendingReviewStories) ? pendingReviewStories.length : 0;
    const problematicCount = Number(
        (performanceSummary as {problematicEndpoints?: number})?.problematicEndpoints ||
            (Array.isArray(performanceIssues) ? performanceIssues.length : 0),
    );

    return (
        <section
            id='review'
            className='scroll-mt-8'
        >
            <div className='grid grid-cols-1 md:grid-cols-2 gap-4'>
                <button
                    onClick={() => scrollToSection('pending-cucumber')}
                    className='bg-white rounded-2xl border border-gray-100 shadow-sm px-5 py-6 text-center hover:bg-gray-50 transition-colors'
                >
                    <p className='text-sm font-medium text-gray-700'>Pending Test cases</p>
                    <p className='text-3xl font-semibold text-gray-900 mt-2'>{pendingCount}</p>
                </button>

                <button
                    onClick={() => scrollToSection('performance-warnings')}
                    className='bg-white rounded-2xl border border-gray-100 shadow-sm px-5 py-6 text-center hover:bg-gray-50 transition-colors'
                >
                    <p className='text-sm font-medium text-gray-700'>Performance Warnings</p>
                    <p className='text-3xl font-semibold text-gray-900 mt-2'>{problematicCount}</p>
                </button>
            </div>
        </section>
    );
}
