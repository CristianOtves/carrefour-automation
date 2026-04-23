const fs = require('fs');
const path = require('path');

function ensureDirectory(dirPath) {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, {recursive: true});
    }
}

function getDateStamp() {
    return new Date().toISOString().slice(0, 10);
}

function sanitizeEnvironmentName(value) {
    return (
        String(value || 'unknown')
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'unknown'
    );
}

function resolveEnvironmentName(aggregated, explicitEnvironmentName = '') {
    if (String(explicitEnvironmentName || '').trim()) {
        return sanitizeEnvironmentName(explicitEnvironmentName);
    }

    const fromProcess = String(process.env.ENVIRONMENT || '').trim();
    if (fromProcess) {
        return sanitizeEnvironmentName(fromProcess);
    }

    const firstEnvironment = Array.isArray(aggregated)
        ? aggregated.find((item) => item && item.environment)?.environment
        : '';

    return sanitizeEnvironmentName(firstEnvironment);
}

function writeAggregatedJson(aggregated, outputDirectory, environmentName = '') {
    ensureDirectory(outputDirectory);

    const resolvedEnvironment = resolveEnvironmentName(aggregated, environmentName);
    const outputPath = path.join(outputDirectory, `aggregated-${resolvedEnvironment}.json`);
    fs.writeFileSync(outputPath, JSON.stringify(aggregated, null, 2), 'utf8');
    return outputPath;
}

function archiveOrDeleteProcessedFiles(filePaths, options = {}) {
    const {archiveProcessed = false, deleteProcessed = false, archiveDirectory = ''} = options;

    if (!archiveProcessed && !deleteProcessed) {
        return;
    }

    const uniquePaths = [...new Set((Array.isArray(filePaths) ? filePaths : []).filter(Boolean))];

    if (archiveProcessed) {
        const targetDirectory = archiveDirectory || path.join(process.cwd(), 'processed-logs');
        ensureDirectory(targetDirectory);

        uniquePaths.forEach((filePath) => {
            if (!fs.existsSync(filePath)) {
                return;
            }
            const fileName = path.basename(filePath);
            fs.renameSync(filePath, path.join(targetDirectory, fileName));
        });
        return;
    }

    if (deleteProcessed) {
        uniquePaths.forEach((filePath) => {
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
            }
        });
    }
}

function formatIssueLine(item) {
    const exceedRatePercent = (item.exceedRate * 100).toFixed(1);
    return [
        `${item.endpoint} [${String(item.environment || 'unknown').toUpperCase()} - ${item.date}]`,
        `- p95: ${item.p95Ms}ms (threshold: ${item.thresholdMs}ms)`,
        `- exceed rate: ${exceedRatePercent}%`,
        `- total calls: ${item.totalCalls}`,
    ].join('\n');
}

function printSummary({aggregated, problematic, outputPath, skippedFiles}) {
    console.log(`Aggregated endpoints: ${aggregated.length}`);
    console.log(`Failing endpoints: ${problematic.length}`);
    console.log(`Output file: ${outputPath}`);

    if (Array.isArray(skippedFiles) && skippedFiles.length > 0) {
        console.log(`Skipped invalid files: ${skippedFiles.length}`);
    }
}

module.exports = {
    writeAggregatedJson,
    archiveOrDeleteProcessedFiles,
    printSummary,
    formatIssueLine,
    getDateStamp,
    resolveEnvironmentName,
    sanitizeEnvironmentName,
};
