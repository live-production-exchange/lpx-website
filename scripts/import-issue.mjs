import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CONTENT_2_0_DIR,
  extractGithubIssue,
  resolveGithubIssue,
  parseFrontMatter,
  extractLeadingMetadataTable,
  formatFrontMatter,
  slugifySegment,
  detectMetadataFromFilename,
  shortenTitle,
  extractH1AndShorten,
  ensureSectionIndex,
  collectMarkdownFiles,
} from './import-v2.mjs';

function printUsage() {
  console.log(`Usage:
  npm run import-issue -- [options]

Options:
  --payload <path>       Read issue JSON payload from file
  --env <VAR_NAME>       Read issue JSON payload from environment variable (default: ISSUE_PAYLOAD)
  --section <name>       Target subsection under content/2.0/ (auto-creates _index.md if missing)
  --weight <number>      Sidebar weight (default: 20)
  --content-dir <dir>    Target content directory (default: content/2.0)
  --unpublish            Remove the published page matching issue_number instead of importing
  --dry-run              Preview inferred front matter and target paths without writing files
  -h, --help             Show this help message`);
}

function parseArgs(argv) {
  const options = {
    payloadPath: null,
    envVar: 'ISSUE_PAYLOAD',
    section: null,
    weight: 20,
    contentDir: CONTENT_2_0_DIR,
    unpublish: false,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--unpublish') {
      options.unpublish = true;
    } else if (arg === '--payload') {
      options.payloadPath = argv[++i] ?? null;
      if (!options.payloadPath) {
        throw new Error('Missing value for --payload.');
      }
    } else if (arg === '--env') {
      options.envVar = argv[++i] ?? '';
      if (!options.envVar) {
        throw new Error('Missing value for --env.');
      }
    } else if (arg === '--section') {
      options.section = argv[++i] ?? null;
    } else if (arg === '--weight') {
      const parsed = Number(argv[++i]);
      if (Number.isNaN(parsed)) {
        throw new Error('Invalid --weight value; expected a number.');
      }
      options.weight = parsed;
    } else if (arg === '--content-dir') {
      const dir = argv[++i] ?? null;
      if (!dir) {
        throw new Error('Missing value for --content-dir.');
      }
      options.contentDir = path.resolve(process.cwd(), dir);
    } else {
      throw new Error(`Unknown or unexpected argument: ${arg}`);
    }
  }

  return options;
}

function findExistingPageByIssue(contentDir, issueNumber) {
  if (!fs.existsSync(contentDir)) return null;
  const files = collectMarkdownFiles(contentDir);
  for (const filePath of files) {
    if (path.basename(filePath).toLowerCase() === '_index.md') continue;
    const raw = fs.readFileSync(filePath, 'utf8');
    const { frontMatter } = parseFrontMatter(raw);
    if (extractGithubIssue(frontMatter.source_issue) === issueNumber) {
      return filePath;
    }
  }
  return null;
}

function reinforceMetadataFromTitle(title, meta) {
  if (!meta.doc_type) {
    if (/\bRFC\b/i.test(title)) meta.doc_type = 'RFC';
    else if (/\bSpecification\b/i.test(title)) meta.doc_type = 'Specification';
    else if (/\bProposal\b/i.test(title)) meta.doc_type = 'Proposal';
  }
  if (!meta.maturity) {
    if (/\bDraft\b/i.test(title)) meta.maturity = 'Draft';
    else if (/\bAlpha\b/i.test(title)) meta.maturity = 'Alpha';
    else if (/\bBeta\b/i.test(title)) meta.maturity = 'Beta';
    else if (/\bFinal\b/i.test(title)) meta.maturity = 'Final';
  }
}

