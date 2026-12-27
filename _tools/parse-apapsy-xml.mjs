// Custom parser for source/apapsy.xml (bilingual EN/VI Lexonomy XML)
// Converts 22,024 entries directly into data/source.jsonl and data/bilingual.jsonl
// Usage: node _tools/parse-apapsy-xml.mjs
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, resolveRoot } from './lib/config.mjs';
import { writeJsonl, hashEntry } from './lib/jsonl.mjs';

const XML_PATH = resolveRoot('source/apapsy.xml');
const SOURCE_OUT = path.join(DATA_DIR, 'source.jsonl');
const BI_OUT = path.join(DATA_DIR, 'bilingual.jsonl');

const LATIN_SQUARE_TABLE = [
  '| Người tham gia / Participant | Lượt 1 | Lượt 2 | Lượt 3 | Lượt 4 |',
  '| :--- | :---: | :---: | :---: | :---: |',
  '| 1 | A | B | D | C |',
  '| 2 | B | C | A | D |',
  '| 3 | C | D | B | A |',
  '| 4 | D | A | C | B |',
].join('\n');

const LATIN_SQUARE_TABLE_EN = [
  '| Participant | Trial 1 | Trial 2 | Trial 3 | Trial 4 |',
  '| :--- | :---: | :---: | :---: | :---: |',
  '| 1 | A | B | D | C |',
  '| 2 | B | C | A | D |',
  '| 3 | C | D | B | A |',
  '| 4 | D | A | C | B |',
].join('\n');

function decodeXmlEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function unescapeLatex(raw) {
  let s = decodeXmlEntities(raw).replace(/\s+/g, ' ').trim();
  // Strip outer $$...$$ or $...$
  if (s.startsWith('$$') && s.endsWith('$$')) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith('$') && s.endsWith('$')) {
    s = s.slice(1, -1).trim();
  }
  // Collapse double/quadruple backslashes before LaTeX commands & escaped chars
  // e.g. \\\\hat{Y} -> \hat{Y}, \\text{ mV} -> \text{ mV}
  s = s.replace(/\\{2,}([a-zA-Z]+|[{}_%&#,;:!\s\\-])/g, '\\$1');
  // Fix accidental trailing whitespace inside \text{ mV} if desired (leave valid)
  return s.trim();
}

function inlineXmlToMd(lineHtml, isVi) {
  let s = lineHtml;

  // Replace <equation>...</equation>
  s = s.replace(/<equation[^>]*>([\s\S]*?)<\/equation>/g, (_, inner) => {
    const tex = unescapeLatex(inner);
    return tex ? `\n\n$$\n${tex}\n$$\n\n` : '';
  });

  // Replace <math>...</math>
  s = s.replace(/<math[^>]*>([\s\S]*?)<\/math>/g, (_, inner) => {
    const tex = unescapeLatex(inner);
    if (!tex) return '';
    // Keep inline math clean
    return `$${tex}$`;
  });

  // Replace <image>...</image>
  s = s.replace(/<image[^>]*>([\s\S]*?)<\/image>/g, (_, inner) => {
    const label = inner.trim();
    if (/thisisgraph/i.test(label)) {
      return '\n\n' + (isVi ? LATIN_SQUARE_TABLE : LATIN_SQUARE_TABLE_EN) + '\n\n';
    }
    return '';
  });

  // Convert <b>...</b> and <i>...</i>
  s = s.replace(/<b[^>]*>([\s\S]*?)<\/b>/g, (_, inner) => {
    const t = inner.replace(/\s+/g, ' ').trim();
    return t ? `**${t}**` : '';
  });
  s = s.replace(/<i[^>]*>([\s\S]*?)<\/i>/g, (_, inner) => {
    const t = inner.replace(/\s+/g, ' ').trim();
    return t ? `*${t}*` : '';
  });

  // Strip any remaining unknown tags
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeXmlEntities(s);

  // Normalize spaces around punctuation/markdown
  s = s.replace(/[ \t\r\n]+/g, ' ').trim();
  // Clean up redundant spaces before punctuation
  s = s.replace(/\s+([.,;:!?])/g, '$1');
  // Preserve block breaks created by equation/table & fix duplicated outer $...$ around <math>
  s = s.replace(/\$\s+\$([^$]+)\$\s+\$/g, '$$$1$');
  s = s.replace(/\$\\text\{GABA\}_\$\s*\$\\text\{A\}\$/g, '$\\text{GABA}_{\\text{A}}$');
  s = s.replace(/([^\s$])_\$\s*\$([^$]+)\$/g, '$1_{$2}$');

  return s.normalize('NFC');
}

function sectionToMd(sectionXml, isVi) {
  const lines = [];
  const lineRe = /<line[^>]*>([\s\S]*?)<\/line>/g;
  let m;
  while ((m = lineRe.exec(sectionXml)) !== null) {
    const raw = m[1];
    // Handle pure display equation line
    if (/^\s*<equation[^>]*>[\s\S]*?<\/equation>\s*$/.test(raw)) {
      const inner = raw.match(/<equation[^>]*>([\s\S]*?)<\/equation>/)[1];
      const tex = unescapeLatex(inner);
      if (tex) lines.push(`$$\n${tex}\n$$`);
      continue;
    }
    // Handle pure image line
    if (/^\s*<image[^>]*>[\s\S]*?<\/image>\s*$/.test(raw)) {
      const inner = raw.match(/<image[^>]*>([\s\S]*?)<\/image>/)[1].trim();
      if (/thisisgraph/i.test(inner)) {
        lines.push(isVi ? LATIN_SQUARE_TABLE : LATIN_SQUARE_TABLE_EN);
      }
      continue;
    }
    const md = inlineXmlToMd(raw, isVi);
    if (md) lines.push(md);
  }

  // Fallback if no <line> tags
  if (lines.length === 0 && sectionXml.trim()) {
    const md = inlineXmlToMd(sectionXml, isVi);
    if (md) lines.push(md);
  }

  return lines.join('\n\n').trim();
}

function firstBold(sectionXml) {
  const m = sectionXml.match(/<b[^>]*>([\s\S]*?)<\/b>/);
  if (!m) return '';
  return decodeXmlEntities(m[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

function normCmp(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const SEP_RE = /<line[^>]*>\s*\$\$\\+star\\+qquad\\+star\\+qquad\\+star\$\$\s*<\/line>/;

function main() {
  if (!fs.existsSync(XML_PATH)) {
    console.error(`FATAL: Missing ${XML_PATH}`);
    process.exit(1);
  }
  const xml = fs.readFileSync(XML_PATH, 'utf8');
  const entryRe = /<entry\b[^>]*lxnm:id="([^"]+)"[^>]*>([\s\S]*?)<\/entry>/g;

  const sourceRecords = [];
  const biRecords = [];
  const usedIds = new Set();
  let missingSep = 0;
  let emptyVi = 0;

  let m;
  while ((m = entryRe.exec(xml)) !== null) {
    let id = `apa-${m[1]}`;
    if (usedIds.has(id)) {
      let k = 2;
      while (usedIds.has(`${id}-${k}`)) k++;
      id = `${id}-${k}`;
    }
    usedIds.add(id);

    const body = m[2];
    const hwRaw = decodeXmlEntities((body.match(/<headword[^>]*>([\s\S]*?)<\/headword>/) || [])[1] || '')
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .trim();
    const defRaw = (body.match(/<definition[^>]*>([\s\S]*?)<\/definition>/) || [])[1] || '';

    const parts = defRaw.split(SEP_RE);
    if (parts.length < 2) missingSep++;
    const enXml = parts[0] || '';
    const viXml = parts.slice(1).join('\n') || '';

    const enBold = firstBold(enXml);
    const hw = enBold && normCmp(enBold) === normCmp(hwRaw) ? enBold : hwRaw;

    const viBold = firstBold(viXml).normalize('NFC');
    const vi = viBold || hw;

    const enMd = sectionToMd(enXml, false);
    const viMd = sectionToMd(viXml, true);
    if (!viMd) emptyVi++;

    const sourceHash = hashEntry(hw, enMd);

    sourceRecords.push({
      id,
      hw,
      enMd,
      sourceHash,
    });
    biRecords.push({
      id,
      hw,
      enMd,
      vi,
      viMd,
      status: 'translated',
      sourceHash,
    });
  }

  writeJsonl(SOURCE_OUT, sourceRecords);
  writeJsonl(BI_OUT, biRecords);

  console.log(`Parsed ${sourceRecords.length} entries from source/apapsy.xml`);
  console.log(`  missingSep=${missingSep}, emptyVi=${emptyVi}`);
  console.log(`  wrote ${SOURCE_OUT}`);
  console.log(`  wrote ${BI_OUT}`);
}

main();
