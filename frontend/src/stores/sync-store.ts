import { create } from 'zustand'

interface EntitySyncStatus {
  lastSyncAt: string | null
  syncing: boolean
  count: number
  /** Dernière erreur de réplication (effacée dès que la réplication repasse). */
  error?: string | null
}

interface SyncState {
  isOnline: boolean
  pendingCount: number
  conflictCount: number
  lastSyncAt: string | null
  /**
   * Dernière fois qu'un flux a rattrapé le serveur sans erreur — pour
   * l'affichage seulement (lastSyncAt, lui, déclenche le rafraîchissement des
   * écrans et ne bouge qu'à la réception de documents).
   */
  lastUpToDateAt: string | null
  /** Dernier échange HTTP avec CouchDB (même sans document) — pour le chien de garde. */
  lastContactAt: number | null
  isSyncing: boolean
  entityStatus: Record<string, EntitySyncStatus>
  error: string | null

  setOnline: (online: boolean) => void
  touchContact: () => void
  incrementPending: () => void
  decrementPending: () => void
  setPendingCount: (count: number) => void
  setConflicts: (count: number) => void
  setSyncing: (syncing: boolean) => void
  setLastSync: (timestamp: string) => void
  markUpToDate: () => void
  setEntityStatus: (entityType: string, status: Partial<EntitySyncStatus>) => void
  setError: (error: string | null) => void
  reset: () => void
}

const initialEntityStatus: Record<string, EntitySyncStatus> = {
  Student: { lastSyncAt: null, syncing: false, count: 0 },
  Grade: { lastSyncAt: null, syncing: false, count: 0 },
  Attendance: { lastSyncAt: null, syncing: false, count: 0 },
  Class: { lastSyncAt: null, syncing: false, count: 0 },
  Subject: { lastSyncAt: null, syncing: false, count: 0 },
  Teacher: { lastSyncAt: null, syncing: false, count: 0 },
  User: { lastSyncAt: null, syncing: false, count: 0 },
}

export const useSyncStore = create<SyncState>((set) => ({
  isOnline: navigator.onLine,
  pendingCount: 0,
  conflictCount: 0,
  lastSyncAt: null,
  lastUpToDateAt: null,
  lastContactAt: null,
  isSyncing: false,
  entityStatus: initialEntityStatus,
  error: null,

  setOnline: (online: boolean) => set({ isOnline: online }),

  incrementPending: () =>
    set((state) => ({ pendingCount: state.pendingCount + 1 })),

  decrementPending: () =>
    set((state) => ({
      pendingCount: Math.max(0, state.pendingCount - 1),
    })),

  setPendingCount: (count: number) => set({ pendingCount: count }),

  setConflicts: (count: number) => set({ conflictCount: count }),

  setSyncing: (syncing: boolean) => set({ isSyncing: syncing }),

  touchContact: () => set({ lastContactAt: Date.now() }),

  setLastSync: (timestamp: string) =>
    set({ lastSyncAt: timestamp, error: null }),

  markUpToDate: () => set({ lastUpToDateAt: new Date().toISOString() }),

  setEntityStatus: (entityType: string, status: Partial<EntitySyncStatus>) =>
    set((state) => ({
      entityStatus: {
        ...state.entityStatus,
        [entityType]: { ...state.entityStatus[entityType], ...status },
      },
    })),

  setError: (error: string | null) => set({ error }),

  reset: () =>
    set({
      pendingCount: 0,
      conflictCount: 0,
      lastSyncAt: null,
      lastUpToDateAt: null,
      isSyncing: false,
      entityStatus: initialEntityStatus,
      error: null,
    }),
}))

/** Dernier échange réussi avec le serveur : réception de documents ou rattrapage. */
export function lastExchangeAt(s: Pick<SyncState, 'lastSyncAt' | 'lastUpToDateAt'>): string | null {
  if (!s.lastSyncAt) return s.lastUpToDateAt
  if (!s.lastUpToDateAt) return s.lastSyncAt
  return s.lastSyncAt > s.lastUpToDateAt ? s.lastSyncAt : s.lastUpToDateAt
}
