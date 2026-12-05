import { Fragment, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { HtmlChart, HtmlChartPlaceholder } from '@/components/assistant/html-chart';
import { AppColors } from '@/constants/theme';

/**
 * The markdown the agent writes in chat: paragraphs, headings, bullet and
 * numbered lists, code blocks, tables, and inline **bold**, *italic* and
 * `code`. A fenced `html` block is rendered (the agent's charts). Anything
 * else shows as plain text.
 */
export function Markdown({ text }: { text: string }) {
  return <View style={styles.root}>{blocks(text).map((block, i) => renderBlock(block, i))}</View>;
}

type Block =
  | { kind: 'paragraph'; text: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; items: { marker: string; text: string }[] }
  | { kind: 'code'; lang: string; text: string; closed: boolean }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'rule' };

function blocks(text: string): Block[] {
  const lines = text.replace(/\r/g, '').split('\n');
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim().toLowerCase();
      // A fence indented under a list item: its lines carry the same indent.
      const indent = new RegExp(`^ {0,${line.length - line.trimStart().length}}`);
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith('```'); i++) body.push(lines[i].replace(indent, ''));
      const closed = i < lines.length;
      i++;
      out.push({ kind: 'code', lang, text: body.join('\n'), closed });
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      out.push({ kind: 'heading', level: heading[1].length, text: heading[2] });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push({ kind: 'rule' });
      i++;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const header = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
      out.push({ kind: 'table', header, rows });
      continue;
    }
    const item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      const ordered = /\d/.test(item[1]);
      const items: { marker: string; text: string }[] = [];
      while (i < lines.length) {
        const next = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (next && /\d/.test(next[1]) === ordered) {
          items.push({ marker: ordered ? next[1].replace(')', '.') : '•', text: next[2] });
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && !lines[i].trim().startsWith('```') && items.length) {
          items[items.length - 1].text += ` ${lines[i].trim()}`;
        } else break;
        i++;
      }
      out.push({ kind: 'list', ordered, items });
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*([-*+]|\d+[.)])\s)/.test(lines[i])) {
      paragraph.push(lines[i].trim());
      i++;
    }
    if (!paragraph.length) paragraph.push(lines[i++].trim()); // never stall on an odd line
    out.push({ kind: 'paragraph', text: paragraph.join('\n') });
  }
  return out;
}

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function renderBlock(block: Block, key: number): ReactNode {
  switch (block.kind) {
    case 'paragraph':
      return (
        <Text key={key} selectable style={styles.text}>
          {inline(block.text)}
        </Text>
      );
    case 'heading':
      return (
        <Text key={key} selectable style={[styles.text, block.level <= 2 ? styles.h1 : styles.h3]}>
          {inline(block.text)}
        </Text>
      );
    case 'rule':
      return <View key={key} style={styles.rule} />;
    case 'code':
      if (block.lang === 'html') return block.closed ? <HtmlChart html={block.text} key={key} /> : <HtmlChartPlaceholder key={key} />;
      return (
        <ScrollView horizontal key={key} showsHorizontalScrollIndicator={false} style={styles.codeBlock}>
          <Text selectable style={styles.codeBlockText}>
            {block.text}
          </Text>
        </ScrollView>
      );
    case 'list':
      return (
        <View key={key} style={styles.list}>
          {block.items.map((item, i) => (
            <View key={i} style={styles.item}>
              <Text style={[styles.text, styles.marker, block.ordered && styles.number]}>{item.marker}</Text>
              <Text selectable style={[styles.text, styles.itemText]}>
                {inline(item.text)}
              </Text>
            </View>
          ))}
        </View>
      );
    case 'table':
      return (
        <ScrollView horizontal key={key} showsHorizontalScrollIndicator={false} style={styles.table}>
          <View>
            {[block.header, ...block.rows].map((row, r) => (
              <View key={r} style={[styles.row, r === 0 && styles.headerRow]}>
                {block.header.map((_, c) => (
                  <Text
                    key={c}
                    selectable
                    style={[styles.cell, r === 0 && styles.headerCell, isNumber(row[c]) && styles.numberCell]}>
                    {inline(row[c] ?? '')}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
  }
}

/** **bold**, *italic* / _italic_, `code`. */
function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const pattern = /(\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const key = `${match.index}`;
    if (match[2] ?? match[3]) parts.push(<Text key={key} style={styles.bold}>{inline(match[2] ?? match[3])}</Text>);
    else if (match[4]) parts.push(<Text key={key} style={styles.code}>{match[4]}</Text>);
    else parts.push(<Text key={key} style={styles.italic}>{match[5] ?? match[6]}</Text>);
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts.map((part, i) => (typeof part === 'string' ? <Fragment key={`t${i}`}>{part}</Fragment> : part));
}

function isNumber(cell: string | undefined) {
  return Boolean(cell && /^[-−+]?\s*(S\$|USD|\$)?\s*[\d,.]+%?$/.test(cell.replace(/\*/g, '').trim()));
}

const styles = StyleSheet.create({
  root: { gap: 12 },
  text: { color: AppColors.text, fontSize: 16, lineHeight: 24 },
  h1: { fontSize: 19, fontWeight: '700', letterSpacing: -0.3, lineHeight: 26, marginTop: 4 },
  h3: { fontSize: 16, fontWeight: '700' },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  code: { backgroundColor: AppColors.surfaceElevated, borderRadius: 4, fontFamily: 'Menlo', fontSize: 14 },
  rule: { backgroundColor: AppColors.border, height: StyleSheet.hairlineWidth, marginVertical: 4 },
  codeBlock: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  codeBlockText: { color: AppColors.text, fontFamily: 'Menlo', fontSize: 13, lineHeight: 19, padding: 12 },
  list: { gap: 6 },
  item: { flexDirection: 'row', gap: 8, paddingRight: 4 },
  marker: { color: AppColors.textTertiary, minWidth: 12 },
  number: { fontVariant: ['tabular-nums'], minWidth: 20 },
  itemText: { flex: 1 },
  table: { borderColor: AppColors.border, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  row: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row' },
  headerRow: { backgroundColor: AppColors.surface, borderTopWidth: 0 },
  cell: { color: AppColors.text, fontSize: 14, lineHeight: 19, minWidth: 96, paddingHorizontal: 12, paddingVertical: 9 },
  headerCell: { color: AppColors.textSecondary, fontSize: 13, fontWeight: '600' },
  numberCell: { fontVariant: ['tabular-nums'], textAlign: 'right' },
});
