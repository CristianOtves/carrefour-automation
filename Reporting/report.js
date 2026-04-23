#!/usr/bin/env node

const path = require('path');
const {runPerformanceAggregation} = require('./scripts/performance');

function parseCliArguments(argv) {
    const args = [...argv];

    const options = {
        logsDirectory: args[0] || path.join(__dirname, 'api-response-times'),
        outputDirectory: path.join(__dirname, 'reports'),
        archiveProcessed: false,
        deleteProcessed: false,
        archiveDirectory: '',
    };

    for (let index = 1; index < args.length; index += 1) {
        const token = args[index];

        if (token === '--output' && args[index + 1]) {
            options.outputDirectory = args[index + 1];
            index += 1;
            continue;
        }

        if (token === '--archive') {
            options.archiveProcessed = true;
            continue;
        }

        if (token === '--delete') {
            options.deleteProcessed = true;
            continue;
        }

        if (token === '--archiveDir' && args[index + 1]) {
            options.archiveDirectory = args[index + 1];
            index += 1;
            continue;
        }
    }

    return options;
}

function main() {
    const options = parseCliArguments(process.argv.slice(2));
    const result = runPerformanceAggregation({
        ...options,
        print: true,
    });

    if (Array.isArray(result.skippedFiles) && result.skippedFiles.length > 0) {
        console.log('\nSkipped files details:');
        result.skippedFiles.forEach((item) => {
            console.log(`- ${item.filePath}: ${item.reason}`);
        });
    }
}

main();
