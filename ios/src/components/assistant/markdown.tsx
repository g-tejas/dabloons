import Ionicons from '@expo/vector-icons/Ionicons';
import { lexer, type Token, type Tokens } from 'marked';
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import { Linking, ScrollView, type StyleProp, StyleSheet, Text, TextInput, type TextStyle, View } from 'react-native';

import { HtmlChart, HtmlChartPlaceholder } from '@/components/assistant/html-chart';
import { InteractiveReply, type SendReply } from '@/components/assistant/interactive-reply';
import { AppColors, Numerals } from '@/constants/theme';

/**
 * The markdown the agent writes in chat, parsed by `marked` and drawn with
 * native views: paragraphs, headings, lists (nested, numbered, tasks),
 * quotes, code, tables, rules, and inline bold, italic, strikethrough, code
 * and links. `html` is a chart; only the current answer can offer a `ui` reply.
 */
export function Markdown({ text, onReply }: { text: string; onReply?: SendReply }) {
  const tokens = useMemo(() => lexer(text.replace(/\r/g, '')), [text]);
  return <View style={styles.root}>{tokens.map((token, i) => renderBlock(token, i, onReply))}</View>;
}

function renderBlock(token: Token, key: number, onReply?: SendReply): ReactNode {
  switch (token.type) {
    case 'space':
    case 'def':
      return null;
    case 'paragraph':
      return <Prose key={key} style={styles.text} tokens={token.tokens} />;
    case 'text':
      return token.tokens ? (
        <Prose key={key} style={styles.text} tokens={token.tokens} />
      ) : (
        <Prose key={key} style={styles.text} text={decode(token.text)} />
      );
    case 'heading':
      return <Prose heading key={key} style={[styles.text, token.depth <= 2 ? styles.h1 : styles.h3]} tokens={token.tokens} />;
    case 'hr':
      return <View key={key} style={styles.rule} />;
    case 'blockquote':
      return (
        <View key={key} style={styles.quote}>
          {(token.tokens ?? []).map((child, i) => renderBlock(child, i, onReply))}
        </View>
      );
    case 'list':
      return <List key={key} onReply={onReply} token={token as Tokens.List} />;
    case 'table':
      return <Table key={key} token={token as Tokens.Table} />;
    case 'code':
      if (token.lang?.trim().toLowerCase() === 'ui') {
        if (!onReply) return null;
        if (!closedFence(token.raw) || !token.text.trim()) {
          return <Text key={key} style={styles.text}>Reply in the chat instead.</Text>;
        }
        return <InteractiveReply html={token.text} key={key} onReply={onReply} />;
      }
      if (token.lang?.trim().toLowerCase() === 'html') {
        return closedFence(token.raw) ? <HtmlChart html={token.text} key={key} /> : <HtmlChartPlaceholder key={key} />;
      }
      return (
        <ScrollView horizontal key={key} showsHorizontalScrollIndicator={false} style={styles.codeBlock}>
          <Text selectable style={styles.codeBlockText}>
            {token.text}
          </Text>
        </ScrollView>
      );
    default:
      // Raw HTML outside a fence, or anything new: its text.
      return 'text' in token && token.text ? (
        <Text key={key} selectable style={styles.text}>
          {token.text}
        </Text>
      ) : null;
  }
}

/**
 * Text to read and select like any iOS text: holding a word selects it,
 * with handles to drag over the rest. React Native's `selectable` Text can
 * only copy a whole block, so this is a read-only TextInput (a UITextView)
 * holding the text as styled spans. A block with a link stays Text, so the
 * link can be tapped.
 */
export function Prose({ tokens, text, style, heading = false }: { tokens?: Token[]; text?: string; style: StyleProp<TextStyle>; heading?: boolean }) {
  const content = tokens ? inline(tokens) : text;
  if (tokens && hasLink(tokens)) {
    return (
      <Text accessibilityRole={heading ? 'header' : undefined} selectable style={style}>
        {content}
      </Text>
    );
  }
  return (
    <TextInput
      accessibilityRole={heading ? 'header' : undefined}
      editable={false}
      multiline
      scrollEnabled={false}
      selectionColor={AppColors.warning}
      style={[style, styles.prose]}>
      {content}
    </TextInput>
  );
}

function hasLink(tokens: Token[]): boolean {
  return tokens.some((token) => token.type === 'link' || ('tokens' in token && token.tokens ? hasLink(token.tokens) : false));
}

