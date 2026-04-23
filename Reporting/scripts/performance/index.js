const path = require('path');
const {parseLogDirectory} = require('./parser');
const {aggregateRecords, getProblematicEndpoints} = require('./aggregator');
const {
    writeAggregatedJson,
    archiveOrDeleteProcessedFiles,
    printSummary,
    formatIssueLine,
    resolveEnvironmentName,
} = require('./reporter');

function runPerformanceAggregation(options = {}) {
    const {
        logsDirectory,
        outputDirectory,
        archiveProcessed = false,
        deleteProcessed = false,
        archiveDirectory = '',
        print = false,
    } = options;

    const effectiveLogsDirectory = path.resolve(logsDirectory || path.join(process.cwd(), 'api-response-times'));
    const effectiveOutputDirectory = path.resolve(outputDirectory || path.join(process.cwd(), 'reports'));

    const {records, processedFiles, skippedFiles} = parseLogDirectory(effectiveLogsDirectory);
    const aggregated = aggregateRecords(records);
    const problematic = getProblematicEndpoints(aggregated);
    const outputPath = writeAggregatedJson(
        aggregated,
        effectiveOutputDirectory,
        resolveEnvironmentName(aggregated, options.environment || process.env.ENVIRONMENT),
    );

    archiveOrDeleteProcessedFiles(processedFiles, {
        archiveProcessed,
        deleteProcessed,
        archiveDirectory: archiveDirectory ? path.resolve(archiveDirectory) : '',
    });

    if (print) {
        printSummary({aggregated, problematic, outputPath, skippedFiles});

        if (problematic.length > 0) {
            console.log('\n❌ Performance Issues');
            problematic.forEach((item) => {
                console.log(`\n${formatIssueLine(item)}`);
            });
        }
    }

    return {
        aggregated,
        problematic,
        outputPath,
        logsDirectory: effectiveLogsDirectory,
        skippedFiles,
        totalRecords: records.length,
    };
}

module.exports = {
    runPerformanceAggregation,
};