function sanitizeOutputValue(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function writeGithubOutputs(outputPath, data) {
  const lines = [
    `action=${sanitizeOutputValue(data.action)}`,
    `file_path=${sanitizeOutputValue(data.filePath)}`,
    `site_url=${sanitizeOutputValue(data.siteUrl)}`,
    `page_title=${sanitizeOutputValue(data.pageTitle)}`,
    `issue_number=${sanitizeOutputValue(data.issueNumber)}`,
  ];
  fs.appendFileSync(outputPath, `${lines.join('\n')}\n`, 'utf8');
}

function importIssuePayload(payload, options = {}) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid issue payload: expected a JSON object.');
  }

  const issueNumber = extractGithubIssue(payload.issue_number);
  if (issueNumber === null) {
    throw new Error('Invalid or missing issue_number in payload; expected a positive integer.');
  }

  const issueTitle = typeof payload.title === 'string' ? payload.title.trim() : '';
  if (!issueTitle) {
    throw new Error('Invalid or missing title in payload; expected a non-empty string.');
  }

  const rawBody = typeof payload.body === 'string' ? payload.body : '';
  if (!rawBody.trim()) {
    throw new Error('Invalid or missing body in payload; expected non-empty Markdown content.');
  }

  const contentDir = options.contentDir ? path.resolve(options.contentDir) : CONTENT_2_0_DIR;
  const dryRun = Boolean(options.dryRun);
  const defaultWeight = options.weight ?? 20;

  const normalizedBody = rawBody.replace(/\r\n/g, '\n');
  const { frontMatter, body: initialBody } = parseFrontMatter(normalizedBody);

  const fmSection = typeof frontMatter.section === 'string' ? frontMatter.section.trim() : '';
  const fmSlug = typeof frontMatter.slug === 'string' ? frontMatter.slug.trim() : '';

  const hyphenatedTitle = issueTitle.replace(/[\[\]()]/g, ' ').trim().replace(/\s+/g, '-');
  const titleMeta = detectMetadataFromFilename(hyphenatedTitle);
  const shortenedForSlug = shortenTitle(issueTitle, titleMeta.slug)
    .replace(/[\[\]()]/g, ' ')
    .trim()
    .replace(/\s+/g, '-');
  const slugMeta = detectMetadataFromFilename(shortenedForSlug);

  const meta = {
    ...frontMatter,
    doc_type: frontMatter.doc_type ?? titleMeta.doc_type,
    maturity: frontMatter.maturity ?? titleMeta.maturity,
    draft_version: frontMatter.draft_version ?? titleMeta.draft_version,
    weight: frontMatter.weight ?? defaultWeight,
  };
  delete meta.section;
  delete meta.slug;

  const baseSlug = slugifySegment(fmSlug) || slugMeta.slug || titleMeta.slug || `issue-${issueNumber}`;
  const hasH1 = /^#\s+.+$/m.test(initialBody);
  const { fullTitle, shortTitle, body: bodyWithoutH1 } = extractH1AndShorten(initialBody, baseSlug, meta);

  if (hasH1) {
    if (fullTitle && !meta.full_title) {
      meta.full_title = fullTitle;
    }
    meta.title = frontMatter.title || shortTitle;
  } else {
    reinforceMetadataFromTitle(issueTitle, meta);
    meta.full_title = meta.full_title || issueTitle;
    meta.title = frontMatter.title || shortenTitle(issueTitle, baseSlug);
  }

  const sourceFrontMatterIssue = frontMatter.github_issue ?? null;
  delete meta.github_issue;

  const finalBody = extractLeadingMetadataTable(bodyWithoutH1, meta).trimStart();
  const tableIssue = meta.github_issue ?? null;
  meta.source_issue = issueNumber;

  const explicitSection = options.section ? String(options.section).trim() : fmSection;
  const hasExplicitRouting = Boolean(options.section || fmSection || fmSlug);
  const existingPath = hasExplicitRouting ? null : findExistingPageByIssue(contentDir, issueNumber);

  let targetPath;
  if (existingPath) {
    targetPath = existingPath;
  } else if (explicitSection) {
    const sectionSlug = slugifySegment(explicitSection);
    ensureSectionIndex(sectionSlug, dryRun, contentDir);
    targetPath = path.join(contentDir, sectionSlug, `${baseSlug}.md`);
  } else {
    targetPath = path.join(contentDir, `${baseSlug}.md`);
  }

  let existingDestIssue = null;
  if (fs.existsSync(targetPath)) {
    const existingRaw = fs.readFileSync(targetPath, 'utf8');
    const { frontMatter: existingFrontMatter } = parseFrontMatter(existingRaw);
    existingDestIssue = existingFrontMatter.github_issue ?? null;
  }

  const resolvedIssue = resolveGithubIssue({
    tableIssue,
    sourceFrontMatterIssue,
    existingDestIssue,
  });
  if (resolvedIssue !== null) {
    meta.github_issue = resolvedIssue;
  } else {
    delete meta.github_issue;
  }

  const output = formatFrontMatter(meta) + finalBody;
  if (!dryRun) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, output, 'utf8');
  }

  const relDest = path.relative(process.cwd(), targetPath);
  const urlSlug = path
    .relative(contentDir, targetPath)
    .replace(/\\/g, '/')
    .replace(/(?:^|\/)_index\.md$/, '/')
    .replace(/\.md$/, '/');
  const siteUrl = `/2.0/${urlSlug}`.replace(/\/+/g, '/');

  console.log(`\n${dryRun ? '[dry-run] ' : ''}Imported issue #${issueNumber}`);
  console.log(`  -> File:  ${relDest}`);
  console.log(`  -> URL:   ${siteUrl}`);
  console.log(
    `  -> Meta:  title=${JSON.stringify(meta.title)}, doc_type=${meta.doc_type ?? 'none'}, maturity=${meta.maturity ?? 'none'}${meta.draft_version ? ` ${meta.draft_version}` : ''}, source_issue=${meta.source_issue}${meta.github_issue ? `, github_issue=${meta.github_issue}` : ''}`
  );

  return {
    targetPath,
    relDest,
    siteUrl,
    meta,
    issueNumber,
  };
}

