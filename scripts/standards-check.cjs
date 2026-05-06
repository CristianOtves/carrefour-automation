const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const ignoredDirs = new Set([
  '.git',
  '.allai',
  'node_modules',
  'playwright-report',
  'test-results',
  'temp-test-results',
  'tmp-results',
  'artifacts',
  'Reporting/reports',
  'Reporting/Styling/node_modules',
  'Reporting/Styling/dist',
]);

const sourceExtensions = new Set(['.ts', '.tsx', '.js', '.cjs', '.mjs', '.yml', '.yaml']);
const codeRoots = ['src', 'tests', '.github', 'scripts'];

const failures = [];
const advisories = [];

function relative(filePath) {
  return path.relative(root, filePath).replace(/\\/g, '/');
}

function shouldIgnoreDirectory(dirPath) {
  const rel = relative(dirPath);
  return ignoredDirs.has(rel) || ignoredDirs.has(path.basename(dirPath));
}

function walk(dirPath, files = []) {
  if (!fs.existsSync(dirPath)) return files;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (!shouldIgnoreDirectory(fullPath)) walk(fullPath, files);
      continue;
    }
    if (sourceExtensions.has(path.extname(entry.name))) files.push(fullPath);
  }
  return files;
}

function lineNumber(content, index) {
  return content.slice(0, index).split(/\r?\n/).length;
}

function addFailure(ruleId, filePath, content, index, message) {
  failures.push(`${ruleId}: ${relative(filePath)}:${lineNumber(content, index)} - ${message}`);
}

function addAdvisory(ruleId, filePath, content, index, message) {
  advisories.push(`${ruleId}: ${relative(filePath)}:${lineNumber(content, index)} - ${message}`);
}

function checkSourceFile(filePath) {
  const rel = relative(filePath);
  const content = fs.readFileSync(filePath, 'utf8');

  for (const match of content.matchAll(/\.waitForTimeout\s*\(/g)) {
    addFailure('RULE-008/RULE-027', filePath, content, match.index, 'Use locator assertions, expect.poll, or a named non-DOM delay helper.');
  }

  for (const match of content.matchAll(/\bMath\.random\s*\(/g)) {
    if (rel === 'src/utils/random.util.ts') continue;
    addFailure('RULE-024', filePath, content, match.index, 'Use controlledRandom() or deterministicIndex() for test data.');
  }

  for (const match of content.matchAll(/(^|[^\w])eval\s+["'`{(]/g)) {
    addFailure('RULE-030', filePath, content, match.index, 'Avoid shell eval in CI and scripts; use explicit argument arrays.');
  }

  for (const match of content.matchAll(/(?:^|[({,;\s])(?:input\s*:\s*any|[A-Za-z_$][\w$]*\s*:\s*any)\b/gm)) {
    addFailure('RULE-003/RULE-014', filePath, content, match.index, 'Avoid explicit any in workflow/page/test contracts.');
  }

  for (const match of content.matchAll(/page\.locator\(['"](?:span|label|div|a|button|input)['"]\)/g)) {
    addFailure('RULE-020/RULE-023', filePath, content, match.index, 'Avoid broad global selectors; scope to containers or prefer role/label/text.');
  }

  for (const match of content.matchAll(/\.isVisible\s*\(|\.count\s*\(/g)) {
    addAdvisory('RULE-008/RULE-021', filePath, content, match.index, 'Review whether this fallback probe can become a locator assertion.');
  }
}

function checkRuleDocument() {
  const filePath = path.join(root, 'TEST_AUTOMATION_STANDARDS.md');
  const content = fs.readFileSync(filePath, 'utf8');
  const indexed = new Set(Array.from(content.matchAll(/^RULE-(\d{3}):/gm)).map((match) => match[1]));
  const defined = new Set(Array.from(content.matchAll(/^### RULE-(\d{3})\b/gm)).map((match) => match[1]));

  for (const id of indexed) {
    if (!defined.has(id)) {
      failures.push(`RULE-DOC: TEST_AUTOMATION_STANDARDS.md - RULE-${id} is indexed but has no detailed section.`);
    }
  }
  for (const id of defined) {
    if (!indexed.has(id)) {
      failures.push(`RULE-DOC: TEST_AUTOMATION_STANDARDS.md - RULE-${id} has a detailed section but is missing from the index.`);
    }
  }
}

const files = codeRoots.flatMap((dirName) => walk(path.join(root, dirName)));
for (const file of files) checkSourceFile(file);
checkRuleDocument();

if (advisories.length > 0) {
  console.log(`Standards advisories (${advisories.length}):`);
  for (const advisory of advisories.slice(0, 25)) console.log(`  - ${advisory}`);
  if (advisories.length > 25) console.log(`  ... ${advisories.length - 25} more advisory item(s) not shown.`);
  console.log('');
}

if (failures.length > 0) {
  console.error(`Standards check failed (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log('Standards check passed.');