/** A fence is closed when its last line is the closing ``` (an unclosed one is still streaming in). */
function closedFence(raw: string) {
  const lines = raw.trimEnd().split('\n');
  return lines.length > 1 && /^\s*(`{3,}|~{3,})\s*$/.test(lines[lines.length - 1]);
}

function List({ token, onReply }: { token: Tokens.List; onReply?: SendReply }) {
  const start = typeof token.start === 'number' ? token.start : 1;
  return (
    <View style={styles.list}>
      {token.items.map((item, i) => (
        <View key={i} style={styles.item}>
          {item.task ? (
            <Ionicons
              color={item.checked ? AppColors.positive : AppColors.textTertiary}
              name={item.checked ? 'checkmark-circle' : 'ellipse-outline'}
              size={17}
              style={styles.task}
            />
          ) : (
            <Text style={[styles.text, styles.marker, token.ordered && styles.number]}>{token.ordered ? `${start + i}.` : '•'}</Text>
          )}
          <View style={[styles.itemBody, item.loose && styles.itemLoose]}>
            {item.tokens.filter((child) => child.type !== 'checkbox').map((child, index) => renderBlock(child, index, onReply))}
          </View>
        </View>
      ))}
    </View>
  );
}

/** Inline tokens as nested Text: bold, italic, strikethrough, code, links. */
function inline(tokens: Token[] | undefined): ReactNode[] {
  return (tokens ?? []).map((token, i) => {
    switch (token.type) {
      case 'text':
        return token.tokens ? <Fragment key={i}>{inline(token.tokens)}</Fragment> : <Fragment key={i}>{decode(token.text)}</Fragment>;
      case 'escape':
        return <Fragment key={i}>{token.text}</Fragment>;
      case 'strong':
        return (
          <Text key={i} style={styles.bold}>
            {inline(token.tokens)}
          </Text>
        );
      case 'em':
        return (
          <Text key={i} style={styles.italic}>
            {inline(token.tokens)}
          </Text>
        );
      case 'del':
        return (
          <Text key={i} style={styles.del}>
            {inline(token.tokens)}
          </Text>
        );
      case 'codespan':
        return (
          <Text key={i} style={styles.code}>
            {decode(token.text)}
          </Text>
        );
      case 'br':
        return <Fragment key={i}>{'\n'}</Fragment>;
      case 'link': {
        const href = (token as Tokens.Link).href;
        const safe = /^(https?:|mailto:|dabloons:)/i.test(href);
        return (
          <Text
            accessibilityRole={safe ? 'link' : undefined}
            key={i}
            onPress={safe ? () => void Linking.openURL(href) : undefined}
            style={styles.link}>
            {inline(token.tokens)}
          </Text>
        );
      }
      case 'html':
        return <Fragment key={i}>{/^<br\s*\/?>$/i.test(token.text.trim()) ? '\n' : token.text}</Fragment>;
      default:
        return 'text' in token ? <Fragment key={i}>{decode(String(token.text))}</Fragment> : null;
    }
  });
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

/** Entities back to characters (nothing invisible is added: what is copied must paste as written). */
function decode(text: string) {
  return text.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name: string) => ENTITIES[name]);
}

/** A cell's text without markdown, for measuring what it holds. */
function plain(tokens: Token[] | undefined): string {
  return (tokens ?? []).map((token) => ('tokens' in token && token.tokens ? plain(token.tokens) : 'text' in token ? decode(String(token.text)) : '')).join('');
}

/** An amount, count or percentage, optionally with a note in brackets: S$1,234.56, −12%, 3, USD 40 (pending). */
const NUMBER = /^[-−+]?\s*(?:[A-Z]{0,3}\$|[€£¥₹]|[A-Z]{3}\s)?\s*[-−+]?\d[\d,]*(?:\.\d+)?\s*(?:%|[kKmM]\b|[A-Z]{3})?(?:\s*\(.*\))?$/;
const TOTAL = /^(total|net|sum|overall|all)\b/i;
/** Narrowest a wrapping text column gets before the table scrolls sideways instead. */
const MIN_TEXT = 92;

/**
 * A table whose columns line up: each column is first measured at its
 * natural width (an invisible copy, one line per cell), then the table is
 * drawn with those widths. Spare room goes to the widest text column; when
 * the table is too wide, text columns wrap down to MIN_TEXT and numbers keep
 * their width; past that it scrolls sideways. Number columns are right
 * aligned, and a last row labelled Total is set apart.
 */
function Table({ token }: { token: Tokens.Table }) {
  const columns = token.header.length;
  const [available, setAvailable] = useState(0);
  const [natural, setNatural] = useState<number[]>([]);

  const numeric = useMemo(
    () =>
      token.header.map((_, c) => {
        if (token.align[c] === 'right') return true;
        if (token.align[c]) return false;
        const values = token.rows.map((row) => plain(row[c]?.tokens).trim()).filter((value) => value && value !== '—' && value !== '-');
        return values.length > 0 && values.filter((value) => NUMBER.test(value)).length / values.length >= 0.6;
      }),
    [token],
  );
  const total = token.rows.length > 1 && TOTAL.test(plain(token.rows[token.rows.length - 1][0]?.tokens).trim());

  const measured = natural.length === columns && natural.every((width) => width > 0) && available > 0;
  const widths = measured ? fit(natural, numeric, available) : [];
  const wide = measured && widths.reduce((sum, width) => sum + width, 0) > available + 0.5;

  const cell = (cellToken: Tokens.TableCell | undefined, c: number, header: boolean, last: boolean) => (
    <Text
      selectable
      style={[
        styles.cell,
        header && styles.headerCell,
        last && total && styles.totalCell,
        numeric[c] && styles.numberCell,
        token.align[c] === 'center' && styles.centerCell,
      ]}>
      {inline(cellToken?.tokens)}
    </Text>
  );

  const grid = (
    <View>
      {[token.header, ...token.rows].map((row, r) => (
        <View key={r} style={[styles.row, r === 0 && styles.headerRow, total && r === token.rows.length && styles.totalRow]}>
          {token.header.map((_, c) => (
            <View key={c} style={{ width: widths[c] }}>
              {cell(row[c], c, r === 0, r === token.rows.length)}
            </View>
          ))}
        </View>
      ))}
    </View>
  );

  return (
    <View onLayout={(event) => setAvailable(Math.floor(event.nativeEvent.layout.width))} style={styles.table}>
      {/* The measuring copy: each column as wide as its widest cell, on one line. */}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        style={styles.measure}>
        {token.header.map((head, c) => (
          <View
            key={c}
            onLayout={(event) => {
              const width = Math.ceil(event.nativeEvent.layout.width) + 1;
              setNatural((current) => {
                if (current[c] === width && current.length === columns) return current;
                const next = Array.from({ length: columns }, (_, i) => current[i] ?? 0);
                next[c] = width;
                return next;
              });
            }}
            style={styles.measureColumn}>
            {cell(head, c, true, false)}
            {token.rows.map((row, r) => (
              <Fragment key={r}>{cell(row[c], c, false, r === token.rows.length - 1)}</Fragment>
            ))}
          </View>
        ))}
      </View>
      {measured ? (
        wide ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {grid}
          </ScrollView>
        ) : (
          grid
        )
      ) : null}
    </View>
  );
}

/** Column widths for the room there is (see Table). */
function fit(natural: number[], numeric: boolean[], available: number): number[] {
  const sum = natural.reduce((total, width) => total + width, 0);
  const text = natural.map((_, c) => c).filter((c) => !numeric[c]);
  if (sum <= available) {
    const widest = text.length ? text.reduce((a, b) => (natural[b] > natural[a] ? b : a)) : 0;
    return natural.map((width, c) => (c === widest ? width + available - sum : width));
  }
  const widths = [...natural];
  let room = available - natural.reduce((total, width, c) => (numeric[c] ? total + width : total), 0);
  let left = text.length;
  // Narrow columns keep their width; the rest share what is left.
  for (const c of [...text].sort((a, b) => natural[a] - natural[b])) {
    widths[c] = Math.min(natural[c], Math.max(MIN_TEXT, Math.floor(room / left)));
    room -= widths[c];
    left -= 1;
  }
  return widths;
}

const styles = StyleSheet.create({
  root: { gap: 12 },
  text: { color: AppColors.text, fontSize: 16, lineHeight: 24 },
  h1: { fontSize: 19, fontWeight: '700', letterSpacing: -0.3, lineHeight: 26, marginTop: 4 },
  h3: { fontSize: 16, fontWeight: '700' },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  del: { color: AppColors.textTertiary, textDecorationLine: 'line-through' },
  link: { textDecorationColor: AppColors.textTertiary, textDecorationLine: 'underline' },
  code: { backgroundColor: AppColors.surfaceElevated, borderRadius: 4, fontFamily: 'Menlo', fontSize: 14 },
  rule: { backgroundColor: AppColors.border, height: StyleSheet.hairlineWidth, marginVertical: 4 },
  prose: { paddingBottom: 0, paddingTop: 0 },
  quote: { borderLeftColor: AppColors.border, borderLeftWidth: 3, gap: 8, paddingLeft: 12 },
  codeBlock: { backgroundColor: AppColors.surface, borderColor: AppColors.border, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  codeBlockText: { color: AppColors.text, fontFamily: 'Menlo', fontSize: 13, lineHeight: 19, padding: 12 },
  list: { gap: 6 },
  item: { flexDirection: 'row', gap: 8, paddingRight: 4 },
  marker: { color: AppColors.textTertiary, minWidth: 12 },
  number: { ...Numerals, minWidth: 20 },
  task: { marginTop: 3.5 },
  itemBody: { flex: 1, gap: 6 },
  itemLoose: { gap: 12 },
  table: {
    borderColor: AppColors.border,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  measure: { flexDirection: 'row', left: 0, opacity: 0, position: 'absolute', top: 0, width: 10000, alignItems: 'flex-start' },
  measureColumn: { flexShrink: 0 },
  row: { borderTopColor: AppColors.border, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row' },
  headerRow: { backgroundColor: AppColors.surface, borderTopWidth: 0 },
  totalRow: { borderTopColor: AppColors.textTertiary },
  cell: { color: AppColors.text, fontSize: 14, lineHeight: 19, paddingHorizontal: 12, paddingVertical: 9 },
  headerCell: { color: AppColors.textSecondary, fontSize: 13, fontWeight: '600' },
  totalCell: { fontWeight: '700' },
  numberCell: { ...Numerals, textAlign: 'right' },
  centerCell: { textAlign: 'center' },
});
