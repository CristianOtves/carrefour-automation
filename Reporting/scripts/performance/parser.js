const fs = require('fs');
const path = require('path');

function listJsonFiles(logDirectory) {
    if (!fs.existsSync(logDirectory)) {
        return [];
    }

    return fs
        .readdirSync(logDirectory)
        .filter((fileName) => fileName.toLowerCase().endsWith('.json'))
        .map((fileName) => path.join(logDirectory, fileName));
}

function normalizeUrl(rawUrl) {
    const rawValue = String(rawUrl || '').trim();
    if (!rawValue) {
        return '';
    }

    let pathOnly = rawValue;

    try {
        const parsed = new URL(rawValue);
        pathOnly = parsed.pathname || '/';
    } catch {
        pathOnly = rawValue.split('?')[0] || rawValue;
    }

    if (!pathOnly.startsWith('/')) {
        pathOnly = `/${pathOnly}`;
    }

    return pathOnly.replace(/\/v\d+(?:\.\d+)?\//gi, '/v*/');
}

function toEntries(payload) {
    if (Array.isArray(payload)) {
        return {
            entries: payload,
            defaultEnvironment: '',
            defaultThresholdMs: 0,
        };
    }

    if (payload && typeof payload === 'object') {
        const entries = Array.isArray(payload.entries)
            ? payload.entries
            : Array.isArray(payload.records)
              ? payload.records
              : [];

        return {
            entries,
            defaultEnvironment: String(payload.environment || '').trim(),
            defaultThresholdMs: Number(payload.thresholdMs || 0),
        };
    }

    return {
        entries: [],
        defaultEnvironment: '',
        defaultThresholdMs: 0,
    };
}

function parseLogDirectory(logDirectory) {
    const filePaths = listJsonFiles(logDirectory);
    const records = [];
    const skippedFiles = [];

    filePaths.forEach((filePath) => {
        let payload;

        try {
            payload = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        } catch (error) {
            skippedFiles.push({
                filePath,
                reason: error && error.message ? error.message : 'Invalid JSON',
            });
            return;
        }

        const {entries, defaultEnvironment, defaultThresholdMs} = toEntries(payload);
        if (!Array.isArray(entries) || entries.length === 0) {
            return;
        }

        entries.forEach((entry, index) => {
            if (!entry || typeof entry !== 'object') {
                return;
            }

            const method = String(entry.method || '')
                .trim()
                .toUpperCase();
            const normalizedUrl = normalizeUrl(entry.url);
            const elapsedMs = Number(entry.elapsedMs);
            const thresholdMs = Number(entry.thresholdMs || defaultThresholdMs || 0);
            const environment =
                String(entry.environment || defaultEnvironment || 'unknown')
                    .trim()
                    .toLowerCase() || 'unknown';
            const timestamp = String(entry.timestamp || '').trim();

            if (!method || !normalizedUrl || !Number.isFinite(elapsedMs) || elapsedMs < 0 || !timestamp) {
                return;
            }

            const date = timestamp.slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
                return;
            }

            const exceeded =
                typeof entry.exceeded === 'boolean'
                    ? entry.exceeded
                    : Number.isFinite(thresholdMs) && thresholdMs > 0
                      ? elapsedMs > thresholdMs
                      : false;

            records.push({
                method,
                normalizedUrl,
                environment,
                timestamp,
                date,
                elapsedMs,
                thresholdMs: Number.isFinite(thresholdMs) ? thresholdMs : 0,
                exceeded,
                sourceFile: filePath,
                sourceIndex: index,
            });
        });
    });

    return {
        records,
        processedFiles: filePaths,
        skippedFiles,
    };
}

module.exports = {
    parseLogDirectory,
    normalizeUrl,
    listJsonFiles,
};