function unpublishIssuePayload(payload, options = {}) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid issue payload: expected a JSON object.');
  }

  const issueNumber = extractGithubIssue(payload.issue_number);
  if (issueNumber === null) {
    throw new Error('Invalid or missing issue_number in payload; expected a positive integer.');
  }

  const contentDir = options.contentDir ? path.resolve(options.contentDir) : CONTENT_2_0_DIR;
  const dryRun = Boolean(options.dryRun);
  const existingPath = findExistingPageByIssue(contentDir, issueNumber);

  if (!existingPath) {
    console.log(`\nNo published page found for source_issue #${issueNumber}; nothing to remove.`);
    return {
      removed: false,
      issueNumber,
      targetPath: null,
      relDest: '',
      siteUrl: '',
      pageTitle: typeof payload.title === 'string' ? payload.title.trim() : '',
    };
  }

  const raw = fs.readFileSync(existingPath, 'utf8');
  const { frontMatter } = parseFrontMatter(raw);
  const pageTitle =
    (typeof frontMatter.title === 'string' && frontMatter.title.trim()) ||
    (typeof payload.title === 'string' ? payload.title.trim() : '');

  const relDest = path.relative(process.cwd(), existingPath);
  const urlSlug = path
    .relative(contentDir, existingPath)
    .replace(/\\/g, '/')
    .replace(/(?:^|\/)_index\.md$/, '/')
    .replace(/\.md$/, '/');
  const siteUrl = `/2.0/${urlSlug}`.replace(/\/+/g, '/');

  if (!dryRun) {
    fs.unlinkSync(existingPath);

    const parentDir = path.dirname(existingPath);
    if (path.resolve(parentDir) !== path.resolve(contentDir) && fs.existsSync(parentDir)) {
      const remaining = fs.readdirSync(parentDir);
      if (remaining.length === 0) {
        fs.rmdirSync(parentDir);
      } else if (remaining.length === 1 && remaining[0].toLowerCase() === '_index.md') {
        fs.unlinkSync(path.join(parentDir, remaining[0]));
        fs.rmdirSync(parentDir);
      }
    }
  }

  console.log(`\n${dryRun ? '[dry-run] ' : ''}Unpublished issue #${issueNumber}`);
  console.log(`  -> Removed: ${relDest}`);
  console.log(`  -> URL:     ${siteUrl}`);

  return {
    removed: true,
    issueNumber,
    targetPath: existingPath,
    relDest,
    siteUrl,
    pageTitle,
  };
}

function loadPayload(options) {
  let rawJson;
  if (options.payloadPath) {
    const resolved = path.resolve(process.cwd(), options.payloadPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Payload file not found: ${resolved}`);
    }
    rawJson = fs.readFileSync(resolved, 'utf8');
  } else {
    rawJson = process.env[options.envVar];
    if (!rawJson) {
      throw new Error(`Environment variable ${options.envVar} is empty or not set.`);
    }
  }

  try {
    return JSON.parse(rawJson);
  } catch (err) {
    throw new Error(`Failed to parse JSON payload: ${err.message}`);
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printUsage();
    process.exit(0);
  }

  const payload = loadPayload(options);
  const isUnpublish = options.unpublish || payload?.action === 'unlabeled';

  if (isUnpublish) {
    const result = unpublishIssuePayload(payload, options);
    if (process.env.GITHUB_OUTPUT && !options.dryRun) {
      writeGithubOutputs(process.env.GITHUB_OUTPUT, {
        action: 'unpublish',
        filePath: result.relDest,
        siteUrl: result.siteUrl,
        pageTitle: result.pageTitle,
        issueNumber: result.issueNumber,
      });
    }
    return;
  }

  const result = importIssuePayload(payload, options);

  if (process.env.GITHUB_OUTPUT && !options.dryRun) {
    writeGithubOutputs(process.env.GITHUB_OUTPUT, {
      action: 'publish',
      filePath: result.relDest,
      siteUrl: result.siteUrl,
      pageTitle: result.meta.title,
      issueNumber: result.issueNumber,
    });
  }
}

export { importIssuePayload, unpublishIssuePayload, findExistingPageByIssue };

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}
