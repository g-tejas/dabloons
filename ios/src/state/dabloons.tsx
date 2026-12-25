import { createContext, type PropsWithChildren, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { type ConnectorStatus, DabloonsConnection, type ServerAlert } from '@/lib/protocol';
import { dismissSettledNotifications } from '@/lib/notifications';
import { forgetToken, serverToken, serverUrl } from '@/lib/server';

import {
  type BalanceTotals,
  type BalanceView,
  type DayStats,
  downloadLedger,
  type HomeStats,
  type Ledger,
  loadAccounts,
  loadBalanceSeries,
  loadBalanceTotals,
  loadDayStats,
  loadHomeStats,
  loadBudgets,
  loadMonthSpend,
  loadPendingSummary,
  loadSubscriptions,
  loadTransactions,
  loadVerifiedDates,
  openCachedLedger,
  type SQLiteDatabase,
  type Subscription,
} from '@/lib/ledger-db';
import { today } from '@/lib/format';
import { toAccountOptions, type AccountOption, type LedgerPoint } from '@/lib/ledger';
import type { LedgerMeta, Transaction } from '@/lib/types';
import { syncExpensesWidget } from '@/widgets/sync-expenses-widget';
import { syncNetWorthWidget } from '@/widgets/sync-net-worth-widget';
import { syncPendingReviewWidget } from '@/widgets/sync-pending-review-widget';

/**
 * Everything comes from finance.sqlite, the database the server builds from
 * the hledger journals (the same one Grafana reads), and the dabloons protocol
 * (lib/protocol.ts): it says when there is a new snapshot, sends the pending
 * transactions ready to show, and takes confirms. Confirming is the only change
 * the app makes itself; every other one goes through the ledger agent (AI tab).
 */

const VIEWS: BalanceView[] = ['net-worth', 'assets', 'liabilities', 'investments'];

type LedgerData = {
  db: SQLiteDatabase;
  meta: LedgerMeta;
  staged: Transaction[];
  reconciled: Transaction[];
  accounts: AccountOption[];
  balanceSeries: Record<BalanceView, LedgerPoint[]>;
  verifiedDates: Map<string, string>;
  /** Per-day totals of reconciled transactions (the timeline heatmap). */
  dayStats: DayStats;
  totals: BalanceTotals;
  /** Home: this month against a usual month. */
  home: HomeStats;
  /** The active subscriptions, most expensive first. */
  subscriptions: Subscription[];
};

type DabloonsState = Omit<LedgerData, 'db' | 'meta' | 'home'> & {
  /** Home's numbers; null until the ledger has loaded. */
  home: HomeStats | null;
  /** The open ledger database, for screens that need their own queries. */
  db: SQLiteDatabase | null;
  meta: LedgerMeta | null;
  loading: boolean;
  refreshing: boolean;
  online: boolean;
  error: string | null;
  lastUpdated: Date | null;
  /** The server's connectors (Fastmail, IBKR, ...; first the AI agent's settings) and how they are doing. */
  connectors: ConnectorStatus[];
  /** Problems on the server, such as a ledger that stopped building; [] when all is well. */
  alerts: ServerAlert[];
  unreadChats: Record<string, string>;
  /** Set a connector's credentials ('' removes one). */
  configureConnector: (name: string, values: Record<string, string>) => Promise<void>;
  /** Turn a connector on or off. */
  switchConnector: (name: string, on: boolean) => Promise<void>;
  refreshConnector: (name: string) => Promise<void>;
  refresh: () => Promise<void>;
  clearError: () => void;
  /** Sends the confirm (kept until the server answers) and returns at once; settles when the server has done it. */
  approveTransaction: (transaction: Transaction) => Promise<void>;
};

const EMPTY_SERIES: Record<BalanceView, LedgerPoint[]> = {
  'net-worth': [],
  assets: [],
  liabilities: [],
  investments: [],
};

const EMPTY_DAY_STATS: DayStats = { days: new Map(), maxSpend: 0, maxAmount: 0 };
const EMPTY_TOTALS: BalanceTotals = {
  assets: 0,
  liabilities: 0,
  netWorth: 0,
  accountCount: 0,
  assetAccounts: 0,
  liabilityAccounts: 0,
};

const DabloonsContext = createContext<DabloonsState | null>(null);

/** Every query the screens and widgets need, run once per ledger version. */
async function readLedger(ledger: Ledger) {
  const { db, meta } = ledger;
  const day = today();
  const budgets = await loadBudgets(ledger, day);
  const monthly = budgets.find((b) => b.monthly && b.start <= day && day < b.end);
  const [transactions, accounts, verifiedDates, dayStats, totals, expenses, pending, home, subscriptions, ...series] =
    await Promise.all([
      loadTransactions(db),
      loadAccounts(db),
      loadVerifiedDates(db),
      loadDayStats(db),
      loadBalanceTotals(db),
      loadMonthSpend(db, day, monthly),
      loadPendingSummary(db),
      loadHomeStats(db, day, budgets),
      loadSubscriptions(db),
      ...VIEWS.map((view) => loadBalanceSeries(db, view)),
    ]);
  const data: LedgerData = {
    db,
    meta,
    staged: transactions.filter((transaction) => transaction.state === 'staged'),
    reconciled: transactions.filter((transaction) => transaction.state === 'reconciled'),
    accounts: toAccountOptions(accounts),
    balanceSeries: Object.fromEntries(VIEWS.map((view, index) => [view, series[index]])) as Record<
      BalanceView,
      LedgerPoint[]
    >,
    verifiedDates,
    dayStats,
    totals,
    home,
    subscriptions,
  };
  return { data, expenses, pending };
}

/**
 * Close a replaced ledger database once queries already running on it are done.
 * Screens (Home's widgets, Accounts) may still be reading it when a new version
 * arrives, and closing it under a running query crashes expo-sqlite natively.
 */
function retire(db: SQLiteDatabase) {
  setTimeout(() => void db.closeAsync().catch(() => undefined), 30_000);
}

export function DabloonsProvider({ children }: PropsWithChildren) {
  const [data, setData] = useState<LedgerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  // The review queue as the server sends it; until it arrives, the database's.
  const [pending, setPending] = useState<Transaction[] | null>(null);
  const [connectors, setConnectors] = useState<ConnectorStatus[]>([]);
  const [alerts, setAlerts] = useState<ServerAlert[]>([]);
  const [unreadChats, setUnreadChats] = useState<Record<string, string>>({});
  const connectionRef = useRef<DabloonsConnection | null>(null);
  // The ledger version on screen; read by the background watch loop, never during render.
  const versionRef = useRef<string | undefined>(undefined);
  // The open database, closed (after its queries) when the provider goes away on a server switch.
  const dbRef = useRef<SQLiteDatabase | null>(null);
  useEffect(
    () => () => {
      if (dbRef.current) retire(dbRef.current);
    },
    [],
  );

  const apply = useCallback(async (ledger: Ledger) => {
    const { data: next, expenses, pending } = await readLedger(ledger);
    versionRef.current = next.meta.version;
    dbRef.current = next.db;
    setData((previous) => {
      if (previous && previous.db !== next.db) retire(previous.db);
      return next;
    });
    const updatedAt = new Date(next.meta.loaded_at || Date.now());
    setLastUpdated(updatedAt);
    syncNetWorthWidget(next.totals, next.balanceSeries['net-worth'], updatedAt);
    syncExpensesWidget(expenses);
    syncPendingReviewWidget(pending);
  }, []);

  /** Fetch the ledger if the server has a newer version than the one shown. */
  const sync = useCallback(async () => {
    try {
      const ledger = await downloadLedger(versionRef.current);
      if (ledger) await apply(ledger);
      setOnline(true);
      setError(null);
    } catch (cause) {
      setOnline(false);
      setError(cause instanceof Error ? cause.message : 'Could not load the ledger');
      throw cause;
    }
  }, [apply]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const cached = await openCachedLedger().catch(() => null);
      if (cached && active && !versionRef.current) await apply(cached).catch(() => undefined);
      await sync().catch(() => undefined);
      if (active) setLoading(false);
    })();

    const url = serverUrl();
    const token = serverToken();
    if (!url || !token) {
      return () => {
        active = false;
      };
    }
    let connected = false;
    const connection = new DabloonsConnection(url, token, {
      onSnapshot: (snapshot) => {
        if (snapshot.version !== versionRef.current) void sync().catch(() => undefined);
      },
      onPending: ({ transactions }) => {
        setPending(transactions);
        void dismissSettledNotifications(transactions).catch(() => undefined);
      },
      onConnectors: setConnectors,
      onAlerts: setAlerts,
      onUnread: setUnreadChats,
      onConnection: (now, closedBy) => {
        if (closedBy?.code === 4001) forgetToken(); // unpaired on the server: pair again
        if (now) {
          setOnline(true);
          setError(null);
        } else if (connected) {
          // Dropped: the download says whether the server is still there.
          void sync().catch(() => undefined);
        }
        connected = now;
      },
    });
    connectionRef.current = connection;
    connection.start();
    return () => {
      active = false;
      connection.stop();
      connectionRef.current = null;
    };
  }, [apply, sync]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      connectionRef.current?.reconnect();
      await sync();
    } finally {
      setRefreshing(false);
    }
  }, [sync]);

  const configureConnector = useCallback((name: string, values: Record<string, string>): Promise<void> => {
    const connection = connectionRef.current;
    if (!connection) return Promise.reject(new Error('Not connected to a server'));
    return connection.configureConnector(name, values);
  }, []);

  const switchConnector = useCallback((name: string, on: boolean): Promise<void> => {
    const connection = connectionRef.current;
    if (!connection) return Promise.reject(new Error('Not connected to a server'));
    return connection.switchConnector(name, on);
  }, []);

  const refreshConnector = useCallback((name: string): Promise<void> => {
    const connection = connectionRef.current;
    if (!connection) return Promise.reject(new Error('Not connected to a server'));
    return connection.refreshConnector(name);
  }, []);

  const approveTransaction = useCallback((transaction: Transaction): Promise<void> => {
    const connection = connectionRef.current;
    if (!connection) return Promise.reject(new Error('Not connected to a server'));
    const done = connection.confirm(transaction.id, transaction.revision);
    done.catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Could not confirm the transaction'));
    return done;
  }, []);

  const value = useMemo<DabloonsState>(
    () => ({
      db: data?.db || null,
      meta: data?.meta || null,
      staged: pending ?? data?.staged ?? [],
      reconciled: data?.reconciled || [],
      accounts: data?.accounts || [],
      balanceSeries: data?.balanceSeries || EMPTY_SERIES,
      verifiedDates: data?.verifiedDates || new Map(),
      dayStats: data?.dayStats || EMPTY_DAY_STATS,
      totals: data?.totals || EMPTY_TOTALS,
      home: data?.home || null,
      subscriptions: data?.subscriptions || [],
      loading,
      refreshing,
      online,
      error,
      lastUpdated,
      connectors,
      alerts,
      unreadChats,
      configureConnector,
      switchConnector,
      refreshConnector,
      refresh,
      clearError: () => setError(null),
      approveTransaction,
    }),
    [alerts, unreadChats, approveTransaction, configureConnector, connectors, switchConnector, refreshConnector, data, error, lastUpdated, loading, online, pending, refresh, refreshing],
  );

  return <DabloonsContext.Provider value={value}>{children}</DabloonsContext.Provider>;
}

export function useDabloons() {
  const value = useContext(DabloonsContext);
  if (!value) throw new Error('useDabloons must be used inside DabloonsProvider');
  return value;
}
