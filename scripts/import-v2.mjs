import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTENT_2_0_DIR = path.resolve(process.cwd(), 'content', '2.0');

function printUsage() {
  console.log(`Usage:
  npm run import-v2 -- <source-file-or-dir> [options]

Options:
  --section <name>       Target subsection under content/2.0/ (auto-creates _index.md if missing)
  --title "<text>"       Override the inferred short page title
  --weight <number>      Sidebar weight (default: 20; About LPX is 100)
  --github-issue <n>     GitHub issue number in lpx-tasks to enable RFC comments
  --dry-run              Preview inferred front matter and target paths without writing files
  -h, --help             Show this help message`);
}

function extractGithubIssue(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw > 0 ? raw : null;
  }
  const str = String(raw).trim();
  if (!str) return null;

  const plainMatch = str.match(/^#?(\d+)$/);
  if (plainMatch) {
    const num = Number.parseInt(plainMatch[1], 10);
    return num > 0 ? num : null;
  }

  const urlMatch = str.match(/^https?:\/\/github\.com\/[^/]+\/[^/]+\/issues\/(\d+)(?:[/?#].*)?$/i);
  if (urlMatch) {
    const num = Number.parseInt(urlMatch[1], 10);
    return num > 0 ? num : null;
  }

  return null;
}

function resolveGithubIssue({ cliIssue = null, tableIssue = null, sourceFrontMatterIssue = null, existingDestIssue = null }) {
  return (
    extractGithubIssue(cliIssue) ??
    extractGithubIssue(tableIssue) ??
    extractGithubIssue(sourceFrontMatterIssue) ??
    extractGithubIssue(existingDestIssue) ??
    null
  );
}

function parseArgs(argv) {
  const options = {
    source: null,
    section: null,
    title: null,
    weight: 20,
    githubIssue: null,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--section') {
      options.section = argv[++i] ?? null;
    } else if (arg === '--title') {
      options.title = argv[++i] ?? null;
    } else if (arg === '--weight') {
      const parsed = Number(argv[++i]);
      if (Number.isNaN(parsed)) {
        throw new Error('Invalid --weight value; expected a number.');
      }
      options.weight = parsed;
    } else if (arg === '--github-issue') {
      const parsed = extractGithubIssue(argv[++i]);
      if (parsed === null) {
        throw new Error('Invalid --github-issue value; expected a positive integer.');
      }
      options.githubIssue = parsed;
    } else if (!arg.startsWith('-') && !options.source) {
      options.source = arg;
    } else {
      throw new Error(`Unknown or unexpected argument: ${arg}`);
    }
  }

  return options;
}

const ACRONYM_MAP = {
  rfc: 'RFC',
  rfcs: 'RFCs',
  api: 'API',
  apis: 'APIs',
  lpx: 'LPX',
  adr: 'ADR',
  adrs: 'ADRs',
};

function toTitleCase(slug) {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => {
      const lower = word.toLowerCase();
      if (ACRONYM_MAP[lower]) return ACRONYM_MAP[lower];
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

function slugifySegment(value) {
  return value
    .toLowerCase()
    .replace(/[_\s]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function parseFrontMatter(raw) {
  const normalized = raw.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { frontMatter: {}, body: normalized };
  }

  const frontMatter = {};
  for (const line of match[1].split('\n')) {
    const kv = line.match(/^([A-Za-z0-9_]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    let val = kv[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    } else if (/^\d+$/.test(val)) {
      val = Number(val);
    }
    frontMatter[key] = val;
  }

  return { frontMatter, body: match[2] };
}

function detectMetadataFromFilename(fileName) {
  const base = path.basename(fileName, path.extname(fileName));
  const tokens = base.toLowerCase().split(/[_-]+/).filter(Boolean);

  let doc_type = null;
  let maturity = null;
  let draft_version = null;

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (!doc_type) {
      if (tok === 'rfc') doc_type = 'RFC';
      else if (tok === 'spec' || tok === 'specification') doc_type = 'Specification';
      else if (tok === 'adr') doc_type = 'ADR';
      else if (tok === 'proposal') doc_type = 'Proposal';
    }
    if (!maturity) {
      if (tok === 'draft') {
        maturity = 'Draft';
        const next = tokens[i + 1];
        if (next && /^\d+$/.test(next)) {
          draft_version = next;
        }
      } else if (/^draft\d+$/.test(tok)) {
        maturity = 'Draft';
        draft_version = tok.slice(5);
      } else if (tok === 'alpha') {
        maturity = 'Alpha';
      } else if (tok === 'beta') {
        maturity = 'Beta';
      } else if (tok === 'rc') {
        maturity = 'Release Candidate';
      } else if (tok === 'final') {
        maturity = 'Final';
      }
    }
  }

  // Build a clean slug by stripping org prefixes and doc-type/maturity tokens
  const strippedTokens = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (i === 0 && (tok === 'lpx' || tok === 'dpp')) continue;
    if (['rfc', 'spec', 'specification', 'proposal', 'adr', 'alpha', 'beta', 'rc', 'final'].includes(tok)) {
      continue;
    }
    if (tok === 'draft' || /^draft\d+$/.test(tok)) {
      if (tok === 'draft' && tokens[i + 1] && /^\d+$/.test(tokens[i + 1])) {
        i += 1;
      }
      continue;
    }
    if (/^v\d+(?:\.\d+)?$/.test(tok)) continue;
    strippedTokens.push(tok);
  }

  const slug = slugifySegment(strippedTokens.join('-')) || slugifySegment(base);
  return { slug, doc_type, maturity, draft_version };
}

function shortenTitle(fullTitle, fallbackSlug) {
  let shortened = fullTitle
    .replace(/^(?:Live Production Exchange\s*\(LPX\)|Live Production Exchange|DPP\s+LPX|LPX)\s*[:\-–—]?\s*/i, '')
    .trim();

  const trailingPattern = /\s*[:\-–—]?\s*(?:RFC|Draft(?:\s*\d+)?|Specification|Spec|Proposal|v\d+(?:\.\d+)?|2\.0)\s*$/i;
  while (trailingPattern.test(shortened)) {
    const next = shortened.replace(trailingPattern, '').trim();
    if (next === shortened) break;
    shortened = next;
  }

  return shortened || toTitleCase(fallbackSlug);
}

function extractH1AndShorten(body, slug, meta) {
  const lines = body.split('\n');
  let h1Index = -1;
  let fullTitle = null;

  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^#\s+(.+?)\s*$/);
    if (match) {
      h1Index = i;
      fullTitle = match[1].trim();
      break;
    }
  }

  if (h1Index === -1) {
    return {
      fullTitle: meta.full_title || null,
      shortTitle: toTitleCase(slug),
      body,
    };
  }

  // Reinforce doc_type / maturity from H1 if not already detected
  if (!meta.doc_type) {
    if (/\bRFC\b/i.test(fullTitle)) meta.doc_type = 'RFC';
    else if (/\bSpecification\b/i.test(fullTitle)) meta.doc_type = 'Specification';
    else if (/\bProposal\b/i.test(fullTitle)) meta.doc_type = 'Proposal';
  }
  if (!meta.maturity) {
    if (/\bDraft\b/i.test(fullTitle)) meta.maturity = 'Draft';
    else if (/\bAlpha\b/i.test(fullTitle)) meta.maturity = 'Alpha';
    else if (/\bBeta\b/i.test(fullTitle)) meta.maturity = 'Beta';
    else if (/\bFinal\b/i.test(fullTitle)) meta.maturity = 'Final';
  }

  const removeCount = lines[h1Index + 1] !== undefined && lines[h1Index + 1].trim() === '' ? 2 : 1;
  lines.splice(h1Index, removeCount);

  return {
    fullTitle,
    shortTitle: shortenTitle(fullTitle, slug),
    body: lines.join('\n'),
  };
}

function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function inferMaturityFromText(text) {
  const lower = text.toLowerCase();
  if (lower.includes('draft')) return 'Draft';
  if (lower.includes('alpha')) return 'Alpha';
  if (lower.includes('beta')) return 'Beta';
  if (lower.includes('final') || lower.includes('approved')) return 'Final';
  if (lower.includes('deprecated')) return 'Deprecated';
  return null;
}

function extractLeadingMetadataTable(body, meta) {
  const lines = body.split('\n');
  let start = 0;
  while (start < lines.length && lines[start].trim() === '') {
    start += 1;
  }

  if (start + 2 >= lines.length) return body;
  if (!lines[start].trim().startsWith('|')) return body;

  const headerCells = splitTableRow(lines[start]);
  const sepCells = splitTableRow(lines[start + 1]);
  const isSeparator = sepCells.length === 2 && sepCells.every((c) => /^:?-{2,}:?$/.test(c));
  if (headerCells.length !== 2 || !isSeparator) return body;

  const rows = [];
  let end = start + 2;
  while (end < lines.length && lines[end].trim().startsWith('|')) {
    const cells = splitTableRow(lines[end]);
    if (cells.length === 2) {
      rows.push(cells);
      end += 1;
    } else {
      break;
    }
  }

  if (rows.length === 0) return body;

  const knownKeys = new Set(['status', 'purpose', 'feedback requested', 'github issue', 'issue']);
  const headerLower = headerCells.map((h) => h.toLowerCase());
  const looksLikeMetaHeader = headerLower[0] === 'field' || headerLower[0] === 'property' || headerLower[0] === 'metadata';
  const hasKnownKey = rows.some(([k]) => knownKeys.has(k.toLowerCase()));

  if (!looksLikeMetaHeader && !hasKnownKey) return body;

  for (const [rawKey, rawVal] of rows) {
    const key = rawKey.toLowerCase();
    if (key === 'status' && rawVal) {
      meta.status = rawVal;
      if (!meta.maturity) {
        meta.maturity = inferMaturityFromText(rawVal);
      }
    } else if (key === 'purpose' && rawVal) {
      meta.purpose = rawVal;
      if (!meta.description) meta.description = rawVal;
    } else if (key === 'feedback requested' && rawVal) {
      meta.feedback_requested = rawVal;
    } else if ((key === 'github issue' || key === 'issue') && rawVal) {
      const parsedIssue = extractGithubIssue(rawVal);
      if (parsedIssue !== null) {
        meta.github_issue = parsedIssue;
      }
    }
  }

  while (end < lines.length && lines[end].trim() === '') {
    end += 1;
  }
  lines.splice(start, end - start);
  return lines.join('\n').replace(/^\n+/, '');
}

function formatYamlValue(value) {
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  const str = String(value);
  if (
    /[:#\[\]{}&*!|>'"%@`\n]/.test(str) ||
    /^(?:true|false|null|~|-?\d+(?:\.\d+)?)$/i.test(str) ||
    str.trim() !== str ||
    str === ''
  ) {
    return JSON.stringify(str);
  }
  return str;
}

function formatFrontMatter(meta) {
  const preferredOrder = [
    'title',
    'full_title',
    'description',
    'doc_type',
    'maturity',
    'draft_version',
    'status',
    'purpose',
    'feedback_requested',
    'github_issue',
    'weight',
  ];

  const lines = ['---'];
  const seen = new Set();

  for (const key of preferredOrder) {
    if (meta[key] !== undefined && meta[key] !== null && meta[key] !== '') {
      lines.push(`${key}: ${formatYamlValue(meta[key])}`);
      seen.add(key);
    }
  }

  for (const [key, val] of Object.entries(meta)) {
    if (!seen.has(key) && val !== undefined && val !== null && val !== '') {
      lines.push(`${key}: ${formatYamlValue(val)}`);
    }
  }

  lines.push('---', '');
  return lines.join('\n');
}

function collectMarkdownFiles(dirPath) {
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectMarkdownFiles(fullPath));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      if (entry.name.toLowerCase() === 'readme.md') continue;
      results.push(fullPath);
    }
  }
  return results;
}

function ensureSectionIndex(sectionSlug, dryRun, contentDir = CONTENT_2_0_DIR) {
  const sectionDir = path.join(contentDir, sectionSlug);
  const indexPath = path.join(sectionDir, '_index.md');
  if (fs.existsSync(indexPath)) return;

  const sectionTitle = toTitleCase(sectionSlug);
  const content = `---\ntitle: ${formatYamlValue(sectionTitle)}\nweight: 20\n---\n`;
  if (!dryRun) {
    fs.mkdirSync(sectionDir, { recursive: true });
    fs.writeFileSync(indexPath, content, 'utf8');
  }
  console.log(`${dryRun ? '[dry-run] Would create' : 'Created'} section index: ${path.relative(process.cwd(), indexPath)}`);
}

function resolveDestination(sourceFile, rootSource, isDir, options, slug) {
  if (isDir) {
    const relDir = path.relative(rootSource, path.dirname(sourceFile));
    const segments = relDir
      .split(path.sep)
      .filter((s) => s && s !== '.')
      .map(slugifySegment)
      .filter(Boolean);

    if (options.section) {
      segments.unshift(slugifySegment(options.section));
    }

    // Avoid redundant nested paths like subscriptions/subscriptions.md
    if (segments.length > 0 && segments[segments.length - 1] === slug) {
      segments.pop();
    }

    const targetDir = path.join(CONTENT_2_0_DIR, ...segments);
    return {
      targetPath: path.join(targetDir, `${slug}.md`),
      sectionsToEnsure: segments,
    };
  }

  if (options.section) {
    const sectionSlug = slugifySegment(options.section);
    return {
      targetPath: path.join(CONTENT_2_0_DIR, sectionSlug, `${slug}.md`),
      sectionsToEnsure: [sectionSlug],
    };
  }

  return {
    targetPath: path.join(CONTENT_2_0_DIR, `${slug}.md`),
    sectionsToEnsure: [],
  };
}

function processFile(sourceFile, rootSource, isDir, options) {
  const raw = fs.readFileSync(sourceFile, 'utf8');
  const { frontMatter, body: initialBody } = parseFrontMatter(raw);
  const fileMeta = detectMetadataFromFilename(sourceFile);

  const meta = {
    ...frontMatter,
    doc_type: frontMatter.doc_type ?? fileMeta.doc_type,
    maturity: frontMatter.maturity ?? fileMeta.maturity,
    draft_version: frontMatter.draft_version ?? fileMeta.draft_version,
    weight: frontMatter.weight ?? options.weight,
  };

  const { fullTitle, shortTitle, body: bodyWithoutH1 } = extractH1AndShorten(initialBody, fileMeta.slug, meta);
  if (fullTitle && !meta.full_title) {
    meta.full_title = fullTitle;
  }
  meta.title = options.title || frontMatter.title || shortTitle;

  const sourceFrontMatterIssue = frontMatter.github_issue ?? null;
  delete meta.github_issue;

  const finalBody = extractLeadingMetadataTable(bodyWithoutH1, meta).trimStart();
  const tableIssue = meta.github_issue ?? null;
  const { targetPath, sectionsToEnsure } = resolveDestination(sourceFile, rootSource, isDir, options, fileMeta.slug);

  let existingDestIssue = null;
  if (fs.existsSync(targetPath)) {
    const existingRaw = fs.readFileSync(targetPath, 'utf8');
    const { frontMatter: existingFrontMatter } = parseFrontMatter(existingRaw);
    existingDestIssue = existingFrontMatter.github_issue ?? null;
  }

  const resolvedIssue = resolveGithubIssue({
    cliIssue: options.githubIssue,
    tableIssue,
    sourceFrontMatterIssue,
    existingDestIssue,
  });
  if (resolvedIssue !== null) {
    meta.github_issue = resolvedIssue;
  }

  for (const sec of sectionsToEnsure) {
    ensureSectionIndex(sec, options.dryRun);
  }

  const output = formatFrontMatter(meta) + finalBody;
  if (!options.dryRun) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, output, 'utf8');
  }

  const relDest = path.relative(process.cwd(), targetPath);
  const urlSlug = path
    .relative(CONTENT_2_0_DIR, targetPath)
    .replace(/\\/g, '/')
    .replace(/(?:^|\/)_index\.md$/, '/')
    .replace(/\.md$/, '/');
  const siteUrl = `/2.0/${urlSlug}`.replace(/\/+/g, '/');

  console.log(`\n${options.dryRun ? '[dry-run] ' : ''}Imported: ${sourceFile}`);
  console.log(`  -> File:  ${relDest}`);
  console.log(`  -> URL:   ${siteUrl}`);
  console.log(`  -> Meta:  title=${JSON.stringify(meta.title)}, doc_type=${meta.doc_type ?? 'none'}, maturity=${meta.maturity ?? 'none'}${meta.draft_version ? ` ${meta.draft_version}` : ''}${meta.github_issue ? `, github_issue=${meta.github_issue}` : ''}`);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || !options.source) {
    printUsage();
    process.exit(options.help ? 0 : 1);
  }

  const resolvedSource = path.resolve(process.cwd(), options.source);
  if (!fs.existsSync(resolvedSource)) {
    throw new Error(`Source path not found: ${resolvedSource}`);
  }

  const stat = fs.statSync(resolvedSource);
  if (stat.isDirectory()) {
    const files = collectMarkdownFiles(resolvedSource);
    if (files.length === 0) {
      console.log('No Markdown files found in directory.');
      return;
    }
    for (const file of files) {
      processFile(file, resolvedSource, true, options);
    }
  } else {
    processFile(resolvedSource, resolvedSource, false, options);
  }
}

export {
  CONTENT_2_0_DIR,
  extractGithubIssue,
  resolveGithubIssue,
  parseFrontMatter,
  extractLeadingMetadataTable,
  formatFrontMatter,
  toTitleCase,
  slugifySegment,
  detectMetadataFromFilename,
  shortenTitle,
  extractH1AndShorten,
  ensureSectionIndex,
  collectMarkdownFiles,
};

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}
