export type TransactionState = 'staged' | 'reconciled';

export type Posting = {
  account: string;
  commodity: string;
  quantity: string;
  /** S$ value (cost, else market value on the date); absent when it cannot be valued. */
  value?: number | null;
  /** The amount as written in the journal, e.g. "USD 120.00" or "10 VWRA". */
  amountText?: string;
  /** Balance assertion, e.g. "= S$1,234.56". */
  assertion?: string | null;
  /** The posting's journal comment (tags included). */
  comment?: string;
};

export type TransactionInput = {
  date: string;
  statement_description: string;
  note?: string;
  postings: Posting[];
  statement_id?: string | null;
  transaction_group_id?: string | null;
};

export type Transaction = TransactionInput & {
  /** `file:line` of the transaction in the hledger journals. */
  id: string;
  transaction_group_id: string;
  /** staged = pending (`!`) in the journal, the review queue. */
  state: TransactionState;
  created_at: string;
  approved_at: string | null;
  /** Hash of the transaction's journal text. */
  revision: string;
  /** Journal order (hledger's transaction index). */
  seq: number;
  /** hledger status mark: '', '!' or '*'. */
  mark: string;
  /** Headline S$ amount: -spend, else income, else what moved. */
  amount: number;
  /** Expense category with the biggest posting, else 'income' or 'transfer'. */
  category: string;
  /** hledger payee: the description before " | ", else all of it. */
  payee: string;
  /** hledger note: the description after " | ", else empty. */
  memo: string;
  /** The transaction's journal comment, all lines (tags included). */
  comment: string;
  /** The transaction's tags as hledger parsed them, e.g. { travel: 'japan 2026-11-02..2026-11-08' }. */
  tags: Record<string, string>;
  /** Where it is written: `file:line`. */
  source: string;
};

/** The published ledger file's identity (finance.sqlite meta). */
export type LedgerMeta = {
  /** Hash of the journal files the database was built from. */
  version: string;
  loaded_at: string;
  /** The home currency every value is in. */
  currency?: string;
  /** The settings the ledger was built with (JSON; lib/settings.ts). */
  settings?: string;
};

export type Health = {
  status: 'ok';
};

export type ChatRole = 'user' | 'assistant';

/** A file sent with a chat message (server/src/attachments.ts). */
export type ChatAttachment = {
  /** GET /v1/chat/attachments/:id */
  id: string;
  name: string;
  mimeType: string;
  size: number;
  /** A local preview, for a message still on its way. */
  uri?: string;
};

export type ChatMessage = {
  id: string;
  role: ChatRole;
  content: string;
  created_at: string;
  attachments?: ChatAttachment[];
};

/** The AI tab's one chat. */
export type ChatSession = {
  /** The conversation; it changes when the chat is cleared. */
  id: string;
  /** The agent is still working on the last message. */
  running: boolean;
  messages: ChatMessage[];
};

export type LiveTool = { id: string; name: string; status: string; detail?: string };

/** What the agent is doing right now, from the chat's live stream. */
export type LiveFrame = {
  running: boolean;
  /** The answer so far, while the model is writing it. */
  text: string;
  tools: LiveTool[];
  retry?: string;
  failure?: string;
};

export type ChatFrame = { session: ChatSession; live: LiveFrame };
