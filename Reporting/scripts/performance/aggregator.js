function percentile95(sortedValues) {
    if (!Array.isArray(sortedValues) || sortedValues.length === 0) {
        return 0;
    }

    const index = Math.max(0, Math.ceil(0.95 * sortedValues.length) - 1);
    return sortedValues[index];
}

function isProblematicEndpoint(item) {
    return item.p95Ms > item.thresholdMs || item.exceedRate > 0.05;
}

function aggregateRecords(records) {
    const groups = new Map();

    records.forEach((record) => {
        const key = [record.method, record.normalizedUrl, record.environment, record.date].join('||');

        if (!groups.has(key)) {
            groups.set(key, {
                endpoint: `${record.method} ${record.normalizedUrl}`,
                environment: record.environment,
                date: record.date,
                totalCalls: 0,
                sumMs: 0,
                maxMs: 0,
                thresholdMs: record.thresholdMs || 0,
                exceedCount: 0,
                elapsedValues: [],
            });
        }

        const group = groups.get(key);
        group.totalCalls += 1;
        group.sumMs += record.elapsedMs;
        group.maxMs = Math.max(group.maxMs, record.elapsedMs);
        group.elapsedValues.push(record.elapsedMs);

        if (record.thresholdMs > 0 && group.thresholdMs <= 0) {
            group.thresholdMs = record.thresholdMs;
        }

        if (record.exceeded) {
            group.exceedCount += 1;
        }
    });

    const aggregated = [];

    groups.forEach((group) => {
        group.elapsedValues.sort((a, b) => a - b);

        const avgMsRaw = group.totalCalls === 0 ? 0 : group.sumMs / group.totalCalls;
        const p95Ms = percentile95(group.elapsedValues);
        const exceedRateRaw = group.totalCalls === 0 ? 0 : group.exceedCount / group.totalCalls;

        aggregated.push({
            endpoint: group.endpoint,
            environment: group.environment,
            date: group.date,
            totalCalls: group.totalCalls,
            avgMs: Math.round(avgMsRaw),
            p95Ms,
            maxMs: group.maxMs,
            thresholdMs: group.thresholdMs,
            exceedCount: group.exceedCount,
            exceedRate: Number(exceedRateRaw.toFixed(4)),
        });
    });

    aggregated.sort((a, b) => {
        if (b.p95Ms !== a.p95Ms) {
            return b.p95Ms - a.p95Ms;
        }
        if (b.exceedRate !== a.exceedRate) {
            return b.exceedRate - a.exceedRate;
        }
        return a.endpoint.localeCompare(b.endpoint);
    });

    return aggregated;
}

function getProblematicEndpoints(aggregated) {
    return (Array.isArray(aggregated) ? aggregated : []).filter(isProblematicEndpoint);
}

module.exports = {
    aggregateRecords,
    getProblematicEndpoints,
    isProblematicEndpoint,
    percentile95,
};
